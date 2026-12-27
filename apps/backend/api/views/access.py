"""``GET /api/access/`` (1.6.0.63): the addresses this install answers on.

The phone has to be told one URL, and which one depends on where it is: the LAN
address at home, a tunnel's address on the road (Tailscale and WireGuard hand
out 100.64.0.0/10 ones). This answers both, plus the scheme the request came in
with, so the page can say "this is HTTPS" or "this is plain HTTP, only for the
LAN".
"""

from __future__ import annotations

import ipaddress

from drf_spectacular.utils import extend_schema
from rest_framework.permissions import IsAuthenticated
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from api.directory_watcher import watch_status
from api.drf.request_user import request_user
from api.serializers.access import AccessResponse
from api.views.recovery import LibraryAdmin
from librephotos import lan

# Tailscale, WireGuard and the other overlays hand out addresses out of the
# carrier-grade NAT range; an address there is a tunnel, not the LAN.
TUNNEL_NETWORK = ipaddress.ip_network("100.64.0.0/10")


def is_tunnel_address(address: str) -> bool:
    """Whether ``address`` belongs to an overlay network (1.6.0.63)."""
    try:
        return ipaddress.IPv4Address(address) in TUNNEL_NETWORK
    except ValueError:
        return False


def access_addresses(port: int, scheme: str) -> tuple[list[str], list[str]]:
    """The LAN and tunnel URLs this machine answers on, each with ``scheme``."""
    lan_urls: list[str] = []
    tunnel_urls: list[str] = []
    for address in lan.lan_ipv4_addresses():
        url = f"{scheme}://{address}:{port}"
        (tunnel_urls if is_tunnel_address(address) else lan_urls).append(url)
    return lan_urls, tunnel_urls


class AccessView(APIView):
    """Where this install can be reached, from this request's point of view."""

    permission_classes = (IsAuthenticated,)

    @extend_schema(responses=AccessResponse)
    def get(self, request: Request, format: str | None = None) -> Response:
        user = request_user(request)
        extra = {"watch": watch_status.report(user)} if LibraryAdmin().has_permission(request, self) else {}
        scheme = "https" if request.is_secure() else "http"
        port = request.get_port()
        lan_urls, tunnel_urls = access_addresses(int(port), scheme)
        return Response(
            {
                **extra,
                "scheme": scheme,
                "host": request.get_host(),
                "is_secure": request.is_secure(),
                "lan_urls": lan_urls,
                "tunnel_urls": tunnel_urls,
            }
        )
