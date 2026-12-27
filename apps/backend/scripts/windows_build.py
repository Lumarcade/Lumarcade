"""Windows standalone compilation cache and conservative runtime packaging."""
import hashlib
import importlib
import importlib.metadata as metadata
import json
import os
import platform
import re
import shutil
import sys
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

OWNER = "Lumarcade native cache v1"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_watchdog():
    """Fail before compilation or a cache hit if the Windows backend cannot load."""
    try:
        events = importlib.import_module("watchdog.events")
        observer = importlib.import_module("watchdog.observers.read_directory_changes")
        getattr(events, "EventsLostEvent")
        getattr(observer, "WindowsApiEmitter")
    except (ImportError, AttributeError, OSError) as error:
        raise RuntimeError("Windows folder watch unavailable. Install backend requirements.txt before building.") from error


def environment():
    versions = sorted((dist.name.lower(), dist.version) for dist in metadata.distributions() if dist.name)
    nuitka = metadata.version("Nuitka")
    platform_key = (platform.machine(), platform.python_version(), sys.version, str(Path(sys.executable).resolve()))
    key = hashlib.sha256(json.dumps((versions, platform_key)).encode()).hexdigest()[:20]
    return f"py{platform.python_version()}-nuitka{nuitka}-{key}", versions


def jobs():
    # Leave capacity for the UI; keep concurrent MSVC memory demand bounded.
    cpus = getattr(os, "process_cpu_count", os.cpu_count)() or 1
    limit = max(1, min(12, cpus - 1))
    try:
        import psutil
    except ImportError:
        return min(limit, 6)
    return max(1, min(limit, psutil.virtual_memory().available // (1300 * 1024**2)))


@contextmanager
def stage(stats, key):
    started = time.perf_counter()
    try:
        yield
    finally:
        stats["seconds"][key] = round(time.perf_counter() - started, 3)
        print(f"{key}: {stats['seconds'][key]} s", flush=True)


def fingerprint(backend, version):
    """Frontend and collected assets are staged fresh, never reused."""
    acc = hashlib.sha256(json.dumps((version, str(backend), os.environ.get("PYTHONPATH"),
        os.environ.get("CL"), os.environ.get("LINK"), os.environ.get("VCToolsVersion"),
        sha(Path(sys.executable)))).encode())
    roots = ["api","librephotos","app_texts","service","nextcloud","image_similarity",
             "chunked_upload","installer","scripts"]
    inputs = list(backend.glob("*.py")) + list(backend.glob("requirements*.txt"))
    for name in roots:
        inputs.extend((backend/name).rglob("*"))
    for path in sorted(inputs):
        if "__pycache__" in path.parts or not path.is_file() or path.name=="smoke_standalone.py":
            continue
        if path.suffix in {".log",".pyc",".tmp"}:
            continue
        acc.update(path.relative_to(backend).as_posix().encode()+b"\0")
        acc.update(bytes.fromhex(sha(path)))
    return acc.hexdigest()


def files(folder):
    return {p.relative_to(folder).as_posix(): sha(p) for p in folder.rglob("*") if p.is_file()}


@contextmanager
def locked(profile):
    import msvcrt
    with (profile/"build.lock").open("a+b") as handle:
        handle.seek(0)
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def prune(root, current, days):
    """Explicit cleanup only. Refuse links, foreign and active profiles."""
    removed = []
    cutoff = time.time()-days*86400
    for child in root.iterdir():
        if (child==current or not child.is_dir() or child.resolve()!=child
                or not re.fullmatch(r"py[\w.]+-nuitka[\w.]+-[0-9a-f]{20}",child.name)):
            continue
        marker = child/"owner"
        if not marker.is_file() or marker.is_symlink() or marker.read_text()!=OWNER:
            continue
        try:
            with locked(child):
                if marker.stat().st_mtime >= cutoff:
                    continue
                # Keep the lock and marker; only our cache contents are expendable.
                for name in ("native","nuitka"):
                    folder = child/name
                    if folder.is_dir() and folder.resolve()==folder:
                        shutil.rmtree(folder)
                        removed.append(f"{child.name}/{name}")
        except OSError:
            continue
    return removed


def compile_cached(backend, output, args, stats, compile_binary):
    profile, versions = environment()
    base = Path(os.environ.get("NUITKA_CACHE_DIR") or output/"cache").resolve()
    parent = base/"lumarcade-v1"
    cache = parent/profile
    cache.mkdir(parents=True,exist_ok=True)
    if cache.resolve()!=cache:
        raise ValueError("unexpected cache junction")
    stats.update(profile=profile, jobs=args.jobs or jobs(), native_hit=False)
    previous = os.environ.get("NUITKA_CACHE_DIR")
    with locked(cache):
        (cache/"owner").write_text(OWNER)
        (cache/"dependencies.json").write_text(json.dumps(versions,indent=2))
        if args.prune_cache_days is not None:
            stats["pruned"] = prune(parent,cache,args.prune_cache_days)
        os.environ["NUITKA_CACHE_DIR"]=str(cache/"nuitka")
        try:
            if args.no_cache or args.no_native_cache or args.report:
                return compile_binary(
                    output, stats["jobs"], args.version, cache=not args.no_cache,
                    report=args.report.resolve() if args.report else None,
                )
            key = fingerprint(backend,args.version)
            stats["native_key"]=key
            folder = cache/"native"
            manifest = folder/"manifest.json"
            entry = folder/"program"
            if manifest.is_file() and entry.is_dir():
                try:
                    saved = json.loads(manifest.read_text())
                except (ValueError,OSError):
                    saved = {}
                if saved.get("key")==key and (entry/"lumarcade.exe").is_file() and files(entry)==saved.get("files"):
                    dist = output/"librephotos"
                    if dist.exists():
                        if dist.resolve()!=dist or not (output/"build-timings.json").is_file():
                            raise ValueError("use a fresh output directory")
                        shutil.rmtree(dist)
                    shutil.copytree(entry,dist)
                    stats["native_hit"]=True
                    return dist
            dist=compile_binary(output,stats["jobs"],args.version)
            temp=Path(tempfile.mkdtemp(prefix="candidate-",dir=cache))
            try:
                shutil.copytree(dist,temp/"program")
                (temp/"manifest.json").write_text(json.dumps({"key":key,"files":files(temp/"program")}))
                if folder.exists():
                    if folder.resolve()!=folder:
                        raise ValueError("cache link")
                    shutil.rmtree(folder)
                temp.rename(folder)
            finally:
                if temp.exists():
                    shutil.rmtree(temp)
            return dist
        finally:
            if previous is None:
                os.environ.pop("NUITKA_CACHE_DIR",None)
            else:
                os.environ["NUITKA_CACHE_DIR"]=previous


def slim(dist):
    """Operate only on staged outputs. Never remove locale binaries or providers."""
    if not (dist/"lumarcade.exe").is_file() or dist.resolve()!=dist:
        raise ValueError("not a staged standalone")
    removed={}
    def remove(p,reason):
        if p.resolve()!=p or not p.is_relative_to(dist):
            raise ValueError("invalid staged file")
        size=p.stat().st_size
        p.unlink()
        removed[reason]=removed.get(reason,0)+size
    for p in dist.rglob("*"):
        if not p.is_file():
            continue
        if p.suffix==".po" and p.with_suffix(".mo").is_file():
            remove(p,"translation sources")
        elif p.suffix in {".pdb",".map"}:
            remove(p,"debug data")
        elif p.suffix==".pod" and "exiftool_bin" in p.parts:
            remove(p,"Perl documentation")
    frontend=dist/"frontend_build"
    static=dist/"static"
    if not (frontend/"index.html").is_file() or not static.is_dir():
        raise ValueError("frontend missing")
    for p in static.rglob("*"):
        if not p.is_file():
            continue
        target=frontend/p.relative_to(static)
        if target.exists():
            if sha(target)!=sha(p):
                raise ValueError("static collision: "+target.name)
            remove(p,"identical frontend assets")
        else:
            target.parent.mkdir(exist_ok=True,parents=True)
            p.rename(target)
    for empty in sorted((p for p in static.rglob("*") if p.is_dir()),reverse=True):
        empty.rmdir()
    static.rmdir()
    (dist/"shared_static.flag").write_text("v1")
    # This CPU wheel links its Python binding directly to ORT. The separate C ABI
    # DLL may be omitted only for the tested pair and when no PE refers to it.
    capi=dist/"onnxruntime/capi"
    dll=capi/"onnxruntime.dll"
    pyd=capi/"onnxruntime_pybind11_state.pyd"
    if (dll.is_file() and pyd.is_file()
        and sha(dll)=="f529520505e46ba357e8042bb690f30135b2df01f5ff674b8d069f8201e091e9"
        and sha(pyd)=="5a645357c5d8ea5a853b01a7dd7158d3b6b86bd9833f786868e63fe559f9f4ba"
        and not any(b"onnxruntime.dll" in p.read_bytes().lower() for p in dist.rglob("*")
                    if p!=dll and p.suffix.lower() in {".exe",".pyd",".dll"})):
        remove(dll,"unused ONNX C ABI")
    return removed
