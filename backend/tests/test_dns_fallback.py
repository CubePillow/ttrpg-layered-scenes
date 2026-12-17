"""The public DNS fallback for the Kaggle tunnel's name (prototype/layerproto/dns_fallback.py)."""
import socket
import sys

import pytest

from kaggle_connection import PROTOTYPE_DIR

if str(PROTOTYPE_DIR) not in sys.path:
    sys.path.insert(0, str(PROTOTYPE_DIR))
from layerproto import dns_fallback  # noqa: E402

TUNNEL = "some-words-here.trycloudflare.com"


@pytest.fixture
def router(monkeypatch):
    """A local DNS that knows addresses but not tunnel names, and a public DNS that knows the tunnel"""
    asked = []

    def local(host, port, family=0, type=0, proto=0, flags=0):
        if host[0].isdigit():
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (host, port))]
        raise socket.gaierror(11001, "getaddrinfo failed")

    def public(host, timeout=8):
        asked.append(host)
        return ["104.16.230.132"] if dns_fallback.is_tunnel(host) else []

    monkeypatch.setattr(dns_fallback, "_original", local)
    monkeypatch.setattr(dns_fallback, "ask_public_dns", public)
    return asked


def test_a_tunnel_name_the_router_misses_is_found_publicly(router):
    infos = dns_fallback._getaddrinfo(TUNNEL, 443)
    assert infos[0][4] == ("104.16.230.132", 443)
    assert router == [TUNNEL]


def test_other_names_still_fail_as_before(router):
    with pytest.raises(socket.gaierror):
        dns_fallback._getaddrinfo("example.invalid", 443)
    assert router == []


def test_a_name_public_dns_does_not_know_fails_as_before(monkeypatch, router):
    monkeypatch.setattr(dns_fallback, "ask_public_dns", lambda host, timeout=8: [])
    with pytest.raises(socket.gaierror):
        dns_fallback._getaddrinfo(TUNNEL, 443)


def test_ipv6_only_lookups_are_left_alone(router):
    with pytest.raises(socket.gaierror):
        dns_fallback._getaddrinfo(TUNNEL, 443, socket.AF_INET6)


def test_tunnel_names():
    assert dns_fallback.is_tunnel("ABC.TryCloudflare.com.")
    assert not dns_fallback.is_tunnel("trycloudflare.com.evil.example")
    assert not dns_fallback.is_tunnel(None)
