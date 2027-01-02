"""OpenAPI contracts for local scheduling and restoration endpoints."""
from rest_framework import serializers as s

from api.drf.params import JsonBooleanField, JsonIntegerField, JsonStringField
from api.models.duplicate import normalize_user_tags


class WatchStatus(s.Serializer):
    enabled = s.BooleanField()
    mode = s.CharField()
    folders = s.ListField(child=s.CharField())


class RecoveryRequest(s.Serializer):
    action = s.ChoiceField(choices=("save", "backup", "restore", "list"))
    enabled = s.BooleanField(required=False)
    keep = s.IntegerField(min_value=1, max_value=90, required=False)
    target = s.CharField(max_length=1024, allow_blank=True, required=False)
    source = s.ChoiceField(choices=("local", "remote"), default="local")
    point = s.CharField(max_length=80, required=False)
    confirm = s.BooleanField(default=False)

    def validate(self, attrs):
        if attrs["action"] == "save" and not {"keep", "target", "enabled"} <= attrs.keys():
            raise s.ValidationError("Incomplete policy")
        if attrs["action"] == "restore" and not (attrs.get("point") and attrs["confirm"]):
            raise s.ValidationError("Confirmation required")
        return attrs


class RecoveryResponse(s.Serializer):
    enabled = s.BooleanField()
    keep = s.IntegerField()
    target = s.CharField()
    state = s.DictField()
    points = s.ListField(child=s.CharField())


class SchedulePatch(s.Serializer):
    enabled = s.BooleanField(required=False)
    idle_minutes = s.IntegerField(required=False)
    yield_on_active = s.BooleanField(required=False)
    tasks = s.DictField(child=s.BooleanField(), required=False)
    reset_learning = s.BooleanField(required=False)


class ScheduleStatus(s.Serializer):
    enabled = s.BooleanField()
    idle_minutes = s.IntegerField()
    yield_on_active = s.BooleanField()
    tasks = s.DictField(child=s.BooleanField())
    hourly_hits = s.ListField(child=s.FloatField())
    learned_quiet_hours = s.ListField(child=s.IntegerField())
    idle_seconds = s.IntegerField()
    currently_idle = s.BooleanField()
    currently_yielding = s.BooleanField()
    last_auto_run_at = s.DateTimeField(allow_null=True)
    last_auto_run_summary = s.CharField(allow_blank=True)


class IdleRecognitionStatusSerializer(s.Serializer):
    active = s.BooleanField()
    stage = s.ChoiceField(
        choices=("aigc", "nsfw", "video_frames"),
        allow_null=True,
        required=False,
    )
    processed = s.IntegerField(min_value=0)
    total = s.IntegerField(min_value=0)
    remaining = s.IntegerField(min_value=0)
    updated_at = s.CharField(allow_null=True, required=False)
    pending_count = s.IntegerField(min_value=0, required=False, default=0)
    last_auto_run_at = s.CharField(allow_null=True, required=False)
    last_auto_run_summary = s.CharField(allow_blank=True, required=False, default="")


class IdleRecognitionRunNowResponseSerializer(s.Serializer):
    started = s.BooleanField()
    already_running = s.BooleanField()
    enqueued_users = s.IntegerField(min_value=0)
    status = IdleRecognitionStatusSerializer()


class RestoreConnection(s.Serializer):
    comfyui_url = s.CharField(required=False)


class RestorePatch(RestoreConnection):
    comfyui_launch_path = s.CharField(required=False, allow_blank=True)
    comfyui_idle_shutdown_minutes = s.IntegerField(required=False, min_value=0)
    enabled = s.BooleanField(required=False)
    default_resolution = s.IntegerField(required=False)
    default_frames = s.IntegerField(required=False)
    default_fps = s.IntegerField(required=False)
    default_prompt = s.CharField(required=False)
    default_negative_prompt = s.CharField(required=False)
    timeout_seconds = s.IntegerField(required=False)
    workflow_json = s.CharField(required=False)


