"""Sarvam Mayura translation layer (model: mayura:v1).

Mayura supports 11 languages (10 Indian + English), `source_language_code: "auto"`
detection, and a 1,000-character input cap. Optional Sarvam-Translate
(`sarvam-translate:v1`) covers all 22 scheduled Indian languages with a 2,000-character
cap and `formal` mode only; it does not support `auto` detection, so auto requests
targeting a wider language pivot through English via Mayura first.
"""

from typing import Any

from app.ai.sarvam_client import SarvamError, post_sarvam
from app.core.config import get_settings

MAYURA_LANGUAGES: dict[str, str] = {
    "en-IN": "English",
    "hi-IN": "Hindi",
    "mr-IN": "Marathi",
    "bn-IN": "Bengali",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
    "gu-IN": "Gujarati",
    "kn-IN": "Kannada",
    "ml-IN": "Malayalam",
    "pa-IN": "Punjabi",
    "od-IN": "Odia",
}
WIDER_LANGUAGES: dict[str, str] = {
    **MAYURA_LANGUAGES,
    "as-IN": "Assamese", "brx-IN": "Bodo", "doi-IN": "Dogri", "kok-IN": "Konkani",
    "ks-IN": "Kashmiri", "mai-IN": "Maithili", "mni-IN": "Manipuri", "ne-IN": "Nepali",
    "sa-IN": "Sanskrit", "sat-IN": "Santali", "sd-IN": "Sindhi", "ur-IN": "Urdu",
}
MAX_CHARS = 1000  # mayura:v1
TRANSLATE_MAX_CHARS = 2000  # sarvam-translate:v1


def _supported_languages() -> dict[str, str]:
    return WIDER_LANGUAGES if get_settings().sarvam_translate_wider_languages else MAYURA_LANGUAGES


def _model_for(source: str, target: str) -> str:
    """Choose the model that legally accepts the requested source/target pair."""
    supported = _supported_languages()
    if source == "auto":
        # Only mayura:v1 supports source auto-detection; wider targets require a pivot.
        if target in MAYURA_LANGUAGES:
            return "mayura:v1"
        if get_settings().sarvam_translate_wider_languages and target in supported:
            return "sarvam-translate:v1"
        return "mayura:v1"
    if source in MAYURA_LANGUAGES and target in MAYURA_LANGUAGES:
        return "mayura:v1"
    if get_settings().sarvam_translate_wider_languages and source in supported and target in supported:
        return "sarvam-translate:v1"
    return "mayura:v1"


def _char_limit(model: str) -> int:
    return TRANSLATE_MAX_CHARS if model == "sarvam-translate:v1" else MAX_CHARS


def _chunk_segments(text: str, limit: int = MAX_CHARS) -> list[tuple[str, str]]:
    """Split on whitespace boundaries, returning (chunk, separator_to_next) pairs.

    Hard-slices single tokens longer than the API cap with an empty separator so
    no characters are lost; keeps the original whitespace at word boundaries.
    """
    if len(text) <= limit:
        return [(text, "")] if text else []
    out: list[tuple[str, str]] = []
    buf = ""
    pos = 0
    while pos < len(text):
        end = pos
        while end < len(text) and not text[end].isspace():
            end += 1
        while end < len(text) and text[end].isspace():
            end += 1
        token = text[pos:end]
        if len(buf) + len(token) <= limit:
            buf += token
            pos = end
            continue
        if buf:
            sep = " " if buf[-1].isspace() or token[0].isspace() else ""
            out.append((buf, sep))
            buf = ""
        if len(token) <= limit:
            buf = token
        else:
            for i in range(0, len(token), limit):
                part = token[i:i + limit]
                if len(part) == limit:
                    out.append((part, ""))
                else:
                    buf = part
        pos = end
    if buf:
        out.append((buf, ""))
    return out


def _chunks(text: str, limit: int = MAX_CHARS) -> list[str]:
    return [chunk for chunk, _ in _chunk_segments(text, limit)]


