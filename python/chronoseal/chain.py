"""Contract access with web3.py: reads, simulated writes with decoded custom errors, and the
Chainlink round search CallBook verifies (a port of packages/chain)."""

from __future__ import annotations

import json
from importlib import resources
from typing import Any, Callable

from eth_account.signers.local import LocalAccount
from eth_utils import keccak, to_checksum_address
from web3 import Web3
from web3.exceptions import ContractCustomError, ContractLogicError

from .errors import ChronosealError
from .rules import STATUSES, SUB_STATES

ABIS: dict[str, list] = json.loads(resources.files(__package__).joinpath("abis.json").read_text())
ZERO = "0x0000000000000000000000000000000000000000"
_AGG_MASK = (1 << 64) - 1


def _error_selectors() -> dict[str, str]:
    out = {}
    for abi in ABIS.values():
        for item in abi:
            if item.get("type") == "error":
                sig = f"{item['name']}({','.join(i['type'] for i in item['inputs'])})"
                out["0x" + keccak(text=sig)[:4].hex()] = item["name"]
    return out


_ERRORS = _error_selectors()


def custom_error_name(exc: BaseException) -> str | None:
    data = getattr(exc, "data", None) or (exc.args[1] if len(getattr(exc, "args", ())) > 1 else None)
    if isinstance(data, dict):
        data = data.get("data")
    if isinstance(data, str) and data.startswith("0x") and len(data) >= 10:
        return _ERRORS.get(data[:10].lower())
    return None


def _named(abi: list, fn: str, value: Any) -> dict:
    """Turns a struct tuple returned by web3 into a dict keyed by the ABI's component names."""
    item = next(i for i in abi if i.get("type") == "function" and i["name"] == fn)
    comps = item["outputs"][0]["components"]
    return {c["name"]: v for c, v in zip(comps, value)}


