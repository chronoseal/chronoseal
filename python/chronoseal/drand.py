from __future__ import annotations

import time

import httpx

from .errors import ChronosealError
from .tlock import QUICKNET_CHAIN_HASH, locked_round, open_with_signature, round_time, verify_beacon

DEFAULT_DRAND_URLS = ["https://api.drand.sh", "https://drand.cloudflare.com"]


class DrandOpener:
    """Opens time-locked calls once their round is out. Every beacon is checked against the network
    key before use, so relays need not be trusted."""

    def __init__(self, relays: list[str] | None = None, http: httpx.Client | None = None):
        self.relays = [r.rstrip("/") for r in (relays or DEFAULT_DRAND_URLS)]
        self.http = http or httpx.Client(timeout=10)

    def open(self, ciphertext: str, now: float | None = None) -> bytes | None:
        round_ = locked_round(ciphertext)
        if round_ is None:
            raise ChronosealError("DECRYPT_FAILED", "Not a time-locked call.")
        if round_time(round_) > (now if now is not None else time.time()):
            return None
        last: Exception | None = None
        for relay in self.relays:
            try:
                b = self.http.get(f"{relay}/{QUICKNET_CHAIN_HASH}/public/{round_}").json()
                if int(b["round"]) != round_ or not verify_beacon(round_, b["signature"]):
                    raise ValueError("beacon failed verification")
                return open_with_signature(ciphertext, b["signature"])
            except Exception as e:  # noqa: BLE001 - try the next relay
                last = e
        raise ChronosealError("DRAND_UNAVAILABLE", "No drand relay could open this call.", {"cause": str(last)})
