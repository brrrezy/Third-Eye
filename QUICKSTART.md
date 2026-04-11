# Third Eye Engine - Quickstart

This repository currently contains multiple historical implementations.  
For active development and review, use the **root `app.py` stack**.

## Canonical Run Path

1. Install dependencies:
   - `pip install -r requirements.txt`
2. Configure environment:
   - Set `GROQ_API_KEY` in `.env`
3. Start application:
   - `python app.py`
4. Open:
   - `http://localhost:8000`

## Canonical Source of Truth

- Entry point: `app.py`
- Frontend UI: `frontend/`
- Runtime uploads: `uploads/` (ignored by git)

## Legacy/Alternative Stacks (kept for reference)

- `api/` + `pipeline/` + `agents/` + `db/` + `models/`
- `org_memory_engine/`

These are retained to avoid accidental data loss, but they are not the primary path for current app runtime.

## Cleanup Rules Applied

- Python cache files are ignored via `.gitignore`.
- Runtime-generated upload artifacts are ignored via `.gitignore`.
- Hardcoded API-key fallback was removed from `app.py`.