def _single_translate(
    input_text: str, source: str, target: str, mode: str | None, model: str
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "input": input_text,
        "source_language_code": source,
        "target_language_code": target,
        "model": model,
    }
    if model == "sarvam-translate:v1":
        payload["mode"] = "formal"  # Sarvam-Translate supports formal mode only
    elif mode:
        payload["mode"] = mode
    body = post_sarvam("/translate", payload)
    translated = body.get("translated_text")
    if not isinstance(translated, str) or not translated.strip():
        raise SarvamError("invalid_response", "Mayura returned no translated_text field.", 502, body.get("request_id"))
    return {
        "translated_text": translated,
        "source_language_code": body.get("source_language_code", source),
        "model": model,
        "request_id": body.get("request_id"),
    }


def _translate_chunks(
    text: str, source: str, target: str, mode: str | None, model: str
) -> dict[str, Any]:
    parts: list[str] = []
    seps: list[str] = []
    detected = source
    for chunk, sep in _chunk_segments(text, _char_limit(model)):
        res = _single_translate(chunk, source, target, mode, model)
        parts.append(res["translated_text"])
        seps.append(sep)
        if res.get("source_language_code"):
            detected = res["source_language_code"]
    joined = ""
    for idx, part in enumerate(parts):
        if idx > 0 and seps[idx - 1] and not joined.endswith(" ") and not part.startswith(" "):
            joined += " "
        joined += part
    return {
        "translated_text": joined,
        "source_language_code": detected,
        "target_language_code": target,
        "model": model,
        "error": None,
    }


def translate(
    text: str,
    source_language_code: str = "auto",
    target_language_code: str = "en-IN",
    mode: str | None = None,
) -> dict[str, Any]:
    """Translate text. Returns a result dict and never raises SarvamError outward."""
    supported = _supported_languages()
    model = _model_for(source_language_code, target_language_code)
    try:
        if target_language_code not in supported:
            raise SarvamError(
                "unsupported_language",
                f"Target language '{target_language_code}' is not enabled. Supported: {', '.join(supported)}.",
                422,
            )
        if source_language_code != "auto" and source_language_code not in supported:
            raise SarvamError(
                "unsupported_language",
                f"Source language '{source_language_code}' is not enabled. Supported: {', '.join(supported)}.",
                422,
            )
        if not text.strip():
            return {
                "translated_text": "",
                "source_language_code": source_language_code,
                "target_language_code": target_language_code,
                "model": model,
                "error": None,
            }
        # auto detection + sarvam-translate:v1 (wider language) -> detect via Mayura, then translate.
        if source_language_code == "auto" and model == "sarvam-translate:v1":
            detect = _translate_chunks(text, "auto", "en-IN", "modern-colloquial", "mayura:v1")
            step = _translate_chunks(detect["translated_text"], "en-IN", target_language_code, mode, model)
            return {
                **step,
                "source_language_code": detect["source_language_code"],
            }
        return _translate_chunks(text, source_language_code, target_language_code, mode, model)
    except SarvamError as exc:
        return {
            "translated_text": None,
            "source_language_code": source_language_code,
            "target_language_code": target_language_code,
            "model": model,
            "error": exc.to_dict(),
        }


def english_to_language(text: str, target: str, mode: str = "modern-colloquial") -> dict[str, Any]:
    if target == "en-IN" or not text.strip():
        return {"translated_text": text, "model": None, "error": None, "applied": False}
    res = translate(text, "en-IN", target, mode)
    res["applied"] = res["translated_text"] is not None
    return res


def language_to_english(text: str, source: str = "auto") -> dict[str, Any]:
    if source == "en-IN" or not text.strip():
        return {"translated_text": text, "detected_language": source, "model": None, "error": None, "applied": False}
    res = translate(text, source, "en-IN", "modern-colloquial")
    res["applied"] = res["translated_text"] is not None
    res["detected_language"] = res.get("source_language_code", source)
    return res


def pivot_translate(text: str, source: str, target: str) -> dict[str, Any]:
    """For Indian-language → Indian-language, pivot through English (Mayura is EN↔Indian)."""
    if source == target or source in ("auto", "en-IN") or target == "en-IN":
        return translate(text, source, target)
    step1 = language_to_english(text, source)
    if step1["translated_text"] is None:
        return {**step1, "target_language_code": target}
    step2 = english_to_language(step1["translated_text"], target)
    return {
        "translated_text": step2["translated_text"],
        "source_language_code": step1.get("detected_language", source),
        "target_language_code": target,
        "model": step1.get("model") or step2.get("model"),
        "error": step1.get("error") or step2.get("error"),
        "applied": step2["translated_text"] is not None,
    }
