"""Sarvam Mayura translation layer (model: mayura:v1).

Mayura supports 11 languages (10 Indian + English) and a 1,000-character input cap.
Optional Sarvam-Translate (sarvam-translate:v1) covers all 22 scheduled Indian languages.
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
MAX_CHARS = 1000


def _model_for(source: str, target: str) -> str:
    if source in MAYURA_LANGUAGES and target in MAYURA_LANGUAGES:
        return "mayura:v1"
    if get_settings().sarvam_translate_wider_languages:
        return "sarvam-translate:v1"
    return "mayura:v1"


def _chunks(text: str, limit: int = MAX_CHARS) -> list[str]:
    if len(text) <= limit:
        return [text]
    out, buf = [], ""
    for word in text.split(" "):
        candidate = f"{buf} {word}".strip()
        if len(candidate) > limit and buf:
            out.append(buf)
            buf = word
        else:
            buf = candidate
    if buf:
        out.append(buf)
    return out


def _single_translate(
    input_text: str, source: str, target: str, mode: str | None, model: str
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "input": input_text,
        "source_language_code": source,
        "target_language_code": target,
        "model": model,
    }
    if mode:
        if model == "sarvam-translate:v1":
            mode = "formal"  # Sarvam-Translate supports formal mode only
        payload["mode"] = mode
    body = post_sarvam("/translate", payload)
    translated = body.get("translated_text")
    if not isinstance(translated, str):
        raise SarvamError("invalid_response", "Mayura returned no translated_text field.", 502, body.get("request_id"))
    return {
        "translated_text": translated,
        "source_language_code": body.get("source_language_code", source),
        "model": model,
        "request_id": body.get("request_id"),
    }


def translate(
    text: str,
    source_language_code: str = "auto",
    target_language_code: str = "en-IN",
    mode: str | None = None,
) -> dict[str, Any]:
    """Translate text. Returns a result dict and never raises SarvamError outward."""
    model = _model_for("en-IN" if source_language_code == "auto" else source_language_code, target_language_code)
    try:
        parts = []
        detected = source_language_code
        for chunk in _chunks(text):
            res = _single_translate(chunk, source_language_code, target_language_code, mode, model)
            parts.append(res["translated_text"])
            if res.get("source_language_code"):
                detected = res["source_language_code"]
        return {
            "translated_text": " ".join(parts),
            "source_language_code": detected,
            "target_language_code": target_language_code,
            "model": model,
            "error": None,
        }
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
