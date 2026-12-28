"""Request and response shapes of the private space."""

from __future__ import annotations

from typing import Any

from rest_framework import serializers

from api.drf.params import ClampedIntegerField, required_string
from api.vault.models import VaultItem, VaultSpace
from api.vault.unlock import (
    MAX_GESTURE_POINTS,
    MIN_GESTURE_POINTS,
    MIN_PASSPHRASE_LENGTH,
    normalize_gesture,
)


class VaultPassphraseField(serializers.CharField):
    """A new passphrase: long enough, never trimmed, never echoed in an error."""

    def __init__(self, *, help_text: str | None = None) -> None:
        super().__init__(
            min_length=MIN_PASSPHRASE_LENGTH,
            max_length=256,
            trim_whitespace=False,
            error_messages={
                "min_length": f"Use at least {MIN_PASSPHRASE_LENGTH} characters.",
                "blank": "Enter a passphrase.",
                "required": "Enter a passphrase.",
            },
            help_text=help_text,
        )


class VaultSetPassphraseRequest(serializers.Serializer[Any]):
    passphrase = VaultPassphraseField(help_text="The new passphrase.")
    current_passphrase = serializers.CharField(
        required=False,
        allow_blank=True,
        trim_whitespace=False,
        help_text="The passphrase in use, when one is already set.",
    )


class VaultGestureField(serializers.ListField):
    """A 3x3 gesture sequence of 4..9 unique dot indices (0..8), never echoed."""

    def __init__(self, **kwargs: Any) -> None:
        super().__init__(
            child=serializers.IntegerField(min_value=0, max_value=8),
            min_length=MIN_GESTURE_POINTS,
            max_length=MAX_GESTURE_POINTS,
            error_messages={
                "min_length": f"Connect at least {MIN_GESTURE_POINTS} dots.",
                "max_length": f"Connect at most {MAX_GESTURE_POINTS} dots.",
            },
            **kwargs,
        )

    def to_internal_value(self, data: Any) -> list[int]:
        points = super().to_internal_value(data)
        try:
            normalize_gesture(points)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc
        return points


class VaultUnlockRequest(serializers.Serializer[Any]):
    passphrase = serializers.CharField(
        required=False,
        allow_blank=False,
        trim_whitespace=False,
        help_text="The passphrase of this user's vault.",
    )
    gesture = VaultGestureField(
        required=False,
        help_text="A 3x3 gesture pattern (4 to 9 unique dot indices 0-8).",
    )

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        has_passphrase = "passphrase" in attrs
        has_gesture = "gesture" in attrs
        if has_passphrase == has_gesture:
            raise serializers.ValidationError(
                "Provide either a passphrase or a gesture."
            )
        return attrs


class VaultGestureConfigRequest(serializers.Serializer[Any]):
    enabled = serializers.BooleanField(required=False)
    gesture = VaultGestureField(required=False)
    default_unlock_method = serializers.ChoiceField(
        choices=[VaultSpace.UNLOCK_PASSPHRASE, VaultSpace.UNLOCK_GESTURE],
        required=False,
    )
    clear = serializers.BooleanField(required=False, default=False)


class VaultStatusResponse(serializers.Serializer[Any]):
    has_passphrase = serializers.BooleanField()
    unlocked = serializers.BooleanField()
    expires_at = serializers.DateTimeField(allow_null=True)
    has_gesture = serializers.BooleanField(default=False)
    gesture_enabled = serializers.BooleanField(default=False)
    default_unlock_method = serializers.ChoiceField(
        choices=[VaultSpace.UNLOCK_PASSPHRASE, VaultSpace.UNLOCK_GESTURE],
        default=VaultSpace.UNLOCK_PASSPHRASE,
    )


class VaultUnlockResponse(serializers.Serializer[Any]):
    token = serializers.CharField()
    expires_at = serializers.DateTimeField()
    unlocked = serializers.BooleanField(default=True)


class VaultAlbumRequest(serializers.Serializer[Any]):
    title = required_string("A title is required.", "The album's name.")