class RestoreConfig(RestorePatch):
    can_auto_start = s.BooleanField(required=False)
    managed_running = s.BooleanField(required=False)
    default_workflow_template = s.CharField(required=False)


class ComfyUIStartResponse(s.Serializer):
    ready = s.BooleanField()
    can_auto_start = s.BooleanField()
    managed_running = s.BooleanField()
    error = s.CharField(required=False)


class RestoreDevice(s.Serializer):
    name = s.CharField()
    type = s.CharField()
    vram_total = s.IntegerField()
    vram_free = s.IntegerField()


class RestoreReachability(s.Serializer):
    reachable = s.BooleanField()
    devices = RestoreDevice(many=True)
    error = s.CharField(required=False)
    comfyui_version = s.CharField(required=False)


class RestoreStart(s.Serializer):
    image_hash = s.CharField()
    region = s.DictField(child=s.FloatField(), required=False)
    start_time = s.FloatField(min_value=0, required=False)
    resolution = s.IntegerField(required=False)
    fps = s.IntegerField(min_value=1, max_value=60, required=False)
    frames = s.IntegerField(min_value=1, max_value=241, required=False)
    prompt = s.CharField(required=False)
    negative_prompt = s.CharField(required=False)
    seed = s.IntegerField(required=False)


class RestoreStatus(s.Serializer):
    job_id = s.CharField()
    finished = s.BooleanField()
    failed = s.BooleanField()
    cancelled = s.BooleanField()
    progress_current = s.IntegerField()
    progress_target = s.IntegerField()
    progress_step = s.CharField(allow_null=True)
    result = s.DictField()
    error = s.CharField(allow_null=True)


class VideoDateResult(s.Serializer):
    available = s.IntegerField()
    updated = s.IntegerField()
    skipped = s.IntegerField()


class OcrDrawerItem(s.Serializer):
    image_hash = s.CharField()
    snippet = s.CharField()


class OcrDrawerPage(s.Serializer):
    items = OcrDrawerItem(many=True)
    has_more = s.BooleanField()


class SimilarItem(s.Serializer):
    image_hash = s.CharField()
    date = s.DateTimeField(allow_null=True)
    score = s.FloatField()


class SimilarPage(s.Serializer):
    status = s.ChoiceField(choices=["no_vector", "empty", "ok"])
    items = SimilarItem(many=True)


class CleanupItem(s.Serializer):
    image_hash = s.CharField()
    video = s.BooleanField()


class CleanupPage(s.Serializer):
    items = CleanupItem(many=True)
    next_cursor = s.UUIDField(required=False, allow_null=True)


class PickGroup(s.Serializer):
    kind = s.ChoiceField(choices=["burst", "duplicate"])
    group = s.UUIDField()


class KeepPick(PickGroup):
    best = s.UUIDField()
    members = s.ListField(child=s.UUIDField(), min_length=2)


class PickResult(s.Serializer):
    best = s.UUIDField()
    members = s.ListField(child=s.UUIDField())
    reasons = s.ListField(child=s.CharField())
    enhanced = s.BooleanField()


class StoryRequest(s.Serializer):
    image_hashes = s.ListField(
        child=JsonStringField(), allow_empty=False, required=False
    )
    album_id = JsonIntegerField(min_value=1, max_value=2**63 - 1, required=False)
    select_all = JsonBooleanField(required=False)
    query = s.DictField(required=False)
    excluded_hashes = s.ListField(child=JsonStringField(), required=False)

    def validate(self, attrs):
        raw = self.initial_data
        if not isinstance(raw, dict):
            raise s.ValidationError("Expected a JSON object.")
        keys = set(raw.keys())
        if keys == {"image_hashes"}:
            return {"mode": "hashes", "image_hashes": attrs["image_hashes"]}
        if keys == {"album_id"}:
            return {"mode": "album", "album_id": attrs["album_id"]}
        if keys == {"select_all", "query", "excluded_hashes"}:
            if not attrs.get("select_all"):
                raise s.ValidationError({"select_all": "Must be true."})
            return {
                "mode": "select_all",
                "query": attrs["query"],
                "excluded_hashes": attrs["excluded_hashes"],
            }
        raise s.ValidationError(
            "Provide exactly one of image_hashes, album_id, or select_all+query+excluded_hashes."
        )


