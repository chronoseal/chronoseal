from __future__ import annotations

from web3.logs import DISCARD

import json
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable, Iterator

from eth_utils import to_checksum_address

from .errors import ChronosealError, invalid
from .rules import compute_commitment, decode_plaintext, parse_units_strict
from .sealed import delivery_public_key, open_sealed


@dataclass
class DecryptedCall:
    call_id: int
    channel_id: int
    sub_id: int
    symbol: str
    asset_id: str
    prob_up: float
    committed_at: datetime
    opens_at: datetime
    commitment: str
    verified: bool
    received_at: datetime


def _dt(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


class BuyerApi:
    def __init__(self, cs):
        self.cs = cs
        self._symbols: dict[str, str] | None = None
        self._horizons: dict[int, int] = {}

    def subscribe(self, *, channel_id: int, max_price_usdg: str | None = None) -> dict:
        """Approves the exact price if needed, then subscribes with the delivery secret's public key."""
        acct = self.cs.require_account()
        key = delivery_public_key(self.cs.require_delivery_secret())
        ch = self.cs.chain.get_channel(channel_id)
        if not ch:
            raise ChronosealError("NOT_FOUND", f"Channel {channel_id} does not exist.")
        price = ch["pricePerPeriod"]
        max_price = price if max_price_usdg is None else parse_units_strict(max_price_usdg, self.cs.usdg_decimals)
        if price > max_price:
            raise invalid(f"Channel {channel_id} now costs more than your maximum price.", {"price": str(price), "maxPrice": str(max_price)})
        usdg = self.cs.chain.usdg.functions
        if usdg.balanceOf(acct.address).call() < price:
            raise ChronosealError("INSUFFICIENT_USDG", "The wallet does not hold enough USDG for this subscription.")
        escrow = to_checksum_address(self.cs.deployment["escrow"])
        if usdg.allowance(acct.address, escrow).call() < price:
            self.cs.chain.send(lambda: usdg.approve(escrow, price))
        tx, receipt = self.cs.chain.send(lambda: self.cs.chain.escrow.functions.subscribe(channel_id, bytes.fromhex(key[2:]), max_price))
        ev = self.cs.chain.escrow.events.Subscribed().process_receipt(receipt, errors=DISCARD)[0]["args"]
        return {"subId": ev["subId"], "txHash": tx, "price": price, "deliveryKey": key}

    def _symbol(self, asset_id: str) -> str:
        if self._symbols is None:
            self._symbols = {a["assetId"].lower(): a["symbol"] or a["assetId"] for a in self.cs.api.get("/assets")["data"]}
        return self._symbols.get(asset_id.lower(), asset_id)

    def _horizon(self, channel_id: int) -> int:
        if channel_id not in self._horizons:
            ch = self.cs.chain.get_channel(channel_id)
            self._horizons[channel_id] = ch["horizon"] if ch else 0
        return self._horizons[channel_id]

    def open(self, row: dict) -> DecryptedCall:
        """Opens a delivery and checks it against the commitment onchain (not the API's copy)."""
        if not row.get("ciphertext"):
            raise ChronosealError("DECRYPT_FAILED", "This delivery has expired from the relay.")
        pt = decode_plaintext(open_sealed(self.cs.require_delivery_secret(), row["ciphertext"]))
        call_id = int(row["callId"])
        if pt.channel_id != int(row["channelId"]):
            raise ChronosealError("COMMITMENT_MISMATCH", "The delivery is for a different channel than the call.")
        onchain = self.cs.chain.get_call(call_id)
        commitment = compute_commitment(self.cs.config["chainId"], self.cs.deployment["callBook"], pt.channel_id, pt.asset_id, pt.prob_up_bps, pt.salt)
        committed = datetime.fromtimestamp(onchain["committedAt"], timezone.utc) if onchain else _dt(row["committedAt"])
        return DecryptedCall(
            call_id=call_id,
            channel_id=pt.channel_id,
            sub_id=int(row["subId"]),
            symbol=self._symbol(pt.asset_id),
            asset_id=pt.asset_id,
            prob_up=pt.prob_up_bps / 10_000,
            committed_at=committed,
            opens_at=datetime.fromtimestamp(committed.timestamp() + self._horizon(pt.channel_id), timezone.utc),
            commitment=onchain["commitment"] if onchain else row.get("commitment", ""),
            verified=bool(onchain) and onchain["commitment"].lower() == commitment.lower(),
            received_at=_dt(row.get("receivedAt") or datetime.now(timezone.utc).isoformat()),
        )

    def calls(self, *, sub_id: int | None = None, since: datetime | None = None, on_error: Callable[[ChronosealError, dict], None] | None = None) -> list[DecryptedCall]:
        out, cursor = [], None
        while True:
            page = self.cs.api.request("GET", "/me/deliveries", auth=True, query={"subId": sub_id, "since": since.isoformat().replace("+00:00", "Z") if since else None, "limit": 100, "cursor": cursor})
            for row in page["data"]:
                try:
                    out.append(self.open(row))
                except Exception as e:  # noqa: BLE001
                    err = e if isinstance(e, ChronosealError) else ChronosealError("DECRYPT_FAILED", str(e))
                    if on_error:
                        on_error(err, row)
            cursor = page.get("nextCursor")
            if not cursor:
                return out

    def stream(self, *, sub_id: int | None = None, max_reconnects: int | None = None) -> Iterator[DecryptedCall]:
        """Live deliveries. Reconnects with backoff and catches up from the last delivery seen."""
        since = datetime.now(timezone.utc)
        seen: set[tuple[int, int]] = set()
        backoff, attempts, first = 1.0, 0, True

        def fresh(c: DecryptedCall) -> bool:
            nonlocal since
            k = (c.call_id, c.sub_id)
            if k in seen:
                return False
            seen.add(k)
            since = max(since, c.received_at)
            return True

        while max_reconnects is None or attempts <= max_reconnects:
            try:
                events = self.cs.api.events("/me/stream")
                if not first:
                    for c in self.calls(sub_id=sub_id, since=since):
                        if fresh(c):
                            yield c
                first, backoff = False, 1.0
                for event, data in events:
                    if event != "delivery.created":
                        continue
                    d = json.loads(data)
                    if sub_id is not None and int(d["subId"]) != sub_id:
                        continue
                    c = self.open(d)
                    if fresh(c):
                        yield c
            except ChronosealError:
                pass
            attempts += 1
            time.sleep(backoff)
            backoff = min(backoff * 2, 30)

    def settle(self, sub_id: int, batch: int = 200) -> str:
        """Closes the period if it has ended, accumulates scores as calls become final, then finalizes."""
        self.cs.require_account()
        esc = self.cs.chain.escrow.functions
        last = None
        for _ in range(200):
            sub = self.cs.chain.get_subscription(sub_id)
            if not sub:
                raise ChronosealError("NOT_FOUND", f"Subscription {sub_id} does not exist.")
            if sub["state"] == "SETTLED":
                if not last:
                    raise invalid(f"Subscription {sub_id} is already settled.")
                return last
            if sub["state"] == "ACTIVE":
                last = self.cs.chain.send(lambda: esc.closePeriod(sub_id))[0]
                continue
            if sub["state"] == "ACCUMULATING" and sub["cursor"] == sub["endSeq"]:
                last = self.cs.chain.send(lambda: esc.finalize(sub_id))[0]
                continue
            end_seq = sub["endSeq"]
            if sub["state"] != "ACCUMULATING":
                ch = self.cs.chain.get_channel(sub["channelId"])
                end_seq = self.cs.chain.find_end_seq(sub["channelId"], sub["startSeq"], ch["callCount"], sub["endTime"])
            last = self.cs.chain.send(lambda: esc.accumulate(sub_id, end_seq, batch))[0]
        raise ChronosealError("CONTRACT_REVERT", f"Subscription {sub_id} did not settle within 200 transactions.")

    def subscriptions(self, state: str | None = None) -> list[dict]:
        out, cursor = [], None
        while True:
            r = self.cs.api.request("GET", "/me/subscriptions", auth=True, query={"state": state, "limit": 100, "cursor": cursor})
            out += r["data"]
            cursor = r.get("nextCursor")
            if not cursor:
                return out
