# Repository Structure

## Active Files

- `app.py` - primary backend entry point (FastAPI server, all-in-one)
- `main.py` - legacy launcher (imports from `app.py`)
- `frontend/` - UI assets (`index.html`, `css/`, `js/`)
- `data/` - sample input data
- `uploads/` - runtime upload storage (gitignored)

## Dependencies

- `requirements.txt` - Python dependencies
- `.env` - Environment variables (GROQ_API_KEY)

## Notes

- No modular architecture - everything is in `app.py`
- ChromaDB for vector storage (in-memory client)
- Groq LLM via LangChain
