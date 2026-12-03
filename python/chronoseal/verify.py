from __future__ import annotations

from .errors import ChronosealError
from .rules import UNREVEALED_SCORE, compute_commitment, score_call


class VerifyApi:
    """Checks published results from the chain alone: the reveal matches its commitment, the price
    rounds are the first at or after the commit time and the horizon, and the score follows."""

    def __init__(self, cs):
        self.cs = cs

    def _events(self, name: str, call_id: int):
        ev = getattr(self.cs.chain.call_book.events, name)()
        return ev.get_logs(from_block=int(self.cs.deployment.get("deploymentBlock", 0)), argument_filters={"callId": call_id})

    def call(self, call_id: int) -> dict:
        c = self.cs.chain.get_call(call_id)
        if not c:
            raise ChronosealError("NOT_FOUND", f"Call {call_id} does not exist.")
        checks: list[dict] = []

        def check(name: str, ok: bool, detail: str | None = None):
            checks.append({"name": name, "ok": bool(ok), "detail": detail})

        def done():
            return {"callId": call_id, "status": c["status"], "ok": all(x["ok"] for x in checks), "checks": checks, "score": c["score"] if c["status"] != "COMMITTED" else None}

        if c["status"] == "COMMITTED":
            return done()
        ch = self.cs.chain.get_channel(c["channelId"])
        expired = self._events("CallExpired", call_id)
        if expired and ch:
            target = c["committedAt"] + ch["horizon"]
            block = expired[0]["blockNumber"]
            missing = any(
                self.cs.chain.latest_round(self.cs.chain.asset(a, block)["feed"], block)["updatedAt"] < target for a in self.cs.chain.channel_assets(c["channelId"])
            )
            if c["status"] == "VOID":
                check("void because an asset had no price after the horizon", missing)
                check("void scores zero", c["score"] == 0)
            else:
                check("unrevealed while every asset had a price", not missing)
                check("unrevealed score is the fixed penalty", c["score"] == UNREVEALED_SCORE, str(c["score"]))
            return done()
        logs = self._events("CallResolved", call_id)
        if not logs or not ch:
            check("resolution event found", False)
            return done()
        ev = logs[0]["args"]
        asset_id = "0x" + bytes(ev["assetId"]).hex()
        salt = "0x" + bytes(ev["salt"]).hex()
        commitment = compute_commitment(self.cs.config["chainId"], self.cs.deployment["callBook"], c["channelId"], asset_id, ev["probUpBps"], salt)
        check("revealed call matches its commitment", commitment.lower() == c["commitment"].lower())
        asset = self.cs.chain.asset(asset_id)
        committed_at = c["committedAt"]
        horizon_end = committed_at + ch["horizon"]
        start = self.cs.chain.find_round_at_or_after(asset["feed"], committed_at)
        check("start round is the first at or after the commit", bool(start) and start["roundId"] == ev["startRoundId"])
        if c["status"] == "VOID":
            lagged = bool(start) and (start["updatedAt"] - committed_at > asset["maxStartLag"] or start["updatedAt"] >= horizon_end)
            check("void because the first price came too late", lagged)
            check("void scores zero", c["score"] == 0)
            return done()
        end = self.cs.chain.find_round_at_or_after(asset["feed"], horizon_end)
        check("end round is the first at or after the horizon", bool(end) and end["roundId"] == ev["endRoundId"])
        check("prices match the feed", bool(start and end) and start["answer"] == ev["startAnswer"] and end["answer"] == ev["endAnswer"])
        expected = score_call(ev["probUpBps"], ev["startAnswer"], ev["endAnswer"])
        check("score follows from probability and prices", expected.score == c["score"], f"{expected.score} vs {c['score']}")
        return done()

    def channel(self, channel_id: int) -> dict:
        ch = self.cs.chain.get_channel(channel_id)
        if not ch:
            raise ChronosealError("NOT_FOUND", f"Channel {channel_id} does not exist.")
        failed, scores, counts = [], [], {"RESOLVED": 0, "UNREVEALED": 0, "VOID": 0}
        for seq in range(ch["callCount"]):
            r = self.call(self.cs.chain.call_id_at(channel_id, seq))
            if not r["ok"]:
                failed.append(r)
            if r["status"] in counts:
                counts[r["status"]] += 1
            if r["status"] in ("RESOLVED", "UNREVEALED") and r["score"] is not None:
                scores.append(r["score"])
        mean = sum(scores) / len(scores) / 1e6 if scores else None
        mismatches = []
        try:
            rec = self.cs.read.channel(channel_id)["record"]
            for key, api_key in (("RESOLVED", "callsResolved"), ("UNREVEALED", "callsUnrevealed"), ("VOID", "callsVoid")):
                if rec[api_key] != counts[key]:
                    mismatches.append(f"{key.lower()} calls: chain {counts[key]}, API {rec[api_key]}")
            if mean is not None and rec["meanScore"] is not None and abs(rec["meanScore"] - mean) > 1e-6:
                mismatches.append(f"mean score: chain {mean}, API {rec['meanScore']}")
        except ChronosealError as e:
            mismatches.append(f"API record unavailable: {e.message}")
        return {"channelId": channel_id, "ok": not failed, "calls": ch["callCount"], "scored": len(scores), "failed": failed, "meanScore": mean, "apiMismatches": mismatches}