class StoryItem(s.Serializer):
    image_hash = s.CharField()
    filename = s.CharField(allow_blank=True)
    time = s.CharField(allow_blank=True)
    place = s.CharField(allow_blank=True)
    caption = s.CharField(allow_blank=True)


class StoryDay(s.Serializer):
    date = s.CharField(allow_null=True)
    items = StoryItem(many=True)


class StoryDraft(s.Serializer):
    title = s.CharField(allow_blank=True)
    total_days = s.IntegerField()
    places = s.ListField(child=s.CharField())
    days = StoryDay(many=True)


class BlindBoxItem(s.Serializer):
    id = s.CharField()
    image_hash = s.CharField()
    video = s.BooleanField()
    taken = s.DateTimeField(allow_null=True)
    place = s.CharField(allow_blank=True)
    favorite = s.BooleanField()


class BlindBoxResponse(s.Serializer):
    exhausted = s.BooleanField(required=False)
    item = BlindBoxItem(allow_null=True)
    remaining = s.IntegerField()


class YearComparePhoto(s.Serializer):
    id = s.CharField()
    image_hash = s.CharField()
    video = s.BooleanField()
    taken = s.DateTimeField()
    year = s.IntegerField()
    place = s.CharField(allow_blank=True)


class YearComparePair(s.Serializer):
    pair_key = s.CharField()
    reason = s.ChoiceField(choices=["same_day", "same_season", "same_person", "same_place"])
    label = s.CharField(allow_blank=True)
    year_gap = s.IntegerField()
    before = YearComparePhoto()
    after = YearComparePhoto()


class YearCompareResponse(s.Serializer):
    pair = YearComparePair(allow_null=True)
    remaining = s.IntegerField()


class QuickDuplicateScanRequest(s.Serializer):
    mode = s.ChoiceField(choices=("strict", "loose"), default="strict")
    dry_run = s.BooleanField(default=False)


class QuickDuplicateScanResponse(s.Serializer):
    mode = s.ChoiceField(choices=("strict", "loose"))
    dry_run = s.BooleanField()
    groups_found = s.IntegerField()
    groups_created = s.IntegerField()
    groups_updated = s.IntegerField()
    groups_cleared = s.IntegerField()
    photos_matched = s.IntegerField()
    video_groups = s.IntegerField()
    photo_groups = s.IntegerField()
    elapsed_ms = s.IntegerField()


class DuplicateMetaPatch(s.Serializer):
    note = s.CharField(
        required=False, allow_blank=True, allow_null=True, max_length=2000
    )
    user_tags = s.ListField(child=s.CharField(allow_blank=True), required=False)

    def validate_user_tags(self, value: list[str]) -> list[str]:
        cleaned = normalize_user_tags(value)
        if len(cleaned) > 20:
            raise s.ValidationError("At most 20 tags are allowed per group.")
        for tag in cleaned:
            if len(tag) > 32:
                raise s.ValidationError("Each tag must be at most 32 characters.")
        return cleaned


class DuplicateMetaResponse(s.Serializer):
    id = s.UUIDField()
    note = s.CharField(allow_null=True, allow_blank=True)
    user_tags = s.ListField(child=s.CharField())
    match_reasons = s.ListField(child=s.CharField())


