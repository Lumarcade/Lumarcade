"""Rows of the private space. No disk access lives here; see ``storage``."""

from __future__ import annotations

import uuid

from django.contrib.auth.hashers import check_password, make_password
from django.db import models
from django.utils import timezone

from api.models.scopes import OwnedQuerySet
from api.models.user import User


class VaultSpaceQuerySet(models.QuerySet["VaultSpace"]):
    def for_user(self, user: object) -> VaultSpaceQuerySet:
        if not isinstance(user, User) or not user.is_authenticated:
            return self.none()
        return self.filter(user=user)


class VaultSpace(models.Model):
    """One user's passphrase and the unlock grant it issues.

    The grant is a random token, stored hashed, with an expiry; a lock clears
    it, and so does any new unlock. There is one grant per user, so unlocking
    on a second device ends the first one's session, which is what a
    single-passphrase vault should do.
    """

    UNLOCK_PASSPHRASE = "passphrase"
    UNLOCK_GESTURE = "gesture"
    UNLOCK_METHODS = (
        (UNLOCK_PASSPHRASE, "Passphrase"),
        (UNLOCK_GESTURE, "Gesture"),
    )

    user = models.OneToOneField(
        User, on_delete=models.CASCADE, related_name="vault_space"
    )
    passphrase_hash = models.CharField(max_length=256, blank=True, default="")
    gesture_hash = models.CharField(max_length=256, blank=True, default="")
    gesture_enabled = models.BooleanField(default=False)
    default_unlock_method = models.CharField(
        max_length=16, choices=UNLOCK_METHODS, default=UNLOCK_PASSPHRASE
    )
    grant_hash = models.CharField(max_length=64, blank=True, default="")
    grant_expires_at = models.DateTimeField(null=True, blank=True)
    failed_attempts = models.PositiveIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = VaultSpaceQuerySet.as_manager()

    def __str__(self) -> str:
        return f"VaultSpace(user={self.user_id})"

    @property
    def has_passphrase(self) -> bool:
        return bool(self.passphrase_hash)

    def set_passphrase(self, passphrase: str) -> None:
        self.passphrase_hash = make_password(passphrase)
        self.save(update_fields=["passphrase_hash"])

    def passphrase_matches(self, passphrase: str) -> bool:
        return self.has_passphrase and check_password(passphrase, self.passphrase_hash)

    @property
    def has_gesture(self) -> bool:
        return bool(self.gesture_hash)

    @property
    def gesture_active(self) -> bool:
        return self.gesture_enabled and self.has_gesture

    @property
    def effective_default_unlock_method(self) -> str:
        if self.default_unlock_method == self.UNLOCK_GESTURE and self.gesture_active:
            return self.UNLOCK_GESTURE
        return self.UNLOCK_PASSPHRASE

    def set_gesture(self, canonical_gesture: str) -> None:
        self.gesture_hash = make_password(canonical_gesture)
        self.save(update_fields=["gesture_hash"])

    def clear_gesture(self) -> None:
        self.gesture_hash = ""
        self.gesture_enabled = False
        self.default_unlock_method = self.UNLOCK_PASSPHRASE
        self.save(
            update_fields=["gesture_hash", "gesture_enabled", "default_unlock_method"]
        )

    def gesture_matches(self, canonical_gesture: str) -> bool:
        return self.gesture_active and check_password(
            canonical_gesture, self.gesture_hash
        )

    @property
    def is_locked_out(self) -> bool:
        return self.locked_until is not None and self.locked_until > timezone.now()

    def grant_active(self) -> bool:
        return (
            bool(self.grant_hash)
            and self.grant_expires_at is not None
            and self.grant_expires_at > timezone.now()
        )

    def clear_grant(self) -> None:
        self.grant_hash = ""
        self.grant_expires_at = None
        self.save(update_fields=["grant_hash", "grant_expires_at"])


class VaultAlbumQuerySet(OwnedQuerySet["VaultAlbum"]):
    pass


class VaultAlbum(models.Model):
    owner = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="vault_albums"
    )
    title = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = VaultAlbumQuerySet.as_manager()

    class Meta:
        ordering = ("title", "id")

    def __str__(self) -> str:
        return self.title


class VaultItemQuerySet(OwnedQuerySet["VaultItem"]):
    pass


class VaultItem(models.Model):
    """A file in the vault directory; ``stored_name`` is server-generated."""

    PHOTO = "photo"
    VIDEO = "video"
    MEDIA_TYPES = ((PHOTO, "Photo"), (VIDEO, "Video"))

    album = models.ForeignKey(
        VaultAlbum,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="items",
    )
    owner = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="vault_items"
    )
    name = models.CharField(max_length=255)
    media_type = models.CharField(max_length=8, choices=MEDIA_TYPES)
    stored_name = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    size = models.BigIntegerField(default=0)
    # A library photo this item shows rather than holds (2026-12-04): the file stays where the
    # library found it, and the photo leaves the library's lists while the item exists.
    photo = models.ForeignKey(
        "api.Photo",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="vault_items",
    )
    source_path = models.CharField(max_length=1024, blank=True, default="")
    trashed_at = models.DateTimeField(null=True, blank=True, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    objects = VaultItemQuerySet.as_manager()

    class Meta:
        ordering = ("-created_at", "-id")

    def __str__(self) -> str:
        return self.name
