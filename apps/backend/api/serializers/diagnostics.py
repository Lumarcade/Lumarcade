from rest_framework import serializers

REPORT_SCHEMA = serializers.DictField(child=serializers.BooleanField())


class DiagnosticsQuery(serializers.Serializer):
    export = serializers.BooleanField(required=False, default=False)
