from __future__ import annotations

from web3.logs import DISCARD

import time
from datetime import datetime, timezone

from .errors import ChronosealError, invalid
from .rules import (
    DEFAULT_CALLS_PER_DAY,
    HORIZONS,
    PERIODS,
    TLOCK_CIPHERTEXT_MAX_BYTES,
    CallPlaintext,
    compute_commitment,
    decode_plaintext,
    encode_plaintext,
    full_pay_skill_from_brier,
    parse_units_strict,
    random_salt,
)
from .sealed import seal_for_subscriber
from .tlock import lock_round_for, lock_to_round, round_time


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse(ts: str) -> float:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()


class SellerApi:
    def __init__(self, cs):
        self.cs = cs

    def _own_channel(self, channel_id: int) -> dict:
        acct = self.cs.require_account()
        ch = self.cs.chain.get_channel(channel_id)
        if not ch:
            raise ChronosealError("NOT_FOUND", f"Channel {channel_id} does not exist.")
        if ch["seller"].lower() != acct.address.lower():
            raise invalid(f"Channel {channel_id} belongs to another seller.")
        return ch

    def create_channel(self, *, name: str, symbols: list[str], horizon: str, period: str, price_usdg: str, full_pay_brier: float,
                       description: str = "", methodology: str | None = None, max_calls_per_day: int | None = None, max_subscribers: int = 100) -> dict:
        self.cs.require_account()
        if horizon not in HORIZONS:
            raise invalid("horizon must be 1h, 4h, 24h or 7d.")
        if period not in PERIODS:
            raise invalid("period must be 7d or 30d.")
        if not symbols:
            raise invalid("Give at least one symbol.")
        assets = []
        for s in dict.fromkeys(symbols):
            a = self.cs.asset(s)
            if not a["enabled"]:
                raise invalid(f"{s} is not enabled for new calls.")
            assets.append(a["assetId"])
        price = parse_units_strict(price_usdg, self.cs.usdg_decimals)
        skill = full_pay_skill_from_brier(full_pay_brier)
        doc = {"schema": "chronoseal.channel.v1", "name": name, "description": description}
        if methodology:
            doc["methodology"] = methodology
        meta = self.cs.api.post("/metadata", doc)
        h = HORIZONS[horizon]
        ids = sorted(assets, key=lambda x: int(x, 16))
        tx, receipt = self.cs.chain.send(lambda: self.cs.chain.call_book.functions.createChannel(
            [bytes.fromhex(a[2:]) for a in ids], h, PERIODS[period], max_calls_per_day or DEFAULT_CALLS_PER_DAY[h], max_subscribers, price, skill, meta["uri"], bytes.fromhex(meta["keccak256"][2:])))
        ev = self.cs.chain.call_book.events.ChannelCreated().process_receipt(receipt, errors=DISCARD)
        return {"channelId": ev[0]["args"]["channelId"], "txHash": tx, "metadataUri": meta["uri"]}

    def commit_call(self, *, channel_id: int, symbol: str, prob_up: float) -> dict:
        """Builds the call with a random salt, commits its hash, time-locks it to just after the horizon,
        journals it before sending, then seals a copy to every subscriber in window."""
        if not 0.01 <= prob_up <= 0.99:
            raise invalid("prob_up must be between 0.01 and 0.99.")
        bps = round(prob_up * 10_000)
        ch = self._own_channel(channel_id)
        if ch["retired"]:
            raise invalid(f"Channel {channel_id} is retired.")
        asset_id = self.cs.asset(symbol)["assetId"]
        if asset_id not in self.cs.chain.channel_assets(channel_id):
            raise invalid(f"{symbol} is not one of channel {channel_id}'s assets.")
        if self.cs.chain.calls_today(channel_id) >= ch["maxCallsPerDay"]:
            raise ChronosealError("CONTRACT_REVERT", f"Channel {channel_id} has used its {ch['maxCallsPerDay']} calls for today (UTC).", {"customError": "DailyCallLimit"})
        self.cs.assert_sequencer_up()
        salt = random_salt()
        plaintext = encode_plaintext(CallPlaintext(channel_id, asset_id, bps, salt))
        commitment = compute_commitment(self.cs.config["chainId"], self.cs.deployment["callBook"], channel_id, asset_id, bps, salt)
        now_s = max(time.time(), self.cs.w3.eth.get_block("latest")["timestamp"])
        tlock_round = lock_round_for(now_s, ch["horizon"])
        armored = lock_to_round(plaintext, tlock_round).encode()
        if len(armored) > TLOCK_CIPHERTEXT_MAX_BYTES:
            raise invalid("The time-locked call is larger than the contract allows.")
        entry = {"channelId": str(channel_id), "commitment": commitment, "plaintext": plaintext, "symbol": symbol, "createdAt": _now_iso()}
        self.cs.journal.append(entry)
        tx, receipt = self.cs.chain.send(lambda: self.cs.chain.call_book.functions.commitCall(channel_id, bytes.fromhex(commitment[2:]), armored))
        ev = self.cs.chain.call_book.events.CallCommitted().process_receipt(receipt, errors=DISCARD)[0]["args"]
        call_id = ev["callId"]
        self.cs.journal.append({**entry, "createdAt": _now_iso(), "callId": str(call_id), "txHash": tx})
        committed_at = self.cs.w3.eth.get_block(receipt["blockNumber"])["timestamp"]
        delivery = self._deliver(channel_id, call_id, committed_at, plaintext)
        return {
            "callId": call_id,
            "channelId": channel_id,
            "seq": ev["seq"],
            "txHash": tx,
            "commitment": commitment,
            "committedAt": committed_at,
            "opensAt": max(committed_at + ch["horizon"], round_time(tlock_round)),
            "tlockRound": tlock_round,
            "delivery": delivery,
        }

    def redeliver(self, *, call_id: int) -> dict:
        call = self.cs.chain.get_call(call_id)
        if not call:
            raise ChronosealError("NOT_FOUND", f"Call {call_id} does not exist.")
        self._own_channel(call["channelId"])
        entry = self.cs.journal.by_commitment(call["channelId"], call["commitment"])
        if not entry:
            raise ChronosealError("NOT_FOUND", f"Call {call_id} is not in this machine's journal ({self.cs.journal.dir}).")
        return self._deliver(call["channelId"], call_id, call["committedAt"], entry["plaintext"])

    def _deliver(self, channel_id: int, call_id: int, committed_at: int, plaintext: str) -> dict:
        report = {"callId": call_id, "subscribers": 0, "stored": 0, "alreadyDelivered": 0, "failed": [], "complete": False}
        deadline = time.time() + self.cs.delivery_wait_s
        status = [s for s in self.delivery_status(channel_id) if _parse(s["startTime"]) <= committed_at < _parse(s["endTime"])]
        pending = [(s["subId"], s["deliveryKey"]) for s in status]
        report["subscribers"] = len(pending)
        while pending:
            items = [{"callId": str(call_id), "subId": sub, "ciphertext": seal_for_subscriber(key, plaintext)} for sub, key in pending]
            retry, wait = [], 0.0
            for i in range(0, len(items), 500):
                for r in self.cs.api.post("/deliveries", {"items": items[i : i + 500]})["results"]:
                    if r["status"] == "STORED":
                        report["stored"] += 1
                    elif r["status"] in ("DUPLICATE", "CONFLICT"):
                        # Sealed boxes are randomised; only this seller can deliver its calls, so a
                        # conflict means the subscriber already holds an earlier copy.
                        report["alreadyDelivered"] += 1
                    elif "retryAfterMs" in r:
                        retry.append(next(p for p in pending if p[0] == r["subId"]))
                        wait = max(wait, r["retryAfterMs"] / 1000)
                    else:
                        report["failed"].append({"subId": r["subId"], "status": r["status"]})
            if not retry or time.time() + wait > deadline:
                report["failed"] += [{"subId": s, "status": "CALL_NOT_INDEXED"} for s, _ in retry]
                break
            pending = retry
            time.sleep(wait)
        report["complete"] = not report["failed"]
        return report

    def resolve_own(self, *, call_id: int) -> str:
        """Resolves one of this seller's calls from the local journal, without waiting for drand."""
        call = self.cs.chain.get_call(call_id)
        if not call:
            raise ChronosealError("NOT_FOUND", f"Call {call_id} does not exist.")
        if call["status"] != "COMMITTED":
            raise invalid(f"Call {call_id} is already {call['status']}.")
        ch = self._own_channel(call["channelId"])
        entry = self.cs.journal.by_commitment(call["channelId"], call["commitment"])
        if not entry:
            raise ChronosealError("NOT_FOUND", f"Call {call_id} is not in this machine's journal ({self.cs.journal.dir}).")
        pt = decode_plaintext(entry["plaintext"])
        asset = self.cs.chain.asset(pt.asset_id)
        committed_at = call["committedAt"]
        horizon_end = committed_at + ch["horizon"]
        if self.cs.w3.eth.get_block("latest")["timestamp"] < horizon_end:
            raise invalid(f"Call {call_id} can be resolved after unix time {horizon_end}.")
        start = self.cs.chain.find_round_at_or_after(asset["feed"], committed_at)
        if not start:
            raise invalid("No price round has been published since the call was committed yet.")
        end_round = 0
        if not (start["updatedAt"] - committed_at > asset["maxStartLag"] or start["updatedAt"] >= horizon_end):
            end = self.cs.chain.find_round_at_or_after(asset["feed"], horizon_end)
            if not end:
                raise invalid("No price round has been published since the horizon yet.")
            end_round = end["roundId"]
        tx, _ = self.cs.chain.send(lambda: self.cs.chain.call_book.functions.resolve(call_id, bytes.fromhex(pt.asset_id[2:]), pt.prob_up_bps, bytes.fromhex(pt.salt[2:]), start["roundId"], end_round))
        return tx

    def set_price(self, channel_id: int, price_usdg: str) -> str:
        self._own_channel(channel_id)
        return self.cs.chain.send(lambda: self.cs.chain.call_book.functions.setPrice(channel_id, parse_units_strict(price_usdg, self.cs.usdg_decimals)))[0]

    def set_accepting(self, channel_id: int, accepting: bool) -> str:
        self._own_channel(channel_id)
        return self.cs.chain.send(lambda: self.cs.chain.call_book.functions.setAcceptingSubscribers(channel_id, accepting))[0]

    def retire(self, channel_id: int) -> str:
        self._own_channel(channel_id)
        return self.cs.chain.send(lambda: self.cs.chain.call_book.functions.retire(channel_id))[0]

    def delivery_status(self, channel_id: int) -> list[dict]:
        return self.cs.api.request("GET", f"/me/channels/{channel_id}/delivery-status", auth=True)["subscriptions"]
