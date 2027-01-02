"""Passphrase checks and unlock grants.

A passphrase is hashed with Django's password hashers, never stored or logged in
clear. Unlocking issues a random token that the client sends back in the
``X-Vault-Token`` header; only its SHA-256 is stored, with an expiry, so a
database copy does not hand out access. Failed attempts back off per account.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
from collections.abc import Sequence
from datetime import datetime, timedelta

from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from api.models.user import User
from api.vault.models import VaultSpace

# Three minutes, and renewed by use: the space stays open while someone is
# working in it and closes itself soon after they stop, which is what a phone
# left on a table needs (2026-12-02). A status check does not renew it, so a
# page sitting open in another tab cannot hold the door.
GRANT_TTL = timedelta(minutes=3)
# Renew at most once per minute (or half TTL if GRANT_TTL is shorter) so bursts
# of authenticated vault reads do not contend on SQLite write locks.
GRANT_RENEW_INTERVAL = timedelta(seconds=60)
MAX_FAILED_ATTEMPTS = 5
LOCKOUT = timedelta(minutes=5)
MIN_PASSPHRASE_LENGTH = 8
MIN_GESTURE_POINTS = 4
MAX_GESTURE_POINTS = 9


def normalize_gesture(points: Sequence[int]) -> str:
    """Validate and canonicalize a 3x3 grid gesture sequence without echoing input."""
    if not (MIN_GESTURE_POINTS <= len(points) <= MAX_GESTURE_POINTS):
        raise ValueError(
            f"Connect at least {MIN_GESTURE_POINTS} points."
        )
    seen: set[int] = set()
    normalized: list[str] = []
    for point in points:
        if isinstance(point, bool) or not isinstance(point, int) or not (0 <= point <= 8):
            raise ValueError("Invalid gesture pattern.")
        if point in seen:
            raise ValueError("Each dot can only be used once.")
        seen.add(point)
        normalized.append(str(point))
    return "-".join(normalized)


def space_for(user: User) -> VaultSpace:
    space, _ = VaultSpace.objects.get_or_create(user=user)
    return space


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_grant(space: VaultSpace) -> str:
    token = secrets.token_urlsafe(32)
    space.grant_hash = digest(token)
    space.grant_expires_at = timezone.now() + GRANT_TTL
    space.failed_attempts = 0
    space.locked_until = None
    space.save(
        update_fields=[
            "grant_hash",
            "grant_expires_at",
            "failed_attempts",
            "locked_until",
        ]
    )
    return token


def _should_renew_grant(expires_at: datetime | None, now: datetime) -> bool:
    if expires_at is None:
        return True
    min_elapsed = min(GRANT_RENEW_INTERVAL, GRANT_TTL / 2)
    return (now + GRANT_TTL - expires_at) >= min_elapsed


def grant_valid(
    space: VaultSpace,
    token: str | None,
    *,
    touch: bool = True,
    force_touch: bool = False,
    user: User | None = None,
) -> bool:
    """Whether ``token`` is this space's live grant, rate-limited renewing by default.

    ``touch=False`` asks without renewing: the status endpoint reports, and a
    report is not use. ``force_touch=True`` bypasses the renewal throttle for
    explicit refresh callers.
    """
    if user is not None and space.user_id != user.pk:
        return False
    if not token or not space.grant_active():
        return False
    if not hmac.compare_digest(space.grant_hash, digest(token)):
        return False
    if touch:
        now = timezone.now()
        if force_touch or _should_renew_grant(space.grant_expires_at, now):
            space.grant_expires_at = now + GRANT_TTL
            space.save(update_fields=["grant_expires_at"])
    return True


def require_unlocked(user: User, token: str | None) -> VaultSpace:
    """The user's space, or a 403 that does not say whether it exists."""
    if not isinstance(user, User) or not user.is_authenticated:
        raise PermissionDenied("The private space is locked.", code="vault_locked")
    space = VaultSpace.objects.for_user(user).first()
    if space is None or not space.has_passphrase:
        raise PermissionDenied("The private space is locked.", code="vault_locked")
    if not grant_valid(space, token, user=user):
        raise PermissionDenied("The private space is locked.", code="vault_locked")
    return space


def record_failure(space: VaultSpace) -> None:
    space.failed_attempts += 1
    if space.failed_attempts >= MAX_FAILED_ATTEMPTS:
        space.locked_until = timezone.now() + LOCKOUT
        space.failed_attempts = 0
    space.save(update_fields=["failed_attempts", "locked_until"])
