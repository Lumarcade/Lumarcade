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
    duration_seconds = serializers.FloatField(allow_null=True, required=False, default=None)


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


class VaultDuplicateGroupResponse(serializers.Serializer[Any]):
    group_id = serializers.CharField()
    match_type = serializers.ChoiceField(choices=["exact", "visual"])
    recommended_keep_id = serializers.IntegerField()
    items = VaultItemResponse(many=True)
    total_size = serializers.IntegerField()
    reclaimable_size = serializers.IntegerField()


class VaultDuplicatesResponse(serializers.Serializer[Any]):
    groups = VaultDuplicateGroupResponse(many=True)
    total_groups = serializers.IntegerField()
    total_reclaimable_size = serializers.IntegerField()
    scanning = serializers.BooleanField(default=False)
    scanned_count = serializers.IntegerField(default=0)
    total_candidates = serializers.IntegerField(default=0)


class VaultDuplicatesResolveRequest(serializers.Serializer[Any]):
    trash_ids = serializers.ListField(
        child=serializers.IntegerField(), allow_empty=False
    )
    keep_id = serializers.IntegerField(required=False, allow_null=True)


class VaultDuplicatesResolveResponse(serializers.Serializer[Any]):
    trashed = serializers.IntegerField()


class VaultWatermarkRemoveResponse(serializers.Serializer[Any]):
    preview_data_url = serializers.CharField()
    engine_used = serializers.ChoiceField(choices=["lama_onnx", "opencv_fast"])
    lama_installed = serializers.BooleanField()
    fallback_reason = serializers.CharField(allow_null=True)
    saved = serializers.BooleanField()
    new_item = VaultItemResponse(allow_null=True, required=False)


class VaultAIRestoreStartRequest(serializers.Serializer[Any]):
    region = serializers.DictField(child=serializers.FloatField(), required=False)
    start_time = serializers.FloatField(min_value=0, required=False)
    resolution = serializers.IntegerField(required=False)
    fps = serializers.IntegerField(min_value=1, max_value=60, required=False)
    frames = serializers.IntegerField(min_value=1, max_value=241, required=False)
    prompt = serializers.CharField(required=False, allow_blank=True)
    negative_prompt = serializers.CharField(required=False, allow_blank=True)
    seed = serializers.IntegerField(required=False)


class VaultAIRestoreStartResponse(serializers.Serializer[Any]):
    job_id = serializers.CharField()


class VaultAIRestoreJobStatusResponse(serializers.Serializer[Any]):
    job_id = serializers.CharField()
    item_id = serializers.IntegerField()
    finished = serializers.BooleanField()
    failed = serializers.BooleanField()
    cancelled = serializers.BooleanField()
    progress_current = serializers.IntegerField()
    progress_target = serializers.IntegerField()
    progress_step = serializers.CharField(allow_null=True)
    result = serializers.DictField()
    error = serializers.CharField(allow_null=True)


class VaultOcrEntryResponse(serializers.Serializer[Any]):
    item = VaultItemResponse()
    snippet = serializers.CharField()
    scanned_at = serializers.CharField(allow_null=True)


class VaultOcrListResponse(serializers.Serializer[Any]):
    items = VaultOcrEntryResponse(many=True)
    total = serializers.IntegerField()
    scanned_count = serializers.IntegerField()
    unscanned_count = serializers.IntegerField()
    has_more = serializers.BooleanField()


class VaultSandboxScanRequest(serializers.Serializer[Any]):
    item_ids = serializers.ListField(
        child=serializers.IntegerField(), required=False, allow_empty=True
    )
    album_id = serializers.IntegerField(required=False, allow_null=True)
    limit = ClampedIntegerField(default=20, lowest=1, highest=100)
    force = serializers.BooleanField(default=False)


class VaultOcrScanResponse(serializers.Serializer[Any]):
    scanned = serializers.IntegerField()
    errors = serializers.IntegerField()
    remaining = serializers.IntegerField()
    total_scanned = serializers.IntegerField()


class VaultReviewEntryResponse(serializers.Serializer[Any]):
    item = VaultItemResponse()
    aigc_score = serializers.FloatField()
    aigc_source = serializers.CharField(allow_blank=True)
    aigc_status = serializers.ChoiceField(choices=["pending", "confirmed", "ignored"])
    scanned_at = serializers.CharField(allow_null=True)


class VaultReviewListResponse(serializers.Serializer[Any]):
    items = VaultReviewEntryResponse(many=True)
    total = serializers.IntegerField()
    unscanned_count = serializers.IntegerField()
    aigc_model_installed = serializers.BooleanField()
    has_more = serializers.BooleanField()


class VaultReviewScanResponse(serializers.Serializer[Any]):
    scanned = serializers.IntegerField()
    errors = serializers.IntegerField()
    remaining = serializers.IntegerField()
    aigc_model_installed = serializers.BooleanField()


class VaultReviewActionRequest(serializers.Serializer[Any]):
    item_ids = serializers.ListField(
        child=serializers.IntegerField(), allow_empty=False
    )
    action = serializers.ChoiceField(choices=["confirm", "ignore", "reset", "trash"])


class VaultReviewActionResponse(serializers.Serializer[Any]):
    updated = serializers.IntegerField()
    action = serializers.CharField()
