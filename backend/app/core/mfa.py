"""Optional TOTP MFA (RFC 6238) and recovery-code helpers.

No external MFA service or new runtime service is required: secrets are encrypted at
rest with an AES-GCM key derived from the server-side AUTH_SECRET, and codes use
constant-time comparison. Recovery codes are bcrypt-hashed and single-use.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings
from app.core.security import hash_password, verify_password

TOTP_PERIOD_SECONDS = 30
TOTP_DIGITS = 6
TOTP_WINDOW = 1
RECOVERY_CODE_COUNT = 8
_RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _encryption_key() -> bytes:
    return hashlib.sha256(get_settings().auth_secret.strip().encode("utf-8")).digest()


def encrypt_secret(secret: str) -> str:
    nonce = secrets.token_bytes(12)
    ciphertext = AESGCM(_encryption_key()).encrypt(nonce, secret.encode("utf-8"), None)
    return base64.b64encode(nonce + ciphertext).decode("ascii")


def decrypt_secret(ciphertext: str) -> str:
    raw = base64.b64decode(ciphertext.encode("ascii"))
    return AESGCM(_encryption_key()).decrypt(raw[:12], raw[12:], None).decode("utf-8")


def generate_totp_secret() -> str:
    """Base32-encoded 160-bit secret (no padding, compatible with authenticator apps)."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def totp_code(secret: str, timestamp: float | None = None, step: int | None = None) -> str:
    key = base64.b32decode(secret.upper() + "=" * ((8 - len(secret) % 8) % 8))
    counter = (int(time.time() if timestamp is None else timestamp) // TOTP_PERIOD_SECONDS) if step is None else step
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return f"{value % (10 ** TOTP_DIGITS):0{TOTP_DIGITS}d}"


def verify_totp(secret: str, code: str | None, *, timestamp: float | None = None) -> bool:
    if not code or not code.strip().isdigit() or len(code.strip()) != TOTP_DIGITS:
        return False
    now = time.time() if timestamp is None else timestamp
    step = int(now // TOTP_PERIOD_SECONDS)
    candidate = code.strip()
    for delta in range(-TOTP_WINDOW, TOTP_WINDOW + 1):
        if hmac.compare_digest(totp_code(secret, step=step + delta), candidate):
            return True
    return False


def otpauth_uri(secret: str, email: str) -> str:
    import urllib.parse

    label = urllib.parse.quote(f"Kanjoos Pocket AI:{email}")
    return f"otpauth://totp/{label}?secret={secret}&issuer=Kanjoos%20Pocket%20AI&algorithm=SHA1&digits=6&period=30"


def generate_recovery_codes() -> tuple[list[str], list[str]]:
    """Return (plaintext codes shown once, bcrypt hashes for storage)."""
    codes = []
    for _ in range(RECOVERY_CODE_COUNT):
        raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
        codes.append(f"{raw[:5]}-{raw[5:]}")
    return codes, [hash_password(c.upper()) for c in codes]


def verify_recovery_code(code: str, hashes: list[str]) -> int | None:
    normalized = code.strip().upper()
    for index, code_hash in enumerate(hashes):
        if verify_password(normalized, code_hash):
            return index
    return None
