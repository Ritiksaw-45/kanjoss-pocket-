# Phone-only setup (Android, no PC required after setup)

KANJOOS POCKET AI can run **entirely on an Android phone**: FastAPI backend + built React frontend + local SQLite database all live in Termux on the device at `http://127.0.0.1:8000`. No PC, USB cable, cloud account, or deployment is needed to use it afterwards.

## Why Termux

The backend is Python (FastAPI, SQLAlchemy, scikit-learn) and needs a local database; Android does not run a Python server natively. Termux provides a real Linux userland on the phone so the exact same backend code and SQLite persistence run locally. The built frontend is served by the same FastAPI process via the SPA fallback in `backend/app/main.py` when `frontend_dist/` is present at the project root.

## One-time setup on the phone

1. Install **Termux** (F-Droid build, `com.termux`) on the phone.
2. Put the packaged app archive (`kanjoos-pocket-ai-phone.zip`, built from `backend/` + `frontend/dist/`) in `Download/`.
3. Open Termux and run:

```bash
pkg update -y
pkg install -y python python-pip unzip
cd ~
unzip -oq /sdcard/Download/kanjoos-pocket-ai-phone.zip -d kanjoos-pocket-ai
cd kanjoos-pocket-ai/backend
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

4. On the phone, open **Chrome** at `http://127.0.0.1:8000`, then use **⋮ → Install app** to put “Kanjoos Pocket” on the home screen. That installed app talks only to the local server on the phone.
5. To start it again after closing Termux:

```bash
cd ~/kanjoos-pocket-ai/backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Notes and limitations

- All data stays in `~/kanjoos-pocket-ai/kanjoos.db` on the phone (SQLite); no data is sent to a PC.
- Demo accounts are fictional and labelled `SAMPLE` / `SIMULATED`; demo payments move virtual balances only.
- The PWA needs the local Termux server running; it is not an offline database.
- `SARVAM_API_KEY` is optional; without it, Mayura/Prism/chat use explicitly labelled fallbacks with the real error code preserved.
- If a package mirror is unreachable in Termux, run `termux-change-repo` and pick a working mirror, then retry `pkg update -y`.

## Refreshing the phone bundle after code changes

From the project root on any build machine:

```bash
cd frontend && npm run build && cd ..
# Copy backend/ and frontend/dist/ into a staging folder as
#   backend/app, backend/alembic, backend/alembic.ini, backend/requirements.txt,
#   backend/scripts, frontend_dist/
# Zip with forward-slash paths (Python zipfile) into kanjoos-pocket-ai-phone.zip
```

Then replace `Download/kanjoos-pocket-ai-phone.zip` on the phone and re-run step 3 (it overwrites `~/kanjoos-pocket-ai`).
