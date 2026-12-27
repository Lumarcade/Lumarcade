"""``GET /api/access/`` answers (1.6.0.63)."""

from rest_framework import serializers

from api.serializers.windows import WatchStatus


class AccessResponse(serializers.Serializer[None]):
    """Where this install answers, as the request that asked sees it."""

    watch = WatchStatus(required=False)
    scheme = serializers.CharField(help_text='"http" or "https"')
    host = serializers.CharField(help_text="The host and port the request came to")
    is_secure = serializers.BooleanField(
        help_text="Whether the request arrived over HTTPS"
    )
    lan_urls = serializers.ListField(
        child=serializers.CharField(),
        help_text="The machine's LAN addresses, at this scheme and port",
    )
    tunnel_urls = serializers.ListField(
        child=serializers.CharField(),
        help_text="Overlay-network addresses (100.64.0.0/10: Tailscale, WireGuard), if any",
    )
