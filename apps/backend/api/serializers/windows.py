"""OpenAPI contracts for local scheduling and restoration endpoints."""
from rest_framework import serializers as s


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


class RestoreConnection(s.Serializer):
    comfyui_url = s.CharField(required=False)


class RestorePatch(RestoreConnection):
    enabled = s.BooleanField(required=False)
    default_resolution = s.IntegerField(required=False)
    default_frames = s.IntegerField(required=False)
    default_fps = s.IntegerField(required=False)
    default_prompt = s.CharField(required=False)
    default_negative_prompt = s.CharField(required=False)
    timeout_seconds = s.IntegerField(required=False)
    workflow_json = s.CharField(required=False)


class RestoreConfig(RestorePatch):
    default_workflow_template = s.CharField(required=False)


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
