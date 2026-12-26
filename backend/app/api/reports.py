from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.core.security import get_current_user
from app.database import get_db
from app.models.entities import User
from app.services.reports import export_transactions, monthly_report

router = APIRouter(prefix="/api/reports", tags=["reports"])


@router.get("/monthly")
def report_monthly(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return monthly_report(db, current_user.id, month)


@router.get("/export")
def export_report(
    format: str = Query(default="csv", pattern="^(csv|json)$"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    content, media_type, filename = export_transactions(db, current_user, format)
    return Response(
        content=content, media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
