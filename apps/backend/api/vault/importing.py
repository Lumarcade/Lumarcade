"""Move library photos into the private space by reference (2026-12-04).

Compatibility facade delegating to :mod:`api.vault.lifecycle`.
"""

from __future__ import annotations

from api.vault.lifecycle import _main_path, import_photos

__all__ = ["_main_path", "import_photos"]
