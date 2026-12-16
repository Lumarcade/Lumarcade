from drf_spectacular.plumbing import resolve_type_hint
from rest_framework import serializers

REPORT_SCHEMA = resolve_type_hint(dict[str, bool])


class DiagnosticsQuery(serializers.Serializer):
    quick = serializers.BooleanField(required=False, default=False)
    export = serializers.BooleanField(required=False, default=False)
