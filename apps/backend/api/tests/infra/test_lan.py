"""librephotos.lan: CSRF trusted origins so phones can POST (1.6.0.20)."""

import os
from unittest.mock import patch

from django.test import SimpleTestCase

from librephotos import lan


class BindsLanTest(SimpleTestCase):
    def test_wildcard_hosts_bind_the_lan(self):
        for host in ("0.0.0.0", "::", " 0.0.0.0 "):
            with self.subTest(host=host):
                self.assertTrue(lan.binds_lan(host))

    def test_loopback_does_not(self):
        for host in ("127.0.0.1", "localhost", None):
            with self.subTest(host=host):
                self.assertFalse(lan.binds_lan(host))


class LanIpsTest(SimpleTestCase):
    def test_loopback_and_link_local_are_filtered(self):
        fake = {
            "Loopback": [type("A", (), {"family": 2, "address": "127.0.0.1"})()],
            "Ethernet": [
                type("A", (), {"family": 2, "address": "169.254.1.1"})(),
                type("A", (), {"family": 2, "address": "192.168.1.20"})(),
                type("A", (), {"family": 23, "address": "fe80::1"})(),
            ],
            "Wifi": [type("A", (), {"family": 2, "address": "192.168.1.20"})()],
        }
        with (
            patch("psutil.net_if_addrs", return_value=fake),
            patch.object(lan, "_default_route_address", return_value="192.168.1.20"),
        ):
            self.assertEqual(lan.lan_ipv4_addresses(), ["192.168.1.20"])

    def test_no_psutil_returns_empty(self):
        with patch.dict("sys.modules", {"psutil": None}):
            self.assertEqual(lan.lan_ipv4_addresses(), [])

    def test_proxy_tun_benchmark_range_is_filtered(self):
        fake = {
            "Meta": [type("A", (), {"family": 2, "address": "198.18.0.1"})()],
            "WLAN": [type("A", (), {"family": 2, "address": "192.168.1.22"})()],
        }
        with (
            patch("psutil.net_if_addrs", return_value=fake),
            patch.object(lan, "_default_route_address", return_value="198.18.0.1"),
        ):
            self.assertEqual(lan.lan_ipv4_addresses(), ["192.168.1.22"])

    def test_rfc1918_preferred_when_default_route_is_filtered(self):
        fake = {
            "Meta": [type("A", (), {"family": 2, "address": "198.18.0.1"})()],
            "Tailscale": [type("A", (), {"family": 2, "address": "100.64.0.5"})()],
            "WLAN": [type("A", (), {"family": 2, "address": "192.168.1.22"})()],
        }
        with (
            patch("psutil.net_if_addrs", return_value=fake),
            patch.object(lan, "_default_route_address", return_value="198.18.0.1"),
        ):
            self.assertEqual(lan.lan_ipv4_addresses(), ["192.168.1.22", "100.64.0.5"])


class TrustedOriginsTest(SimpleTestCase):
    def setUp(self):
        self._env = patch.dict(os.environ)
        self._env.start()
        self.addCleanup(self._env.stop)
        os.environ.pop("CSRF_TRUSTED_ORIGINS", None)

    def test_loopback_host_only_trusts_loopback(self):
        with patch.object(lan, "lan_ipv4_addresses", return_value=["192.168.1.5"]):
            self.assertEqual(
                lan.trusted_origins("127.0.0.1", 8000),
                ["http://localhost:8000", "http://127.0.0.1:8000"],
            )

    def test_lan_host_adds_lan_origins(self):
        with patch.object(
            lan, "lan_ipv4_addresses", return_value=["192.168.1.5", "10.0.0.2"]
        ):
            self.assertEqual(
                lan.trusted_origins("0.0.0.0", 8000),
                [
                    "http://localhost:8000",
                    "http://127.0.0.1:8000",
                    "http://192.168.1.5:8000",
                    "http://10.0.0.2:8000",
                ],
            )

    def test_a_specific_lan_ip_host_adds_itself(self):
        with patch.object(lan, "lan_ipv4_addresses", return_value=[]):
            self.assertEqual(
                lan.trusted_origins("192.168.1.5", 8000),
                [
                    "http://localhost:8000",
                    "http://127.0.0.1:8000",
                    "http://192.168.1.5:8000",
                ],
            )

    def test_manual_origins_are_kept_and_deduplicated(self):
        os.environ["CSRF_TRUSTED_ORIGINS"] = (
            "http://localhost:8000,http://nas.local:8000"
        )
        with patch.object(lan, "lan_ipv4_addresses", return_value=[]):
            self.assertEqual(
                lan.trusted_origins("0.0.0.0", 8000),
                [
                    "http://localhost:8000",
                    "http://127.0.0.1:8000",
                    "http://nas.local:8000",
                ],
            )

    def test_configure_writes_the_environment(self):
        with patch.object(lan, "lan_ipv4_addresses", return_value=["192.168.1.5"]):
            written = lan.configure("0.0.0.0", 8000)
        self.assertEqual(written[-1], "http://192.168.1.5:8000")
        self.assertEqual(os.environ["CSRF_TRUSTED_ORIGINS"].split(","), written)
