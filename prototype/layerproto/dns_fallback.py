"""Finds the Kaggle tunnel's address when the local DNS cannot.

The Kaggle notebooks are reached through a new `*.trycloudflare.com` address each session. Some home routers do not find
such a fresh name (they remember "no such name" from before the tunnel was up), while public DNS finds it at once. Then
every request fails with a name error although the notebook is running.

`install()` wraps `socket.getaddrinfo`: when the normal lookup of a tunnel name fails, it asks Cloudflare's DNS over
HTTPS (https://1.1.1.1/dns-query, an address, so it needs no lookup itself) and uses the answer. Only tunnel names are
looked up this way; everything else behaves as before. TLS still checks the certificate against the name, so a wrong
answer cannot pass as the tunnel.
"""
from __future__ import annotations

import socket
import threading
import time

import requests

TUNNEL_SUFFIXES = (".trycloudflare.com",)
DOH_URL = "https://1.1.1.1/dns-query?name={}&type=A"
_KEEP_S = 300

_lock = threading.Lock()
_cache: dict[str, tuple[float, list[str]]] = {}
_original = socket.getaddrinfo


def is_tunnel(host) -> bool:
    return isinstance(host, str) and host.lower().rstrip(".").endswith(TUNNEL_SUFFIXES)


def ask_public_dns(host: str, timeout: float = 8) -> list[str]:
    """The IPv4 addresses Cloudflare's DNS gives for `host` (empty when it knows none)."""
    with _lock:
        hit = _cache.get(host)
        if hit and time.time() - hit[0] < _KEEP_S:
            return hit[1]
    r = requests.get(DOH_URL.format(host), headers={"Accept": "application/dns-json"}, timeout=timeout)
    r.raise_for_status()
    data = r.json()
    ips = [a["data"] for a in data.get("Answer", []) if a.get("type") == 1]
    if ips:
        with _lock:
            _cache[host] = (time.time(), ips)
    return ips


def _getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):
    try:
        return _original(host, port, family, type, proto, flags)
    except socket.gaierror:
        if not is_tunnel(host) or family not in (0, socket.AF_INET):
            raise
        try:
            ips = ask_public_dns(host)
        except Exception:
            ips = []
        if not ips:
            raise
        return [info for ip in ips for info in _original(ip, port, socket.AF_INET, type, proto, flags)]


def install() -> None:
    """Turns the fallback on for this process (calling it again does nothing)."""
    socket.getaddrinfo = _getaddrinfo
