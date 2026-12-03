"""Scoring, commitment and call encoding rules. Identical to packages/core and the contracts;
tested against the shared JSON fixtures."""

from __future__ import annotations

import json
import re
import secrets
from dataclasses import dataclass

from eth_abi import encode
from eth_utils import keccak, to_checksum_address

CHAIN_ID = 4663
HORIZONS = {"1h": 3600, "4h": 14400, "24h": 86400, "7d": 604800}
PERIODS = {"7d": 604800, "30d": 2592000}
DEFAULT_CALLS_PER_DAY = {3600: 24, 14400: 12, 86400: 4, 604800: 1}
BPS = 10_000
PROB_MIN_BPS = 100
PROB_MAX_BPS = 9_900
BRIER_SCALE = 100_000_000
BASELINE_BRIER = 25_000_000
UNREVEALED_SCORE = -75_000_000
FULL_PAY_SKILL_MIN = 500_000
FULL_PAY_SKILL_MAX = 10_000_000
WAD = 10**18
TLOCK_CIPHERTEXT_MAX_BYTES = 2_048
STATUSES = ["NONE", "COMMITTED", "RESOLVED", "VOID", "UNREVEALED"]
SUB_STATES = ["ACTIVE", "CLOSED", "ACCUMULATING", "SETTLED"]

_HEX32 = re.compile(r"^0x[0-9a-f]{64}$")
_DECIMAL = re.compile(r"^(0|[1-9][0-9]{0,19})$")
_UINT64_MAX = 2**64 - 1


class ScoringError(ValueError):
    pass


def is_valid_probability(prob_up_bps: int) -> bool:
    return isinstance(prob_up_bps, int) and not isinstance(prob_up_bps, bool) and PROB_MIN_BPS <= prob_up_bps <= PROB_MAX_BPS


def brier_bps2(prob_up_bps: int, outcome_up: bool) -> int:
    if not is_valid_probability(prob_up_bps):
        raise ScoringError(f"prob_up_bps must be an integer in [{PROB_MIN_BPS}, {PROB_MAX_BPS}]")
    d = prob_up_bps - (BPS if outcome_up else 0)
    return d * d


@dataclass(frozen=True)
class CallScore:
    status: str
    outcome_up: bool | None
    brier: int | None
    score: int


def score_call(prob_up_bps: int, start_answer: int, end_answer: int) -> CallScore:
    """Equal start and end prices make the call VOID (score 0, excluded from counts)."""
    if start_answer <= 0 or end_answer <= 0:
        raise ScoringError("price answers must be positive")
    if end_answer == start_answer:
        if not is_valid_probability(prob_up_bps):
            raise ScoringError("prob_up_bps out of range")
        return CallScore("VOID", None, None, 0)
    up = end_answer > start_answer
    b = brier_bps2(prob_up_bps, up)
    return CallScore("RESOLVED", up, b, BASELINE_BRIER - b)


def payout_fraction_wad(n: int, sum_score: int, full_pay_skill: int, min_calls: int) -> int:
    if full_pay_skill <= 0:
        raise ScoringError("full_pay_skill must be positive")
    if n < min_calls or n == 0 or sum_score <= 0:
        return 0
    q = (sum_score * WAD) // (n * full_pay_skill)
    return min(q, WAD)


@dataclass(frozen=True)
class SettlementSplit:
    seller_gross: int
    fee: int
    seller_net: int
    refund: int


def settlement_split(price: int, q_wad: int, fee_bps: int) -> SettlementSplit:
    if price < 0 or not 0 <= q_wad <= WAD:
        raise ScoringError("price must be non-negative and q within [0, 1e18]")
    gross = price * q_wad // WAD
    fee = gross * fee_bps // BPS
    return SettlementSplit(gross, fee, gross - fee, price - gross)


def full_pay_skill_from_brier(brier: float) -> int:
    skill = round((0.25 - brier) * BRIER_SCALE)
    if not FULL_PAY_SKILL_MIN <= skill <= FULL_PAY_SKILL_MAX:
        raise ScoringError(f"full-pay Brier must be between {0.25 - FULL_PAY_SKILL_MAX / 1e8} and {0.25 - FULL_PAY_SKILL_MIN / 1e8}")
    return skill


