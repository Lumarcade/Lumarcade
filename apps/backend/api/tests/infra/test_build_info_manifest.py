"""Verify build_info.json top-level manifest is refreshed after final assembly."""

import json
import shutil
import sys
import tempfile
import zipfile
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from django.test import SimpleTestCase

from api.runtime import release_guard
from api.tests.stubs import load_backend_file, unique_module_name

build = load_backend_file(
    "scripts/build_standalone.py", name=unique_module_name("build_standalone")
)


class BuildInfoManifestTest(SimpleTestCase):
    def _seed_dist(self, root: Path) -> Path:
        dist = root / "lumarcade"
        dist.mkdir(parents=True, exist_ok=True)
        (dist / "lumarcade.exe").write_bytes(b"MZ")
        (dist / "build_info.json").write_text(
            json.dumps(
                {
                    "version": "1.9.0.29",
                    "git_hash": "087dc48ad",
                    "files": ["build_info.json", "lumarcade.exe"],
                }
            ),
            encoding="utf-8",
        )
        return dist

    def test_refresh_build_info_files_includes_post_stage_helpers_and_icons(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = self._seed_dist(Path(tmp))
            for name in (
                "librephotos-jobs.exe",
                "lumarcade-brand.ico",
                "lumarcade-brand-full.ico",
                "shared_static.flag",
            ):
                (dist / name).write_bytes(b"data")

            info = build.refresh_build_info_files(dist, "1.9.0.29")
            on_disk = json.loads((dist / "build_info.json").read_text(encoding="utf-8"))

            self.assertEqual(info, on_disk)
            self.assertEqual(info["version"], "1.9.0.29")
            self.assertEqual(info["git_hash"], "087dc48ad")
            self.assertIn("build_info.json", info["files"])
            self.assertEqual(
                info["files"], sorted(entry.name for entry in dist.iterdir())
            )

    def test_archive_refreshes_manifest_before_zipping_for_both_modes(self):
        for compact in (False, True):
            with self.subTest(compact=compact), tempfile.TemporaryDirectory() as tmp:
                output = Path(tmp)
                dist = self._seed_dist(output)
                for name in (
                    "librephotos-jobs.exe",
                    "lumarcade-brand.ico",
                    "lumarcade-brand-full.ico",
                ):
                    (dist / name).write_bytes(b"data")

                with (
                    patch.object(
                        build, "platform_suffix", return_value="windows-x64"
                    ),
                    patch.object(build, "checksums_name", return_value="SHA256SUMS"),
                    patch("builtins.print"),
                ):
                    zips = build.archive(dist, output, "1.9.0.29", compact=compact)

                with zipfile.ZipFile(zips[0]) as bundle:
                    zip_top_entries = sorted(
                        {
                            name.split("/", 1)[1].split("/", 1)[0]
                            for name in bundle.namelist()
                            if name.startswith("lumarcade/")
                            and name.split("/", 1)[1]
                        }
                    )
                    info = json.loads(
                        bundle.read("lumarcade/build_info.json").decode("utf-8")
                    )

                self.assertEqual(info["files"], zip_top_entries)
                self.assertIn("build_info.json", info["files"])
                self.assertIn("librephotos-jobs.exe", info["files"])
                self.assertIn("lumarcade-brand.ico", info["files"])
                self.assertIn("lumarcade-brand-full.ico", info["files"])
                release_guard.package(zips[0], expected_top_dir="lumarcade")

    def test_main_refreshes_manifest_after_slim_and_sign_before_zip(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / "out"
            dist = output / "lumarcade"

            def fake_stage_runtime_files(target, frontend_build, static, version):
                (target / "lumarcade.exe").write_bytes(b"MZ")
                (target / "static").mkdir()
                (target / "static" / "app.js").write_text("ok", encoding="utf-8")
                build.write_build_info(target, version)

            def fake_slim(target):
                shutil.rmtree(target / "static")
                (target / "shared_static.flag").write_text("v1", encoding="utf-8")
                return {}

            def fake_sign_folder(target):
                (target / "lumarcade-brand.ico").write_bytes(b"ico")
                return 1

            fake_win = SimpleNamespace(
                check_watchdog=lambda: None,
                stage=lambda stats, key: nullcontext(),
                compile_cached=lambda backend, out, args, stats, compile_binary: (
                    dist.mkdir(parents=True, exist_ok=True) or dist
                ),
                slim=fake_slim,
            )
            fake_signing = SimpleNamespace(sign_folder=fake_sign_folder)

            with (
                patch.dict(
                    sys.modules,
                    {
                        "windows_build": fake_win,
                        "windows_signing": fake_signing,
                    },
                ),
                patch.object(build.sys, "platform", "win32"),
                patch.object(
                    build.sys,
                    "argv",
                    [
                        "build_standalone.py",
                        "--skip-frontend",
                        "--slim",
                        "--zip",
                        "--version",
                        "1.9.0.29",
                        "--output-dir",
                        str(output),
                    ],
                ),
                patch.object(build, "stage_frontend", return_value=output / "fe"),
                patch.object(build, "collect_static", return_value=output / "st"),
                patch.object(
                    build, "stage_runtime_files", side_effect=fake_stage_runtime_files
                ),
                patch.object(
                    build,
                    "build_info",
                    return_value={"version": "1.9.0.29", "git_hash": "087dc48ad"},
                ),
                patch.object(build, "platform_suffix", return_value="windows-x64"),
                patch.object(build, "checksums_name", return_value="SHA256SUMS"),
                patch("builtins.print"),
            ):
                build.main()

            expected = sorted(entry.name for entry in dist.iterdir())
            disk_info = json.loads(
                (dist / "build_info.json").read_text(encoding="utf-8")
            )
            self.assertEqual(disk_info["files"], expected)
            self.assertNotIn("static", disk_info["files"])
            self.assertIn("shared_static.flag", disk_info["files"])
            self.assertIn("lumarcade-brand.ico", disk_info["files"])

            zip_path = output / "lumarcade-1.9.0.29-windows-x64.zip"
            with zipfile.ZipFile(zip_path) as bundle:
                zip_info = json.loads(
                    bundle.read("lumarcade/build_info.json").decode("utf-8")
                )
            self.assertEqual(zip_info["files"], expected)