class FaceRebuildResponse(s.Serializer):
    status = s.BooleanField()
    job_id = s.CharField(allow_null=True)
    job_ids = s.ListField(child=s.CharField())
    cleared_encodings = s.IntegerField()
    deleted_video_frame_faces = s.IntegerField()
    videos_marked_for_rescan = s.IntegerField()
    preserved_named_faces = s.IntegerField()


class PendingFolderItemSerializer(s.Serializer):
    id = s.CharField()
    name = s.CharField()
    path = s.CharField()
    kind = s.ChoiceField(choices=("image", "video"))
    size = s.IntegerField()
    mtime = s.DateTimeField()
    is_writing = s.BooleanField()


class PendingFolderResponseSerializer(s.Serializer):
    folder = s.CharField()
    items = PendingFolderItemSerializer(many=True)
    total = s.IntegerField()
    truncated = s.BooleanField()


class IngestModePendingCountsSerializer(s.Serializer):
    tags = s.IntegerField()
    clip = s.IntegerField()
    faces = s.IntegerField()
    ocr = s.IntegerField()
    geolocation = s.IntegerField()
    bursts = s.IntegerField()
    video_probe = s.IntegerField()
    total = s.IntegerField()


class IngestModeStatusSerializer(s.Serializer):
    fast_ingest_only = s.BooleanField()
    fast_ingest_probe_hdr = s.BooleanField()
    ai_enrich_schedule_enabled = s.BooleanField()
    ai_enrich_schedule_hour = s.IntegerField()
    last_auto_backfill_date = s.CharField(allow_blank=True)
    can_edit = s.BooleanField()
    pending = IngestModePendingCountsSerializer()


class IngestModePatchSerializer(s.Serializer):
    fast_ingest_only = s.BooleanField(required=False)
    fast_ingest_probe_hdr = s.BooleanField(required=False)
    ai_enrich_schedule_enabled = s.BooleanField(required=False)
    ai_enrich_schedule_hour = s.IntegerField(min_value=0, max_value=23, required=False)


class IngestBackfillResponseSerializer(s.Serializer):
    queued = s.ListField(child=s.CharField())
    skipped = s.ListField(child=s.CharField())
    job_ids = s.ListField(child=s.CharField())
    total_queued = s.IntegerField()


class ReviewItemSerializer(s.Serializer):
    image_hash = s.CharField()
    video = s.BooleanField()
    taken_at = s.CharField(allow_null=True)
    aigc_score = s.FloatField(allow_null=True)
    aigc_source = s.CharField(allow_blank=True)
    aigc_peak_frame_score = s.FloatField(allow_null=True)
    aigc_status = s.CharField()
    nsfw_score = s.FloatField(allow_null=True)
    nsfw_status = s.CharField()


class ReviewListResponseSerializer(s.Serializer):
    items = ReviewItemSerializer(many=True)
    total = s.IntegerField()
    page = s.IntegerField()
    page_size = s.IntegerField()
    has_more = s.BooleanField()


class AigcReviewActionSerializer(s.Serializer):
    image_hashes = s.ListField(child=s.CharField(), allow_empty=False)
    action = s.ChoiceField(choices=("ignore", "confirm", "reset", "move_to_vault", "trash"))


class NsfwReviewActionSerializer(s.Serializer):
    image_hashes = s.ListField(child=s.CharField(), allow_empty=False)
    action = s.ChoiceField(choices=("ignore", "reset", "move_to_vault"))


class ReviewSettingsSerializer(s.Serializer):
    nsfw_auto_vault_enabled = s.BooleanField()
    nsfw_auto_vault_threshold = s.FloatField()
    auto_detect_enabled = s.BooleanField()
    aigc_model_installed = s.BooleanField()
    nsfw_model_installed = s.BooleanField()


class ReviewSettingsPatchSerializer(s.Serializer):
    nsfw_auto_vault_enabled = s.BooleanField(required=False)
    auto_detect_enabled = s.BooleanField(required=False)