def asset_id_from_symbol(symbol: str) -> str:
    """assetId = keccak256(bytes(symbol)), e.g. "ETH/USD" or "NVDA"."""
    if not symbol:
        raise ValueError("symbol must not be empty")
    return "0x" + keccak(text=symbol).hex()


def compute_commitment(chain_id: int, call_book: str, channel_id: int, asset_id: str, prob_up_bps: int, salt: str) -> str:
    """keccak256(abi.encode(chainid, callBook, channelId, assetId, probUpBps, salt)), as CallBook.commitmentOf."""
    if not _HEX32.match(asset_id.lower()) or not _HEX32.match(salt.lower()):
        raise ValueError("asset_id and salt must be 32 bytes hex")
    if not is_valid_probability(prob_up_bps):
        raise ValueError("prob_up_bps out of range")
    if not 0 <= channel_id <= _UINT64_MAX:
        raise ValueError("channel_id must fit uint64")
    data = encode(
        ["uint256", "address", "uint64", "bytes32", "uint16", "bytes32"],
        [chain_id, to_checksum_address(call_book), channel_id, bytes.fromhex(asset_id[2:]), prob_up_bps, bytes.fromhex(salt[2:])],
    )
    return "0x" + keccak(data).hex()


def random_salt() -> str:
    return "0x" + secrets.token_bytes(32).hex()


@dataclass(frozen=True)
class CallPlaintext:
    channel_id: int
    asset_id: str
    prob_up_bps: int
    salt: str
    v: int = 1


def encode_plaintext(p: CallPlaintext) -> str:
    """Canonical JSON: keys sorted, no whitespace, lowercase hex, channelId as a decimal string."""
    if p.v != 1 or not 0 <= p.channel_id <= _UINT64_MAX:
        raise ValueError("invalid plaintext")
    if not _HEX32.match(p.asset_id.lower()) or not _HEX32.match(p.salt.lower()) or not is_valid_probability(p.prob_up_bps):
        raise ValueError("invalid plaintext")
    return (
        f'{{"assetId":"{p.asset_id.lower()}","channelId":"{p.channel_id}",'
        f'"probUpBps":{p.prob_up_bps},"salt":"{p.salt.lower()}","v":1}}'
    )


def decode_plaintext(text: str) -> CallPlaintext:
    try:
        o = json.loads(text)
    except ValueError as e:
        raise ValueError("plaintext is not valid JSON") from e
    if not isinstance(o, dict) or sorted(o) != ["assetId", "channelId", "probUpBps", "salt", "v"]:
        raise ValueError("plaintext must contain exactly assetId, channelId, probUpBps, salt, v")
    if o["v"] != 1:
        raise ValueError("unsupported plaintext version")
    if not isinstance(o["channelId"], str) or not _DECIMAL.match(o["channelId"]) or int(o["channelId"]) > _UINT64_MAX:
        raise ValueError("channelId must be a decimal string fitting uint64")
    for k in ("assetId", "salt"):
        if not isinstance(o[k], str) or not _HEX32.match(o[k].lower()):
            raise ValueError(f"{k} must be 0x-prefixed 32-byte hex")
    if not is_valid_probability(o["probUpBps"]):
        raise ValueError("probUpBps must be an integer between 100 and 9900")
    return CallPlaintext(int(o["channelId"]), o["assetId"].lower(), o["probUpBps"], o["salt"].lower())


_AMOUNT = re.compile(r"^(0|[1-9][0-9]*)(?:\.([0-9]+))?$")


def parse_units_strict(value: str, decimals: int) -> int:
    m = _AMOUNT.match(value.strip())
    if not m:
        raise ValueError(f"invalid amount: {value}")
    whole, frac = m.group(1), m.group(2) or ""
    if len(frac) > decimals:
        raise ValueError(f"amount has more than {decimals} decimals")
    return int(whole) * 10**decimals + int(frac.ljust(decimals, "0") or "0")


def format_units(raw: int, decimals: int) -> str:
    sign = "-" if raw < 0 else ""
    raw = abs(raw)
    whole, frac = divmod(raw, 10**decimals)
    s = f"{whole}.{str(frac).rjust(decimals, '0')}".rstrip("0").rstrip(".") if decimals else str(whole)
    return sign + s