class Chain:
    def __init__(self, w3: Web3, deployment: dict, account: LocalAccount | None):
        self.w3 = w3
        self.deployment = deployment
        self.account = account
        a = lambda k: to_checksum_address(deployment[k])  # noqa: E731
        self.config = w3.eth.contract(address=a("config"), abi=ABIS["configAbi"])
        self.call_book = w3.eth.contract(address=a("callBook"), abi=ABIS["callBookAbi"])
        self.escrow = w3.eth.contract(address=a("escrow"), abi=ABIS["escrowAbi"])
        self.usdg = w3.eth.contract(address=a("usdg"), abi=ABIS["erc20Abi"])

    # ------------------------------------------------------------ writes

    def send(self, build: Callable[[], Any]) -> tuple[str, Any]:
        """Simulates (gas estimation), signs locally, sends and waits. Reverts become CONTRACT_REVERT."""
        if self.account is None:
            raise ChronosealError("MISSING_KEY", "This needs a private key (CHRONOSEAL_PRIVATE_KEY).")
        try:
            tx = build().build_transaction({"from": self.account.address, "nonce": self.w3.eth.get_transaction_count(self.account.address, "pending"), "chainId": self.w3.eth.chain_id})
        except (ContractCustomError, ContractLogicError) as e:
            name = custom_error_name(e)
            raise ChronosealError("CONTRACT_REVERT", f"The contract refused: {name or e}.", {"customError": name}) from e
        except ValueError as e:
            if "insufficient funds" in str(e).lower():
                raise ChronosealError("INSUFFICIENT_GAS", "The wallet does not have enough ETH for gas.") from e
            raise ChronosealError("CONTRACT_REVERT", str(e).split("\n")[0]) from e
        signed = self.account.sign_transaction(tx)
        h = self.w3.eth.send_raw_transaction(signed.raw_transaction)
        receipt = self.w3.eth.wait_for_transaction_receipt(h, timeout=120)
        if receipt["status"] != 1:
            raise ChronosealError("CONTRACT_REVERT", f"Transaction {h.hex()} reverted.", {"txHash": "0x" + h.hex().removeprefix("0x")})
        return "0x" + h.hex().removeprefix("0x"), receipt

    # ------------------------------------------------------------ reads

    def get_channel(self, channel_id: int) -> dict | None:
        c = _named(ABIS["callBookAbi"], "channel", self.call_book.functions.channel(channel_id).call())
        return None if c["seller"] == ZERO else {"channelId": channel_id, **c}

    def channel_assets(self, channel_id: int) -> list[str]:
        return ["0x" + bytes(a).hex() for a in self.call_book.functions.channelAssets(channel_id).call()]

    def get_call(self, call_id: int) -> dict | None:
        k = _named(ABIS["callBookAbi"], "call_", self.call_book.functions.call_(call_id).call())
        status = STATUSES[k["status"]] if k["status"] < len(STATUSES) else "NONE"
        if status == "NONE":
            return None
        k["status"] = status
        k["commitment"] = "0x" + bytes(k["commitment"]).hex()
        k["assetId"] = "0x" + bytes(k["assetId"]).hex()
        return {"callId": call_id, **k}

    def get_subscription(self, sub_id: int) -> dict | None:
        s = _named(ABIS["escrowAbi"], "subscription", self.escrow.functions.subscription(sub_id).call())
        if s["buyer"] == ZERO:
            return None
        s["state"] = SUB_STATES[s["state"]]
        s["deliveryKey"] = "0x" + bytes(s["deliveryKey"]).hex()
        return {"subId": sub_id, **s}

    def asset(self, asset_id: str, block: int | str = "latest") -> dict:
        a = _named(ABIS["configAbi"], "asset", self.config.functions.asset(bytes.fromhex(asset_id[2:])).call(block_identifier=block))
        return a

    def calls_today(self, channel_id: int) -> int:
        return self.call_book.functions.callsToday(channel_id).call()

    def call_id_at(self, channel_id: int, seq: int) -> int:
        return self.call_book.functions.callIdAt(channel_id, seq).call()

    def find_end_seq(self, channel_id: int, start_seq: int, call_count: int, end_time: int) -> int:
        lo, hi = start_seq, call_count
        while lo < hi:
            mid = (lo + hi) // 2
            k = self.get_call(self.call_id_at(channel_id, mid))
            if k and k["committedAt"] >= end_time:
                hi = mid
            else:
                lo = mid + 1
        return lo

    # ------------------------------------------------------------ Chainlink rounds

    def _feed(self, address: str):
        return self.w3.eth.contract(address=to_checksum_address(address), abi=ABIS["aggregatorProxyAbi"])

    def latest_round(self, feed: str, block: int | str = "latest") -> dict:
        r = self._feed(feed).functions.latestRoundData().call(block_identifier=block)
        return {"roundId": r[0], "answer": r[1], "updatedAt": r[3]}

    def round(self, feed: str, round_id: int) -> dict | None:
        try:
            r = self._feed(feed).functions.getRoundData(round_id).call()
        except Exception:
            return None
        return None if r[3] == 0 else {"roundId": round_id, "answer": r[1], "updatedAt": r[3]}

    def _last_round_of_phase(self, feed: str, phase: int) -> int:
        if phase < 1:
            return 0
        agg = self._feed(feed).functions.phaseAggregators(phase).call()
        if int(agg, 16) == 0:
            return 0
        return self.w3.eth.contract(address=agg, abi=ABIS["aggregatorRoundAbi"]).functions.latestRound().call()

    def _previous_updated_at(self, feed: str, round_id: int) -> int:
        phase, agg = round_id >> 64, round_id & _AGG_MASK
        if agg > 1:
            r = self.round(feed, round_id - 1)
            return r["updatedAt"] if r else 0
        if phase <= 1:
            return 0
        last = self._last_round_of_phase(feed, phase - 1)
        if last == 0:
            return 0
        r = self.round(feed, ((phase - 1) << 64) | last)
        return r["updatedAt"] if r else 0

    def _search_phase(self, feed: str, phase: int, hi: int, t: int) -> dict | None:
        lo, best = 1, None
        while lo <= hi:
            mid = (lo + hi) // 2
            r = self.round(feed, (phase << 64) | mid)
            if r and r["updatedAt"] >= t:
                best, hi = r, mid - 1
            else:
                lo = mid + 1
        return best

    def find_round_at_or_after(self, feed: str, t: int) -> dict | None:
        """The first round updated at or after `t`, exactly as CallBook.resolve verifies it."""
        latest = self.latest_round(feed)
        if latest["updatedAt"] < t:
            return None
        phase, hi = latest["roundId"] >> 64, latest["roundId"] & _AGG_MASK
        while True:
            found = self._search_phase(feed, phase, hi, t)
            if not found:
                return None
            if found["roundId"] & _AGG_MASK > 1:
                return found
            if self._previous_updated_at(feed, found["roundId"]) < t:
                return found
            phase -= 1
            hi = self._last_round_of_phase(feed, phase)
            if hi == 0:
                return found
