"""drand time-lock encryption, byte-compatible with tlock-js (age format, armored).

Only drand quicknet ("bls-unchained-g1-rfc9380") is supported: beacon signatures are on G1 and
the network key on G2. Encryption needs only the network's public key, so it works offline.
Decryption needs the beacon signature for the round; `verify_beacon` checks a signature first.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import math
import re
import secrets

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import ChaCha20Poly1305
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from py_ecc.bls.hash_to_curve import hash_to_G1
from py_ecc.bls.point_compression import compress_G2, decompress_G1, decompress_G2
from py_ecc.optimized_bls12_381 import FQ12, G2, curve_order, eq, field_modulus, multiply, pairing

QUICKNET_CHAIN_HASH = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"
QUICKNET_PUBLIC_KEY = (
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d"
    "1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a"
)
QUICKNET_GENESIS = 1692803367
QUICKNET_PERIOD = 3
OPEN_MARGIN_SECONDS = 30
DST_G1 = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_"

_AGE_VERSION = "age-encryption.org/v1"
_ARMOR_HEADER = "-----BEGIN AGE ENCRYPTED FILE-----"
_ARMOR_FOOTER = "-----END AGE ENCRYPTED FILE-----"
_CHUNK = 64 * 1024


class TlockError(ValueError):
    pass


# ---------------------------------------------------------------- rounds

def round_at_or_after(unix_seconds: float) -> int:
    if unix_seconds <= QUICKNET_GENESIS:
        return 1
    return math.ceil((unix_seconds - QUICKNET_GENESIS) / QUICKNET_PERIOD) + 1


def round_time(round_: int) -> int:
    return QUICKNET_GENESIS + (round_ - 1) * QUICKNET_PERIOD


def lock_round_for(now_seconds: float, horizon_seconds: int) -> int:
    """The round a call committed now is locked to: first round at or after now + horizon + margin."""
    return round_at_or_after(now_seconds + horizon_seconds + OPEN_MARGIN_SECONDS)


# ---------------------------------------------------------------- curve helpers

def _g2_from_bytes(b: bytes):
    return decompress_G2((int.from_bytes(b[:48], "big"), int.from_bytes(b[48:96], "big")))


def _g2_to_bytes(pt) -> bytes:
    z1, z2 = compress_G2(pt)
    return z1.to_bytes(48, "big") + z2.to_bytes(48, "big")


def _conj(x: FQ12) -> FQ12:
    c = list(x.coeffs)
    return FQ12([c[i] if i % 2 == 0 else -c[i] for i in range(12)])


def _pairing(g1, g2) -> FQ12:
    """The pairing as @noble/curves computes it (py_ecc's value to the power -3)."""
    return _conj(pairing(g2, g1) ** 3)


def _gt_bytes(x: FQ12) -> bytes:
    """Fp12 serialised as noble's tower (Fp6[w], Fp2[v]), highest coefficients first."""
    f = [int(c) % field_modulus for c in x.coeffs]
    # py_ecc's flat basis has w^6 = u + 1, so w^d (d < 6) carries (f_d + f_{d+6}) + f_{d+6} u.
    fp2 = {d: ((f[d] + f[d + 6]) % field_modulus, f[d + 6]) for d in range(6)}

    def fp2b(c):
        return c[1].to_bytes(48, "big") + c[0].to_bytes(48, "big")

    def fp6b(k):
        return b"".join(fp2b(fp2[2 * j + k]) for j in (2, 1, 0))

    return fp6b(1) + fp6b(0)


def _xor(a: bytes, b: bytes) -> bytes:
    if len(a) != len(b):
        raise TlockError("incompatible sizes")
    return bytes(x ^ y for x, y in zip(a, b))


def _h2(gt: FQ12, n: int) -> bytes:
    return hashlib.sha256(b"IBE-H2" + _gt_bytes(gt)).digest()[:n]


def _h3(sigma: bytes, msg: bytes) -> int:
    base = hashlib.sha256(b"IBE-H3" + sigma + msg).digest()
    for i in range(1, 65535):
        data = bytearray(hashlib.sha256(i.to_bytes(2, "little") + base).digest())
        data[0] >>= 1
        n = int.from_bytes(data, "big")
        if n < curve_order:
            return n
    raise TlockError("could not derive a scalar")


def _h4(sigma: bytes, n: int) -> bytes:
    return hashlib.sha256(b"IBE-H4" + sigma).digest()[:n]


def _round_id(round_: int) -> bytes:
    return hashlib.sha256(round_.to_bytes(8, "big")).digest()


# ---------------------------------------------------------------- IBE (Boneh-Franklin, as tlock)

def _ibe_encrypt(public_key: bytes, round_: int, msg: bytes) -> bytes:
    qid = hash_to_G1(_round_id(round_), DST_G1, hashlib.sha256)
    gid = _pairing(qid, _g2_from_bytes(public_key))
    sigma = secrets.token_bytes(len(msg))
    r = _h3(sigma, msg)
    u = multiply(G2, r)
    v = _xor(sigma, _h2(gid**r, len(msg)))
    w = _xor(msg, _h4(sigma, len(msg)))
    return _g2_to_bytes(u) + v + w


def _ibe_decrypt(signature: bytes, body: bytes) -> bytes:
    if len(body) != 96 + 32:
        raise TlockError("unexpected tlock stanza size")
    u_bytes, v, w = body[:96], body[96:112], body[112:]
    u = _g2_from_bytes(u_bytes)
    sig = decompress_G1(int.from_bytes(signature, "big"))
    sigma = _xor(_h2(_pairing(sig, u), len(w)), v)
    msg = _xor(_h4(sigma, len(w)), w)
    if not eq(multiply(G2, _h3(sigma, msg)), u):
        raise TlockError("invalid proof: rP check failed")
    return msg


def verify_beacon(round_: int, signature_hex: str, public_key_hex: str = QUICKNET_PUBLIC_KEY) -> bool:
    """BLS check of an unchained quicknet beacon: e(sig, g2) == e(H(round), pk)."""
    try:
        sig = decompress_G1(int.from_bytes(bytes.fromhex(signature_hex), "big"))
    except Exception:
        return False
    h = hash_to_G1(_round_id(round_), DST_G1, hashlib.sha256)
    return pairing(G2, sig) == pairing(_g2_from_bytes(bytes.fromhex(public_key_hex)), h)


# ---------------------------------------------------------------- age

def _b64_raw(b: bytes) -> str:
    return base64.b64encode(b).decode().rstrip("=")


def _b64_raw_decode(s: str) -> bytes:
    return base64.b64decode(s + "=" * (-len(s) % 4))


def _hkdf(ikm: bytes, salt: bytes, info: bytes) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=info).derive(ikm)


