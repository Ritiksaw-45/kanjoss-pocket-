import json

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai import assistant, mayura, prism
from app.api.deps import ensure_owner, log_action
from app.core.rate_limit import ai_rate_limit, rate_limit
from app.core.security import get_current_user
from app.database import get_db
from app.models.entities import AIConversation, AIMessage, User
from app.schemas.models import ChatRequest, PrismClassifyRequest, TranslateRequest

router = APIRouter(prefix="/api/ai", tags=["sarvam-ai"])


@router.post("/chat", dependencies=[Depends(ai_rate_limit)])
def chat(payload: ChatRequest, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    uid = current_user.id
    if payload.conversation_id is not None:
        conv = db.get(AIConversation, payload.conversation_id)
        ensure_owner(conv, uid)
    else:
        conv = AIConversation(
            user_id=uid, title=payload.message[:60], language=payload.language
        )
        db.add(conv)
        db.flush()

    # Persist the user's original message immediately so it is never lost on API failure.
    user_msg = AIMessage(
        conversation_id=conv.id, user_id=uid, role="user",
        content=payload.message, language=payload.language, meta_json="{}",
    )
    db.add(user_msg)
    conv.language = payload.language
    db.commit()

    try:
        result = assistant.respond(db, uid, payload.message, payload.language)
    except Exception as exc:  # noqa: BLE001 - never crash the chat; always preserve user input
        err = {"code": "assistant_error", "message": f"Assistant request failed: {type(exc).__name__}. Your message was preserved."}
        result = {
            "user_message": payload.message,
            "assistant_message": "I could not complete that request right now. Your message has been kept — please try again.",
            "language": payload.language, "source_language": payload.language,
            "detected_language": payload.language, "intent": "other",
            "translation": {"applied": False, "error": err},
            "generation_source": "error", "generation_error": err,
            "computed_facts": {},
        }

    assistant_msg = AIMessage(
        conversation_id=conv.id, user_id=uid, role="assistant",
        content=result["assistant_message"], language=payload.language,
        meta_json=json.dumps(result.get("translation", {}), default=str),
    )
    db.add(assistant_msg)
    db.commit()
    audit_detail = {"intent": result.get("intent"), "generation_source": result.get("generation_source")}
    log_action(db, uid, "ai_chat", "ai_conversations", conv.id, audit_detail)
    if result.get("generation_source") in ("prompt_injection_guardrail", "output_guardrail_fallback"):
        log_action(db, uid, "ai_guardrail_triggered", "ai_conversations", conv.id, audit_detail)
    return {"conversation_id": conv.id, "created_at": assistant_msg.created_at, **result}


@router.get("/conversations")
def conversations(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(AIConversation).where(AIConversation.user_id == current_user.id)
        .order_by(AIConversation.updated_at.desc()).limit(50)
    ).all()
    return {"items": [{"id": c.id, "title": c.title, "language": c.language, "created_at": c.created_at} for c in rows]}


@router.get("/conversations/{conversation_id}")
def conversation_detail(conversation_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.get(AIConversation, conversation_id)
    ensure_owner(conv, current_user.id)
    return {
        "id": conv.id, "title": conv.title, "language": conv.language,
        "messages": [
            {"id": m.id, "role": m.role, "content": m.content, "language": m.language, "created_at": m.created_at}
            for m in conv.messages
        ],
    }


@router.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: int, current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    conv = db.get(AIConversation, conversation_id)
    ensure_owner(conv, current_user.id)
    db.delete(conv)
    db.commit()
    return {"ok": True}


@router.post("/translate", dependencies=[Depends(ai_rate_limit)])
def translate_text(payload: TranslateRequest, current_user: User = Depends(get_current_user)):
    """Direct Mayura (or optional Sarvam-Translate) translation endpoint."""
    src, tgt = payload.source_language_code, payload.target_language_code
    if src == "auto" or src == "en-IN" or tgt == "en-IN" or mayura._model_for(src, tgt) == "mayura:v1":
        result = mayura.translate(payload.input, src, tgt, payload.mode)
        result["direction"] = f"{src} → {tgt}"
    else:
        result = mayura.pivot_translate(payload.input, src, tgt)
        result["direction"] = f"{src} → en-IN → {tgt}"
    return result


@router.post("/prism/classify", dependencies=[Depends(ai_rate_limit)])
def prism_classify(
    payload: PrismClassifyRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    result = prism.classify(payload.kind, payload.text, payload.state, db=db, user_id=current_user.id)
    log_action(db, current_user.id, "prism_classify", "ai", None, {"kind": payload.kind, "source": result["source"]})
    return result
