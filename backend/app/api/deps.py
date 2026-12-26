import json
from typing import Any

from fastapi import Depends
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.database import get_db
from app.models.entities import AuditLog, User


def log_action(
    db: Session, user_id: int | None, action: str, entity: str, entity_id: int | None = None, detail: dict[str, Any] | None = None
) -> None:
    db.add(
        AuditLog(
            user_id=user_id, action=action, entity=entity, entity_id=entity_id,
            detail_json=json.dumps(detail or {}, default=str),
        )
    )
    db.commit()


def ensure_owner(obj: Any, user_id: int) -> None:
    from fastapi import HTTPException, status

    if obj is None or getattr(obj, "user_id", None) != user_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Resource not found")
