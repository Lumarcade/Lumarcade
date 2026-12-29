"""LAN sharing for the standalone build (1.6.0.20).

Binding the server to 0.0.0.0 (or ::) lets phones and other computers on the
same network reach it. The one thing that breaks that without help is CSRF:
librephotos.settings.standalone hard-codes CSRF_TRUSTED_ORIGINS to the
loopback URLs, so every POST from another device (login, actions) is a 403.
This module enumerates the machine's LAN addresses and, before Django loads,
puts ``http://<lan-ip>:<port>`` (plus loopback on the actual port) into the
CSRF_TRUSTED_ORIGINS environment variable, which the settings merge in.

Everything here is pure and testable without a network: lan.py only reads
psutil's interface table, and standalone.py calls configure() before any
Django import so the value is set when settings evaluate it and when the
migrate/startup child processes inherit the environment.
"""

from __future__ import annotations

import ipaddress
import os
import socket

from librephotos.env import env_list

# Hosts that mean "listen on every interface": the browser and the lock use
# loopback, but the socket is reachable from the LAN.
LAN_HOSTS = frozenset({"0.0.0.0", "::"})
DEFAULT_TRUSTED_LOOPBACK = ("localhost", "127.0.0.1")
# RFC 2544 benchmark range used by Clash / Mihomo / sing-box Fake-IP TUN adapters.
_PROXY_TUN_NETWORK = ipaddress.IPv4Network("198.18.0.0/15")
_RFC1918_NETWORKS = (
    ipaddress.IPv4Network("192.168.0.0/16"),
    ipaddress.IPv4Network("10.0.0.0/8"),
    ipaddress.IPv4Network("172.16.0.0/12"),
)


def _lan_priority(ip: str) -> int:
    """Rank RFC 1918 LAN addresses ahead of non-RFC1918 (e.g. Tailscale 100.64/10)."""
    parsed = ipaddress.IPv4Address(ip)
    for idx, net in enumerate(_RFC1918_NETWORKS):
        if parsed in net:
            return idx
    return len(_RFC1918_NETWORKS)


def binds_lan(host: str | None) -> bool:
    """True when *host* listens on interfaces other than loopback."""
    if not host:
        return False
    return host.strip() in LAN_HOSTS


def lan_ipv4_addresses() -> list[str]:
    """The machine's routable IPv4 addresses on the LAN, most likely first.

    Skips loopback, link-local (169.254.x.x, no DHCP) and anything that is not
    IPv4. The first address of an interface with a default route sorts first
    when psutil reports one; otherwise insertion order.
    """
    try:
        import psutil
    except ImportError:
        return []
    addresses: list[str] = []
    for _name, addrs in psutil.net_if_addrs().items():
        for addr in addrs:
            if addr.family != socket.AF_INET:
                continue
            ip = addr.address
            try:
                parsed = ipaddress.IPv4Address(ip)
            except ValueError:
                continue
            if (
                parsed.is_loopback
                or parsed.is_link_local
                or parsed.is_unspecified
                or parsed.is_multicast
                or parsed in _PROXY_TUN_NETWORK
            ):
                continue
            if ip not in addresses:
                addresses.append(ip)
    # Prefer an address that can reach a public host: on a multi-homed machine
    # the one with the default route is what phones resolve.
    routed = _default_route_address()
    if routed and routed in addresses:
        addresses.remove(routed)
        addresses.insert(0, routed)
    else:
        addresses.sort(key=_lan_priority)
    return addresses


def _default_route_address() -> str | None:
    """The source address of the default route, or None."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # connect() does not send anything on a UDP socket; it only resolves
        # which local address the route would use. 8.8.8.8 is unreachable from
        # an offline machine but connect() still picks a route when one exists.
        sock.connect(("8.8.8.8", 53))
        return sock.getsockname()[0]
    except OSError:
        return None
    finally:
        sock.close()


def lan_urls(port: int, scheme: str = "http") -> list[str]:
    """``scheme://<ip>:<port>`` for each LAN address, primary first (1.6.0.62)."""
    return [f"{scheme}://{ip}:{port}" for ip in lan_ipv4_addresses()]


def _is_loopback_host(host: str) -> bool:
    return host in ("127.0.0.1", "localhost", "::1", "[::1]")


def trusted_origins(host: str | None, port: int, scheme: str = "http") -> list[str]:
    """Every origin Django should trust for CSRF, de-duplicated, order stable.

    Loopback on the actual port always (the local browser); LAN origins when
    the host binds the LAN (wildcards enumerate the machine's addresses; a
    specific non-loopback host adds itself); anything the user already set in
    CSRF_TRUSTED_ORIGINS is kept at the end so a manual override is never lost.
    """
    origins: list[str] = [
        f"{scheme}://{name}:{port}" for name in DEFAULT_TRUSTED_LOOPBACK
    ]
    if host and not _is_loopback_host(host):
        if binds_lan(host):
            origins.extend(lan_urls(port, scheme))
        else:
            origins.append(f"{scheme}://{host}:{port}")
    for raw in env_list("CSRF_TRUSTED_ORIGINS"):
        extra = raw.strip()
        if extra and extra not in origins:
            origins.append(extra)
    # de-dup while keeping order
    return list(dict.fromkeys(origins))


def configure(host: str | None, port: int, scheme: str = "http") -> list[str]:
    """Set CSRF_TRUSTED_ORIGINS in the environment before Django imports it.

    Returns the list that was written, for logging and the tray. Safe to call
    repeatedly: each call recomputes from the current environment. Must run
    before ``django.setup()`` and before any child that imports the settings.
    """
    origins = trusted_origins(host, port, scheme)
    os.environ["CSRF_TRUSTED_ORIGINS"] = ",".join(origins)
    return origins