class MovieSubtitleSerializer(s.Serializer):
    index = s.IntegerField()
    label = s.CharField()
    ext = s.CharField(allow_blank=True)


class MovieItemSerializer(s.Serializer):
    id = s.IntegerField()
    title = s.CharField()
    rel_dir = s.CharField(allow_blank=True)
    file_name = s.CharField()
    duration_sec = s.FloatField()
    width = s.IntegerField(allow_null=True)
    height = s.IntegerField(allow_null=True)
    file_size = s.IntegerField()
    has_poster = s.BooleanField()
    subtitles = MovieSubtitleSerializer(many=True)
    tmdb_id = s.IntegerField(allow_null=True)
    overview = s.CharField(allow_blank=True)
    rating = s.FloatField(allow_null=True)
    release_year = s.IntegerField(allow_null=True)
    genres = s.ListField(child=s.CharField())
    position_sec = s.FloatField()
    last_watched_at = s.CharField(allow_null=True)


class MovieListResponseSerializer(s.Serializer):
    items = MovieItemSerializer(many=True)
    continue_watching = MovieItemSerializer(many=True)
    folders = s.ListField(child=s.CharField())
    years = s.ListField(child=s.IntegerField())
    genres = s.ListField(child=s.CharField())
    total = s.IntegerField()
    page = s.IntegerField()
    page_size = s.IntegerField()
    has_more = s.BooleanField()


class MovieConfigSerializer(s.Serializer):
    root_path = s.CharField(allow_blank=True)
    has_tmdb_key = s.BooleanField()
    tmdb_enabled = s.BooleanField()
    last_scanned_at = s.CharField(allow_null=True)


class MovieConfigPatchSerializer(s.Serializer):
    root_path = s.CharField(max_length=1024, allow_blank=True, required=False)
    tmdb_api_key = s.CharField(max_length=256, allow_blank=True, required=False)
    tmdb_enabled = s.BooleanField(required=False)

    def validate_root_path(self, value: str) -> str:
        from api.movies.scanner import validate_movie_root_path

        try:
            return validate_movie_root_path(value)
        except ValueError as exc:
            raise s.ValidationError(str(exc)) from exc


class MovieProgressPatchSerializer(s.Serializer):
    position_sec = s.FloatField(min_value=0.0)
    duration_sec = s.FloatField(min_value=0.0, required=False, allow_null=True)


class MovieScrapeRequestSerializer(s.Serializer):
    movie_id = s.IntegerField(min_value=1, required=False)


class WatermarkRegionSerializer(s.Serializer):
    x = s.FloatField(min_value=0.0, max_value=1.0)
    y = s.FloatField(min_value=0.0, max_value=1.0)
    w = s.FloatField(min_value=0.0, max_value=1.0)
    h = s.FloatField(min_value=0.0, max_value=1.0)
    confidence = s.FloatField(min_value=0.0, max_value=1.0, required=False)
    corner = s.CharField(allow_blank=True, required=False)


class WatermarkDetectResponseSerializer(s.Serializer):
    regions = WatermarkRegionSerializer(many=True)
    image_width = s.IntegerField()
    image_height = s.IntegerField()
    lama_installed = s.BooleanField()


class WatermarkRemoveRequestSerializer(s.Serializer):
    mask_png_base64 = s.CharField(allow_blank=True, required=False, default="")
    regions = WatermarkRegionSerializer(many=True, required=False, default=list)
    mode = s.ChoiceField(choices=("auto", "lama", "fast"), default="auto")
    save = s.BooleanField(default=False)


class WatermarkRemoveResponseSerializer(s.Serializer):
    preview_data_url = s.CharField()
    engine_used = s.ChoiceField(choices=("lama_onnx", "opencv_fast"))
    lama_installed = s.BooleanField()
    fallback_reason = s.CharField(allow_null=True)
    saved = s.BooleanField()
    new_image_hash = s.CharField(allow_null=True)
    output_filename = s.CharField(allow_null=True)
