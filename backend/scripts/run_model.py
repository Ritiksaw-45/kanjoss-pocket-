"""Command-line runner for the per-user persisted spending model (spending-model-v2).

Examples (run from the `backend/` directory):
    python scripts/run_model.py                       # train + report on the demo account (kanjoos.db)
    python scripts/run_model.py --fresh                # same, on an isolated temporary SQLite DB
    python scripts/run_model.py --predict "Canteen lunch" --predict "Bus pass"
    python scripts/run_model.py --email me@example.com --password 'YourPassword'
    python scripts/run_model.py --delete               # remove the trained artifact
"""

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
ROOT_DIR = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

DEFAULT_PREDICTIONS = [
    "College canteen lunch",
    "Metro bus commute to college",
    "Semester textbook",
]


def main() -> int:
    parser = argparse.ArgumentParser(description="Train and inspect Kanjoos Pocket AI's spending model")
    parser.add_argument("--fresh", action="store_true", help="Use a temporary SQLite DB seeded with fresh demo data (does not touch kanjoos.db)")
    parser.add_argument("--db", type=Path, default=None, help="Explicit SQLite file path")
    parser.add_argument("--email", default=None, help="Log in as this real user instead of the demo account")
    parser.add_argument("--password", default=None, help="Password for --email")
    parser.add_argument("--predict", action="append", default=None, help="Transaction description to classify (repeatable)")
    parser.add_argument("--no-train", action="store_true", help="Only inspect the existing model; do not train")
    parser.add_argument("--delete", action="store_true", help="Delete the trained artifact for this account and exit")
    parser.add_argument("--json", action="store_true", help="Print full JSON responses instead of a summary")
    args = parser.parse_args()

    temp_dir = tempfile.TemporaryDirectory() if args.fresh and args.db is None else None
    if temp_dir is not None:
        db_path = Path(temp_dir.name) / "model_run.db"
    elif args.db is not None:
        db_path = args.db.resolve()
    else:
        db_path = ROOT_DIR / "kanjoos.db"

    os.environ["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"
    os.environ.setdefault("AUTH_SECRET", "local-cli-secret-change-in-production-32chars")
    os.environ.setdefault("RATE_LIMIT_PER_MINUTE", "10000")
    os.environ.setdefault("AI_RATE_LIMIT_PER_MINUTE", "10000")

    from fastapi.testclient import TestClient  # noqa: E402
    from app.main import app  # noqa: E402

    def emit(label: str, payload: dict) -> None:
        if args.json:
            print(f"=== {label} ===")
            print(json.dumps(payload, indent=2, ensure_ascii=False))
        else:
            print(f"{label}: {json.dumps(payload, ensure_ascii=False)}")

    try:
        with TestClient(app) as client:
            if args.email:
                if not args.password:
                    parser.error("--email requires --password")
                login = client.post("/api/auth/login", json={"email": args.email, "password": args.password})
            else:
                login = client.post("/api/auth/demo")
            if login.status_code != 200:
                print(f"Login failed ({login.status_code}): {login.text}", file=sys.stderr)
                return 1
            h = {"Authorization": f"Bearer {login.json()['access_token']}"}

            if args.delete:
                emit("DELETE /api/ml/model", client.delete("/api/ml/model", headers=h).json())
                return 0

            if not args.no_train:
                trained = client.post("/api/ml/train", headers=h, json={})
                if trained.status_code != 200:
                    print(f"Train failed ({trained.status_code}): {trained.text}", file=sys.stderr)
                    return 1
                emit("POST /api/ml/train", trained.json())

            info = client.get("/api/ml/model", headers=h).json()
            emit("GET /api/ml/model", info)
            if info["status"] != "ready":
                print("Model is not ready (need at least 12 recorded expenses).", file=sys.stderr)
                return 0

            emit("GET /api/ml/spending-clusters", client.get("/api/ml/spending-clusters", headers=h).json())
            emit("GET /api/ml/spending-trend", client.get("/api/ml/spending-trend", headers=h).json())

            for phrase in args.predict if args.predict is not None else DEFAULT_PREDICTIONS:
                res = client.post("/api/ai/prism/classify", headers=h, json={"kind": "expense_category", "text": phrase})
                body = res.json()
                emit(f"Prism/category suggestion '{phrase}'", {
                    "predicted": body["predicted"],
                    "confidence": body["confidence"],
                    "source": body["source"],
                    "requires_confirmation": body["requires_confirmation"],
                    "keyword_hint": body.get("keyword_hint"),
                    "probabilities": body.get("probabilities"),
                    "error": body.get("error"),
                })
            return 0
    finally:
        if temp_dir is not None:
            # Release the SQLite file handle before Windows deletes the temp folder.
            from app.database import engine as app_engine  # noqa: E402
            app_engine.dispose()
            try:
                temp_dir.cleanup()
            except PermissionError:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