class VaultAlbumResponse(serializers.Serializer[Any]):
    id = serializers.IntegerField()
    title = serializers.CharField()
    item_count = serializers.IntegerField()
    created_at = serializers.DateTimeField()


class VaultRoamQuery(serializers.Serializer[Any]):
    """What ``/api/vault/roam/`` takes: how many, from which album, and what to skip."""

    count = ClampedIntegerField(
        default=10,
        lowest=1,
        highest=50,
        help_text="How many items to draw (default 10, at most 50).",
    )
    album_id = serializers.IntegerField(
        required=False,
        allow_null=True,
        help_text="Draw only from this album; absent or null draws from the whole space.",
    )
    videos_only = serializers.BooleanField(default=False, help_text="Draw only videos.")
    exclude = serializers.ListField(
        child=serializers.IntegerField(),
        default=list,
        allow_empty=True,
        help_text="Ids the page already showed, so the next batch is new.",
    )


class VaultMediaQuery(serializers.Serializer[Any]):
    """The signed address of an item's file or its still (1.6.0.27).

    ``<img>`` and ``<video>`` cannot send ``X-Vault-Token``, so the item's
    payload carries a signed address instead; a request with ``sig`` is
    authorised by that signature rather than by the header grant.
    """

    sig = serializers.CharField(
        required=False,
        allow_blank=True,
        trim_whitespace=False,
        help_text="The signature the item's file_url or thumb_url carries.",
    )


class VaultItemResponse(serializers.Serializer[Any]):
    id = serializers.IntegerField()
    album_id = serializers.IntegerField(allow_null=True)
    name = serializers.CharField()
    media_type = serializers.ChoiceField(choices=[VaultItem.PHOTO, VaultItem.VIDEO])
    size = serializers.IntegerField()
    created_at = serializers.DateTimeField()
    trashed_at = serializers.DateTimeField(allow_null=True)
    has_library_photo = serializers.BooleanField()
    # The grid draws the still, the viewer plays the file; both addresses are
    # signed and expire, so an <img>/<video> needs no header (1.6.0.27).
    has_thumb = serializers.BooleanField()
    thumb_url = serializers.CharField(allow_null=True)
    file_url = serializers.CharField()


class VaultItemIdsRequest(serializers.Serializer[Any]):
    item_ids = serializers.ListField(
        child=serializers.IntegerField(), allow_empty=False
    )


class VaultTrashRequest(VaultItemIdsRequest):
    trashed = serializers.BooleanField(default=True)


class VaultAlbumPageResponse(serializers.Serializer[Any]):
    """The page envelope the paginator writes, with vault albums as results."""

    count = serializers.IntegerField()
    next = serializers.CharField(allow_null=True)
    previous = serializers.CharField(allow_null=True)
    results = VaultAlbumResponse(many=True)
    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    num_pages = serializers.IntegerField()


class VaultItemPageResponse(serializers.Serializer[Any]):
    count = serializers.IntegerField()
    next = serializers.CharField(allow_null=True)
    previous = serializers.CharField(allow_null=True)
    results = VaultItemResponse(many=True)
    page = serializers.IntegerField()
    page_size = serializers.IntegerField()
    num_pages = serializers.IntegerField()


class VaultUploadResponse(serializers.Serializer[Any]):
    item = VaultItemResponse()


class VaultItemNameResponse(serializers.Serializer[Any]):
    """Pure-text item entry for on-demand pull-out: never exposes thumb_url or file_url."""

    id = serializers.IntegerField()
    album_id = serializers.IntegerField(allow_null=True)
    name = serializers.CharField()
    media_type = serializers.ChoiceField(choices=[VaultItem.PHOTO, VaultItem.VIDEO])
    size = serializers.IntegerField()
    created_at = serializers.DateTimeField()
    has_library_photo = serializers.BooleanField()


class VaultItemNameListResponse(serializers.Serializer[Any]):
    count = serializers.IntegerField()
    results = VaultItemNameResponse(many=True)


class VaultThumbStatusResponse(serializers.Serializer[Any]):
    pending = serializers.IntegerField()
