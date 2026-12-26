from drf_spectacular.plumbing import resolve_type_hint
from rest_framework import serializers

REPORT_SCHEMA = resolve_type_hint(dict[str, bool])


class DiagnosticsQuery(serializers.Serializer):
    quick = serializers.BooleanField(required=False, default=False)
    export = serializers.BooleanField(required=False, default=False)


class DeepDiagnosticsJobSerializer(serializers.Serializer):
    job_id = serializers.CharField()
    status = serializers.ChoiceField(choices=["running", "completed", "cancelled", "failed"])
    phase = serializers.ChoiceField(choices=["queued", "thumbnails", "backups", "finalize", "done"])
    done = serializers.IntegerField(min_value=0)
    total = serializers.IntegerField(min_value=0)
    checked_at = serializers.DateTimeField(allow_null=True)
    report = serializers.DictField(child=serializers.BooleanField(), allow_null=True)


class DiagnosticsStateSerializer(serializers.Serializer):
    job = DeepDiagnosticsJobSerializer(allow_null=True)