def _header_mac(file_key: bytes, header: str) -> bytes:
    return hmac.new(_hkdf(file_key, b"", b"header"), header.encode(), hashlib.sha256).digest()


def _stream(key: bytes, data: bytes, seal: bool) -> bytes:
    aead = ChaCha20Poly1305(key)
    size = _CHUNK if seal else _CHUNK + 16
    chunks = math.ceil(len(data) / size)
    out = bytearray()
    for i in range(chunks):
        nonce = i.to_bytes(11, "big") + (b"\x01" if i == chunks - 1 else b"\x00")
        part = data[i * size : (i + 1) * size]
        out += aead.encrypt(nonce, part, None) if seal else aead.decrypt(nonce, part, None)
    return bytes(out)


def _armor(raw: bytes) -> str:
    b64 = base64.b64encode(raw).decode()
    lines = [b64[i : i + 64] for i in range(0, len(b64), 64)]
    footer = ("\n" if lines and len(lines[-1]) == 64 else "") + _ARMOR_FOOTER
    return f"{_ARMOR_HEADER}\n" + "\n".join(lines) + f"\n{footer}\n"


def _dearmor(text: str) -> bytes:
    text = text.strip()
    if not text.startswith(_ARMOR_HEADER) or not text.endswith(_ARMOR_FOOTER):
        raise TlockError("not an armored age file")
    lines = text[len(_ARMOR_HEADER) : -len(_ARMOR_FOOTER)].split("\n")
    if any(len(line) > 64 for line in lines) or len(lines[-1]) >= 64:
        raise TlockError("malformed armor")
    return base64.b64decode("".join(lines))


def lock_to_round(plaintext: str | bytes, round_: int, public_key_hex: str = QUICKNET_PUBLIC_KEY, chain_hash: str = QUICKNET_CHAIN_HASH) -> str:
    """Time-locks data to a drand round. Returns armored text, as tlock-js does."""
    if round_ < 1:
        raise TlockError("round must be at least 1")
    data = plaintext.encode() if isinstance(plaintext, str) else plaintext
    file_key = secrets.token_bytes(16)
    body = _ibe_encrypt(bytes.fromhex(public_key_hex), round_, file_key)
    stanza_lines = [_b64_raw(body)[i : i + 64] for i in range(0, len(_b64_raw(body)), 64)]
    header = f"{_AGE_VERSION}\n-> tlock {round_} {chain_hash}\n" + "\n".join(stanza_lines) + "\n---"
    nonce = secrets.token_bytes(16)
    payload = nonce + _stream(_hkdf(file_key, nonce, b"payload"), data, True)
    return _armor(f"{header} {_b64_raw(_header_mac(file_key, header))}\n".encode() + payload)


def locked_round(ciphertext: str) -> int | None:
    raw = _dearmor(ciphertext) if ciphertext.lstrip().startswith(_ARMOR_HEADER) else ciphertext.encode("latin-1")
    m = re.search(rb"-> tlock (\d+) ([0-9a-f]{64})", raw)
    return int(m.group(1)) if m else None


def open_with_signature(ciphertext: str, signature_hex: str) -> bytes:
    """Opens a time-locked ciphertext with the (already verified) beacon signature of its round."""
    raw = _dearmor(ciphertext) if ciphertext.lstrip().startswith(_ARMOR_HEADER) else ciphertext.encode("latin-1")
    try:
        sep = raw.index(b"\n--- ")
        header = raw[:sep].decode() + "\n---"
        end = raw.index(b"\n", sep + 1)
        mac = _b64_raw_decode(raw[sep + 5 : end].decode())
        payload = raw[end + 1 :]
        lines = header.split("\n")
        if lines[0] != _AGE_VERSION or not lines[1].startswith("-> tlock "):
            raise TlockError("not a tlock age file")
        body = _b64_raw_decode("".join(lines[2:-1]))
    except TlockError:
        raise
    except (ValueError, IndexError, UnicodeDecodeError) as e:
        raise TlockError("not a tlock age file") from e
    file_key = _ibe_decrypt(bytes.fromhex(signature_hex), body)
    if not hmac.compare_digest(_header_mac(file_key, header), mac):
        raise TlockError("header MAC does not match")
    return _stream(_hkdf(file_key, payload[:16], b"payload"), payload[16:], False)


__all__ = [
    "QUICKNET_CHAIN_HASH",
    "QUICKNET_PUBLIC_KEY",
    "OPEN_MARGIN_SECONDS",
    "TlockError",
    "lock_round_for",
    "lock_to_round",
    "locked_round",
    "open_with_signature",
    "round_at_or_after",
    "round_time",
    "verify_beacon",
]
