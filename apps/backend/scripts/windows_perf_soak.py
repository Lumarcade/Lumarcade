"""Read-only performance baseline & 24-hour stability sampler for Windows standalone builds.

Periodically samples target process RSS memory, handle count, and read-only HTTP GET
endpoint latencies, then writes archivable JSON and Markdown reports.

Examples:
    python scripts/windows_perf_soak.py --mode smoke --base-url http://127.0.0.1:18000 --pid 12345 --output-dir ./perf-reports
    python scripts/windows_perf_soak.py --mode soak-24h --base-url http://127.0.0.1:18000 --process-name librephotos.exe --output-dir ./perf-reports
"""

from __future__ import annotations

import argparse
import json
import math
import time
from collections.abc import Sequence
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import psutil
import requests

DEFAULT_ENDPOINTS: tuple[str, ...] = (
    "/api/healthz/ready",
    "/api/sitesettings/",
    "/api/imagetag/",
)

MODE_DEFAULTS: dict[str, tuple[float, float]] = {
    "smoke": (10.0, 2.0),
    "soak-24h": (86400.0, 60.0),
}


def parse_args(argv: Sequence[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Read-only performance baseline and 24h stability sampler."
    )
    parser.add_argument(
        "--mode",
        choices=tuple(MODE_DEFAULTS.keys()),
        default="smoke",
        help="Sampling preset: smoke (10s/2s) or soak-24h (24h/60s).",
    )
    parser.add_argument(
        "--base-url",
        default="http://127.0.0.1:8000",
        help="Base URL of the running instance (read-only GET probes only).",
    )
    parser.add_argument(
        "--pid",
        type=int,
        default=None,
        help="Root PID of the target process tree to monitor.",
    )
    parser.add_argument(
        "--process-name",
        default="",
        help="Process name to match when --pid is omitted (e.g. librephotos.exe).",
    )
    parser.add_argument(
        "--endpoints",
        nargs="+",
        default=list(DEFAULT_ENDPOINTS),
        help="Read-only GET endpoint paths to probe.",
    )
    parser.add_argument(
        "--duration",
        type=float,
        default=None,
        help="Total sampling duration in seconds (overrides mode default).",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=None,
        help="Sampling interval in seconds (overrides mode default).",
    )
    parser.add_argument(
        "--max-samples",
        type=int,
        default=None,
        help="Optional hard cap on number of samples.",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=10.0,
        help="HTTP GET timeout in seconds per probe.",
    )
    parser.add_argument(
        "--auth-token",
        default="",
        help="Optional Bearer token for authenticated read-only endpoints (never saved to disk).",
    )
    parser.add_argument(
        "--output-dir",
        default="",
        help="Directory to write timestamped JSON and Markdown reports.",
    )
    parser.add_argument(
        "--json-out",
        default="",
        help="Explicit JSON report output path.",
    )
    parser.add_argument(
        "--md-out",
        default="",
        help="Explicit Markdown report output path.",
    )
    args = parser.parse_args(argv)
    default_duration, default_interval = MODE_DEFAULTS[args.mode]
    if args.duration is None:
        args.duration = default_duration
    if args.interval is None:
        args.interval = default_interval
    return args


def _safe_handles(proc: psutil.Process) -> int:
    if hasattr(proc, "num_handles"):
        return int(proc.num_handles())
    if hasattr(proc, "num_fds"):
        return int(proc.num_fds())
    return 0


def _collect_target_processes(
    pid: int | None, process_name: str
) -> list[psutil.Process]:
    if pid is not None:
        try:
            root = psutil.Process(pid)
            procs = [root, *root.children(recursive=True)]
            return procs
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            return []
    if process_name:
        target = process_name.lower()
        matched: list[psutil.Process] = []
        for proc in psutil.process_iter(["name"]):
            try:
                name = (proc.info.get("name") or "").lower()
                if name == target:
                    matched.append(proc)
            except (psutil.NoSuchProcess, psutil.AccessDenied):
                continue
        return matched
    return []


def collect_process_metrics(
    pid: int | None, process_name: str
) -> dict[str, Any]:
    """Collect total RSS (MB), handle count, and process count without mutating targets."""
    procs = _collect_target_processes(pid, process_name)
    total_rss_bytes = 0
    total_handles = 0
    alive_count = 0
    for proc in procs:
        try:
            with proc.oneshot():
                rss = int(proc.memory_info().rss)
                handles = _safe_handles(proc)
            total_rss_bytes += rss
            total_handles += handles
            alive_count += 1
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return {
        "process_count": alive_count,
        "rss_mb": round(total_rss_bytes / (1024 * 1024), 3),
        "handles": total_handles,
    }


def probe_endpoint(
    session: requests.Session,
    base_url: str,
    endpoint: str,
    timeout: float,
) -> dict[str, Any]:
    """Issue a single read-only HTTP GET request and measure latency in ms."""
    normalized_base = base_url.rstrip("/") + "/"
    normalized_path = endpoint.lstrip("/")
    url = urljoin(normalized_base, normalized_path)
    started = time.perf_counter()
    try:
        response = session.get(url, timeout=timeout)
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        return {
            "endpoint": endpoint,
            "status_code": int(response.status_code),
            "ok": 200 <= response.status_code < 300,
            "latency_ms": round(elapsed_ms, 3),
            "error": None,
        }
    except requests.RequestException as exc:
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        return {
            "endpoint": endpoint,
            "status_code": None,
            "ok": False,
            "latency_ms": round(elapsed_ms, 3),
            "error": f"{type(exc).__name__}: {exc}",
        }


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    if len(sorted_values) == 1:
        return round(sorted_values[0], 3)
    rank = (len(sorted_values) - 1) * pct
    low = math.floor(rank)
    high = math.ceil(rank)
    if low == high:
        return round(sorted_values[low], 3)
    frac = rank - low
    val = sorted_values[low] + (sorted_values[high] - sorted_values[low]) * frac
    return round(val, 3)


def _numeric_stats(values: list[float]) -> dict[str, float]:
    if not values:
        return {"min": 0.0, "avg": 0.0, "p50": 0.0, "p95": 0.0, "max": 0.0, "delta": 0.0}
    ordered = sorted(values)
    return {
        "min": round(ordered[0], 3),
        "avg": round(sum(ordered) / len(ordered), 3),
        "p50": _percentile(ordered, 0.50),
        "p95": _percentile(ordered, 0.95),
        "max": round(ordered[-1], 3),
        "delta": round(values[-1] - values[0], 3),
    }


def summarize_samples(
    samples: list[dict[str, Any]],
    *,
    mode: str,
    base_url: str,
    endpoints: Sequence[str],
    started_at: str,
    finished_at: str,
    duration_seconds: float,
    interval_seconds: float,
) -> dict[str, Any]:
    rss_values = [float(s["process"]["rss_mb"]) for s in samples]
    handle_values = [float(s["process"]["handles"]) for s in samples]
    proc_counts = [int(s["process"]["process_count"]) for s in samples]

    endpoint_summary: dict[str, dict[str, Any]] = {}
    for ep in endpoints:
        probes = [p for s in samples for p in s["probes"] if p["endpoint"] == ep]
        latencies = [float(p["latency_ms"]) for p in probes]
        ok_count = sum(1 for p in probes if p["ok"])
        err_count = len(probes) - ok_count
        stats = _numeric_stats(latencies)
        endpoint_summary[ep] = {
            "count": len(probes),
            "ok_count": ok_count,
            "error_count": err_count,
            "min_ms": stats["min"],
            "avg_ms": stats["avg"],
            "p50_ms": stats["p50"],
            "p95_ms": stats["p95"],
            "max_ms": stats["max"],
        }

    return {
        "meta": {
            "mode": mode,
            "base_url": base_url,
            "started_at": started_at,
            "finished_at": finished_at,
            "sample_count": len(samples),
            "duration_seconds": duration_seconds,
            "interval_seconds": interval_seconds,
        },
        "summary": {
            "process_count_max": max(proc_counts) if proc_counts else 0,
            "rss_mb": _numeric_stats(rss_values),
            "handles": _numeric_stats(handle_values),
            "endpoints": endpoint_summary,
        },
        "samples": samples,
    }


def render_markdown(report: dict[str, Any]) -> str:
    meta = report["meta"]
    summary = report["summary"]
    rss = summary["rss_mb"]
    handles = summary["handles"]

    lines = [
        f"# Windows Performance & Stability Report ({meta['mode']})",
        "",
        f"- **Base URL**: `{meta['base_url']}`",
        f"- **Started (UTC)**: `{meta['started_at']}`",
        f"- **Finished (UTC)**: `{meta['finished_at']}`",
        f"- **Samples**: `{meta['sample_count']}` (interval `{meta['interval_seconds']}s`, budget `{meta['duration_seconds']}s`)",
        f"- **Max Tracked Processes**: `{summary['process_count_max']}`",
        "",
        "## Process Stability",
        "",
        "| Metric | Min | Avg | P50 | P95 | Max | Delta (End - Start) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
        f"| RSS (MB) | {rss['min']} | {rss['avg']} | {rss['p50']} | {rss['p95']} | {rss['max']} | {rss['delta']} |",
        f"| Handles | {handles['min']} | {handles['avg']} | {handles['p50']} | {handles['p95']} | {handles['max']} | {handles['delta']} |",
        "",
        "## Read-Only Endpoint Latency",
        "",
        "| Endpoint | Count | OK | Errors | Min (ms) | Avg (ms) | P50 (ms) | P95 (ms) | Max (ms) |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for ep, stats in summary["endpoints"].items():
        lines.append(
            f"| `{ep}` | {stats['count']} | {stats['ok_count']} | {stats['error_count']} | "
            f"{stats['min_ms']} | {stats['avg_ms']} | {stats['p50_ms']} | {stats['p95_ms']} | {stats['max_ms']} |"
        )
    lines.append("")
    return "\n".join(lines)


def run_sampling(args: argparse.Namespace) -> dict[str, Any]:
    started_dt = datetime.now(timezone.utc)
    started_mono = time.monotonic()
    samples: list[dict[str, Any]] = []

    session = requests.Session()
    if args.auth_token:
        session.headers["Authorization"] = f"Bearer {args.auth_token}"

    try:
        sample_idx = 0
        while True:
            sample_start = time.monotonic()
            proc_metrics = collect_process_metrics(args.pid, args.process_name)
            probes = [
                probe_endpoint(session, args.base_url, ep, args.timeout)
                for ep in args.endpoints
            ]
            samples.append(
                {
                    "index": sample_idx,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "process": proc_metrics,
                    "probes": probes,
                }
            )
            sample_idx += 1

            if args.max_samples is not None and sample_idx >= args.max_samples:
                break
            elapsed_total = time.monotonic() - started_mono
            if elapsed_total >= args.duration:
                break
            sleep_for = max(0.0, min(args.interval, args.duration - elapsed_total))
            if sleep_for > 0:
                time.sleep(sleep_for)
            elif args.interval <= 0:
                break
            else:
                # Ensure monotonic progress when probes took longer than remaining budget
                if time.monotonic() - sample_start >= args.duration:
                    break
    finally:
        session.close()

    finished_dt = datetime.now(timezone.utc)
    report = summarize_samples(
        samples,
        mode=args.mode,
        base_url=args.base_url,
        endpoints=args.endpoints,
        started_at=started_dt.isoformat(),
        finished_at=finished_dt.isoformat(),
        duration_seconds=args.duration,
        interval_seconds=args.interval,
    )

    stamp = started_dt.strftime("%Y%m%d-%H%M%S")
    json_path = Path(args.json_out) if args.json_out else None
    md_path = Path(args.md_out) if args.md_out else None
    if args.output_dir:
        out_dir = Path(args.output_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        if json_path is None:
            json_path = out_dir / f"perf-soak-{args.mode}-{stamp}.json"
        if md_path is None:
            md_path = out_dir / f"perf-soak-{args.mode}-{stamp}.md"

    if json_path is not None:
        json_path.parent.mkdir(parents=True, exist_ok=True)
        json_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    if md_path is not None:
        md_path.parent.mkdir(parents=True, exist_ok=True)
        md_path.write_text(render_markdown(report), encoding="utf-8")

    return report


def main(argv: Sequence[str] | None = None) -> int:
    args = parse_args(argv)
    report = run_sampling(args)
    print(render_markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
