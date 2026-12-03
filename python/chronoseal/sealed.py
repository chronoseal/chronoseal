"""Sealed boxes to a subscription's delivery key (libsodium crypto_box_seal via PyNaCl)."""

from __future__ import annotations

import base64
import re

from nacl.exceptions import CryptoError
from nacl.public import PrivateKey, PublicKey, SealedBox

from .errors import ChronosealError, invalid

_HEX32 = re.compile(r"^(0x)?[0-9a-fA-F]{64}$")


def _secret(secret: str) -> PrivateKey:
    if not _HEX32.match(secret):
        raise invalid("A delivery secret is 32 bytes of hex.")
    return PrivateKey(bytes.fromhex(secret[2:] if secret.startswith("0x") else secret))


def generate_delivery_secret() -> str:
    """A new X25519 delivery secret (32 bytes hex). Keep it private; its public key goes onchain."""
    return "0x" + bytes(PrivateKey.generate()).hex()


def delivery_public_key(secret: str) -> str:
    return "0x" + bytes(_secret(secret).public_key).hex()


def seal_for_subscriber(delivery_key: str, plaintext: str) -> str:
    raw = bytes.fromhex(delivery_key[2:] if delivery_key.startswith("0x") else delivery_key)
    if len(raw) != 32:
        raise invalid("A delivery key is 32 bytes.")
    return base64.b64encode(SealedBox(PublicKey(raw)).encrypt(plaintext.encode())).decode()


def open_sealed(secret: str, ciphertext_b64: str) -> str:
    try:
        return SealedBox(_secret(secret)).decrypt(base64.b64decode(ciphertext_b64)).decode("utf-8")
    except (CryptoError, ValueError, UnicodeDecodeError) as e:
        if isinstance(e, ChronosealError):
            raise
        raise ChronosealError("DECRYPT_FAILED", "This delivery could not be opened with your delivery secret.") from e
