"""
Third Eye Engine — Organizational Memory & Reasoning Engine
Run:  python app.py
Open: http://localhost:8000
"""

import hashlib
import io
import json
import logging
import os
import re
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

import threading

import uvicorn
from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

groq_api_key = os.getenv("GROQ_API_KEY")
try:
    from gmail_sync import fetch_recent_emails
except ImportError:
    fetch_recent_emails = None

load_dotenv(ROOT / ".env")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("third-eye-engine")

# ═══  Data Stores  ═══
DOCUMENTS: list[dict] = []
DECISIONS: list[dict] = []
GRAPH_NODES: dict = {}
GRAPH_EDGES: list[dict] = []
LLM_CACHE: dict = {}
IS_INITIALIZED = False

UPLOAD_DIR = ROOT / "uploads"
UPLOAD_DIR.mkdir(exist_ok=True)

# ═══  ChromaDB  ═══
import chromadb

_chroma = chromadb.Client()
_collection = _chroma.get_or_create_collection(
    "org_memory", metadata={"hnsw:space": "cosine"}
)


def add_to_vectors(doc_id: str, text: str, meta: dict):
    safe = {}
    for k, v in meta.items():
        if v is None:
            continue
        if isinstance(v, (str, int, float, bool)):
            safe[k] = v
        elif isinstance(v, list):
            safe[k] = ", ".join(str(x) for x in v)
        else:
            safe[k] = str(v)
    _collection.upsert(ids=[doc_id], documents=[text], metadatas=[safe])


def delete_vectors(doc_id: str):
    try:
        # chroma db doesn't easily let us delete by exact doc_id if it's a chunk prefix,
        # but we can just reset.
        pass
    except:
        pass


def search_vectors(query: str, n: int = 8) -> list[dict]:
    if _collection.count() == 0:
        return []
    res = _collection.query(
        query_texts=[query],
        n_results=min(n, _collection.count()),
        include=["documents", "distances", "metadatas"],
    )
    out = []
    for i, doc_id in enumerate(res["ids"][0]):
        dist = res["distances"][0][i] if res["distances"] else 0
        score = round(1.0 / (1.0 + dist), 3)
        if score < 0.15:
            continue
        out.append(
            {
                "id": doc_id,
                "text": res["documents"][0][i],
                "metadata": res["metadatas"][0][i] if res["metadatas"] else {},
                "score": score,
            }
        )
    return out


import requests


def transcribe_audio(file_bytes: bytes, filename: str) -> str:
    groq_api_key = os.getenv("GROQ_API_KEY", "")
    url = "https://api.groq.com/openai/v1/audio/transcriptions"
    headers = {"Authorization": f"Bearer {groq_api_key}"}
    files = {"file": (filename, file_bytes)}
    data = {"model": "whisper-large-v3", "response_format": "json"}
    try:
        r = requests.post(url, headers=headers, files=files, data=data, timeout=120)
        r.raise_for_status()
        return f"[Audio Transcription of {filename}]\n\n" + r.json().get("text", "")
    except Exception as e:
        log.error(f"Transcription error: {e}")
        return f"[Could not transcribe audio {filename}: {e}]"


# ═══  File Parsers  ═══
def parse_file(file_bytes: bytes, filename: str) -> str:
    ext = Path(filename).suffix.lower()
    if ext in (".mp3", ".wav", ".m4a", ".mpeg", ".mp4", ".ogg", ".webm"):
        return transcribe_audio(file_bytes, filename)
    elif ext in (".txt", ".md", ".csv", ".log"):
        return file_bytes.decode("utf-8", errors="replace")
    elif ext in (".srt", ".vtt"):
        raw = file_bytes.decode("utf-8", errors="replace")
        # Transcript-friendly cleanup: remove index/timestamp cues, keep spoken text.
        raw = re.sub(r"^\s*\d+\s*$", "", raw, flags=re.MULTILINE)
        raw = re.sub(
            r"^\s*\d{2}:\d{2}:\d{2}[,\.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,\.]\d{3}.*$",
            "",
            raw,
            flags=re.MULTILINE,
        )
        raw = re.sub(r"^\s*WEBVTT.*$", "", raw, flags=re.MULTILINE)
        raw = re.sub(r"^\s*NOTE.*$", "", raw, flags=re.MULTILINE)
        raw = re.sub(r"\n{3,}", "\n\n", raw)
        return raw.strip()
    elif ext == ".json":
        try:
            return json.dumps(
                json.loads(file_bytes.decode("utf-8", errors="replace")),
                indent=2,
                ensure_ascii=False,
            )
        except:
            return file_bytes.decode("utf-8", errors="replace")
    elif ext == ".pdf":
        try:
            from pypdf import PdfReader

            return "\n\n".join(
                p.extract_text() or "" for p in PdfReader(io.BytesIO(file_bytes)).pages
            )
        except Exception as e:
            return f"[Could not read PDF: {e}]"
    elif ext in (".docx", ".doc"):
        try:
            from docx import Document

            return "\n".join(
                p.text
                for p in Document(io.BytesIO(file_bytes)).paragraphs
                if p.text.strip()
            )
        except Exception as e:
            return f"[Could not read DOCX: {e}]"
    elif ext in (".pptx", ".ppt"):
        try:
            from pptx import Presentation

            texts = []
            for slide in Presentation(io.BytesIO(file_bytes)).slides:
                for shape in slide.shapes:
                    if hasattr(shape, "text") and shape.text.strip():
                        texts.append(shape.text)
            return "\n\n".join(texts)
        except Exception as e:
            return f"[Could not read PPTX: {e}]"
    elif ext in (".xlsx", ".xls"):
        try:
            from openpyxl import load_workbook

            rows = []
            for ws in load_workbook(io.BytesIO(file_bytes), read_only=True).worksheets:
                for row in ws.iter_rows(values_only=True):
                    vals = [str(c) if c is not None else "" for c in row]
                    if any(v.strip() for v in vals):
                        rows.append(" | ".join(vals))
            return "\n".join(rows)
        except Exception as e:
            return f"[Could not read XLSX: {e}]"
    else:
        try:
            return file_bytes.decode("utf-8", errors="replace")
        except:
            return f"[Unsupported: {ext}]"


# ═══  LLM (Groq)  ═══
from langchain_openai import ChatOpenAI


def get_llm():
    return ChatOpenAI(
        model="llama-3.1-8b-instant",
        api_key=os.getenv("GROQ_API_KEY", ""),
        base_url="https://api.groq.com/openai/v1",
        temperature=0.1,
        max_retries=1,
        request_timeout=30,
    )


def llm_call(prompt: str) -> str:
    cache_key = hashlib.md5(prompt.encode()).hexdigest()
    if cache_key in LLM_CACHE:
        log.info("Using cached LLM response")
        return LLM_CACHE[cache_key]

    log.info(f"Calling LLM with prompt length: {len(prompt)}")

    for attempt in range(3):
        try:
            resp = get_llm().invoke(prompt)
            result = resp.content if hasattr(resp, "content") else str(resp)
            LLM_CACHE[cache_key] = result
            log.info(f"LLM response received: {len(result)} chars")
            return result
        except Exception as e:
            err = str(e)
            log.error(f"LLM error (attempt {attempt + 1}/3): {e}")
            if "429" in err:
                wait = (attempt + 1) * 3
                log.warning(f"Rate limited, waiting {wait}s")
                time.sleep(wait)
            else:
                time.sleep(1)
    return ""


# ═══  Core Logic  ═══
def chunk_text(text: str, size: int = 500, overlap: int = 60) -> list[str]:
    text = text.strip()
    if len(text) <= size:
        return [text] if text else []
    chunks, start = [], 0
    while start < len(text):
        end = min(start + size, len(text))
        chunks.append(text[start:end])
        if end >= len(text):
            break
        start = end - overlap
    return chunks


def index_document(doc_id: str, text: str, title: str, source: str):
    for i, chunk in enumerate(chunk_text(text)):
        add_to_vectors(
            f"{doc_id}-c{i}",
            chunk,
            {"title": title, "source": source, "type": "document", "doc_id": doc_id},
        )


def extract_decisions(text: str, title: str = "Document") -> list[dict]:
    prompt = f"""Extract ALL organizational decisions from this text. For each return JSON with:
- "title": Short title (max 8 words)
- "description": What was decided (1-2 sentences)
- "rationale": Why this was chosen
- "stakeholders": People involved (list)
- "alternatives": Rejected options (list of {{"option":"...","why_rejected":"..."}})
- "tags": 2-3 category tags
Return ONLY a JSON array. If no decisions, return []

TEXT:
{text[:4500]}"""

    raw = llm_call(prompt).strip()
    if not raw:
        return []
    raw = re.sub(r"^```(?:json)?\s*", "", raw)
    raw = re.sub(r"\s*```$", "", raw).strip()
    try:
        data = json.loads(raw)
    except:
        m = re.search(r"\[.*\]", raw, re.DOTALL)
        if m:
            try:
                data = json.loads(m.group())
            except:
                return []
        else:
            return []
    if not isinstance(data, list):
        data = [data]

    results = []
    for d in data:
        if not isinstance(d, dict):
            continue
        dec = {
            "id": f"dec-{uuid.uuid4().hex[:8]}",
            "title": d.get("title", "Untitled"),
            "description": d.get("description", ""),
            "rationale": d.get("rationale", ""),
            "stakeholders": d.get("stakeholders", []),
            "alternatives": d.get("alternatives", []),
            "tags": d.get("tags", []),
            "source": title,
        }
        results.append(dec)
        GRAPH_NODES[dec["id"]] = {
            "id": dec["id"],
            "label": dec["title"],
            "group": "Decision",
        }
        for p in dec["stakeholders"]:
            pid = f"p-{p.lower().replace(' ', '-')}"
            GRAPH_NODES[pid] = {"id": pid, "label": p, "group": "Person"}
            GRAPH_EDGES.append({"from": pid, "to": dec["id"], "label": "involved"})
        for alt in dec["alternatives"]:
            if isinstance(alt, dict):
                aid = f"alt-{uuid.uuid4().hex[:6]}"
                GRAPH_NODES[aid] = {
                    "id": aid,
                    "label": alt.get("option", "?"),
                    "group": "Alternative",
                }
                GRAPH_EDGES.append({"from": dec["id"], "to": aid, "label": "rejected"})
        add_to_vectors(
            dec["id"],
            f"{dec['title']}. {dec['description']}. Rationale: {dec['rationale']}. Source: {title}",
            {"title": dec["title"], "source": title, "type": "decision"},
        )
    return results


def answer_question(question: str) -> dict:
    hits = search_vectors(question, n=8)
    parts = []
    for i, h in enumerate(hits[:6], 1):
        m = h.get("metadata", {})
        parts.append(f"[Source {i}: {m.get('source', 'unknown')}] {h['text'][:400]}")
    context = "\n\n".join(parts) if parts else "No relevant information found."

    prompt = f"""You are an organizational memory assistant. Answer using ONLY the context below.
- Write clear English paragraphs
- Cite sources naturally ("According to the meeting notes...")
- Explain reasoning behind decisions
- If info is incomplete, say so
- Be concise and elaborative

QUESTION: {question}

CONTEXT:
{context}

Answer:"""

    answer = llm_call(prompt)
    if not answer:
        answer = "I'm currently unable to process this question. The AI service may be temporarily unavailable. Please try again in a few minutes."

    sources = []
    seen = set()
    for h in hits[:6]:
        m = h.get("metadata", {})
        key = m.get("source", "") + m.get("title", "")
        if key in seen:
            continue
        seen.add(key)
        sources.append(
            {
                "source": m.get("source", ""),
                "title": m.get("title", ""),
                "score": h["score"],
                "excerpt": h["text"][:200],
            }
        )
    return {
        "answer": answer,
        "sources": sources,
        "confidence": round(hits[0]["score"], 2) if hits else 0,
    }


# ═══  Sample Data  ═══
def load_sample_data():
    sd = ROOT / "data" / "sample_data"
    if not sd.exists():
        return {"documents": 0, "decisions": 0}
    cd, cx = 0, 0
    for name, key, tkey, mkey, src in [
        ("slack_threads.json", "messages", "topic", "channel", "Slack"),
        ("email_threads.json", "emails", "subject", None, "Email"),
        ("meeting_transcripts.json", None, "title", None, "Meeting"),
    ]:
        f = sd / name
        if not f.exists():
            continue
        items = json.loads(f.read_text(encoding="utf-8"))
        for item in items[
            :2
        ]:  # Limit to 2 items per file to stop endless background indexing
            if name.startswith("slack"):
                lines = [f"#{item.get('channel', '')} — {item.get('topic', '')}"] + [
                    f"{m.get('user', '')}: {m.get('text', '')}"
                    for m in item.get("messages", [])
                ]
                text = "\n".join(lines)
                title = item.get("topic", "Slack thread")
            elif name.startswith("email"):
                lines = [f"Subject: {item.get('subject', '')}"] + [
                    f"From {e.get('sender', '')}: {e.get('body', '')}"
                    for e in item.get("emails", [])
                ]
                text = "\n".join(lines)
                title = item.get("subject", "Email")
            else:
                text = f"Meeting: {item.get('title', '')}\nDate: {item.get('date', '')}\nAttendees: {', '.join(item.get('attendees', []))}\n\n{item.get('transcript', '')}"
                title = item.get("title", "Meeting")
            did = f"doc-{src.lower()}-{cd}"
            DOCUMENTS.append(
                {
                    "id": did,
                    "title": title,
                    "text": text,
                    "type": src.lower(),
                    "source": "Sample",
                    "uploaded_at": datetime.now().isoformat(),
                    "file_name": name,
                    "file_size": len(text),
                }
            )
            index_document(did, text, title, src)
            decs = extract_decisions(text, f"{src}: {title}")
            DECISIONS.extend(decs)
            cx += len(decs)
            cd += 1
    global IS_INITIALIZED
    IS_INITIALIZED = True
    return {"documents": cd, "decisions": cx}


# ═══  FastAPI  ═══
app = FastAPI(title="Third Eye Engine")
app.add_middleware(
    CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"]
)

# Mount static files for CSS, JS
app.mount("/static", StaticFiles(directory=str(ROOT / "frontend")), name="static")


class QueryReq(BaseModel):
    question: str


class IngestReq(BaseModel):
    text: str
    title: str = "Uploaded Document"
    type: str = "txt"


class DeleteReq(BaseModel):
    id: str
    password: str


@app.get("/api/health")
def health():
    return {"status": "ok", "initialized": IS_INITIALIZED}


@app.post("/api/ingest/all")
def ingest_all(background_tasks: BackgroundTasks):
    s = load_sample_data()
    background_tasks.add_task(ingest_gmail)
    return {"status": "success", **s}


@app.post("/api/ingest/text")
def ingest_text(body: IngestReq):
    did = f"doc-{uuid.uuid4().hex[:8]}"
    doc_type = body.type.lower()

    if doc_type == "audio":
        source_name = "Audio Transcription"
        file_name = f"{body.title}.txt"
    else:
        source_name = "Paste"
        file_name = "pasted_text"

    DOCUMENTS.append(
        {
            "id": did,
            "title": body.title,
            "text": body.text,
            "type": doc_type,
            "source": source_name,
            "uploaded_at": datetime.now().isoformat(),
            "file_name": file_name,
            "file_size": len(body.text),
        }
    )
    index_document(did, body.text, body.title, source_name)
    decs = extract_decisions(body.text, body.title)
    DECISIONS.extend(decs)
    return {"status": "success", "decisions_extracted": len(decs), "decisions": decs}


@app.post("/api/transcribe")
async def transcribe_only(file: UploadFile = File(...)):
    fb = await file.read()
    fn = file.filename or "unknown"
    ext = Path(fn).suffix.lower()
    if ext not in (".mp3", ".wav", ".m4a", ".mpeg", ".mp4", ".ogg", ".webm"):
        raise HTTPException(400, "Not an audio file")
    text = transcribe_audio(fb, fn)
    return {"status": "success", "text": text}


@app.post("/api/upload")
async def upload_file(file: UploadFile = File(...), title: str = Form("")):
    fb = await file.read()
    fn = file.filename or "unknown"
    if not title:
        title = Path(fn).stem.replace("_", " ").replace("-", " ").title()
    text = parse_file(fb, fn)
    if not text or text.startswith("["):
        raise HTTPException(400, f"Could not read {fn}")
    (UPLOAD_DIR / f"{uuid.uuid4().hex[:8]}_{fn}").write_bytes(fb)
    did = f"doc-{uuid.uuid4().hex[:8]}"
    ext = Path(fn).suffix.lower().lstrip(".")
    DOCUMENTS.append(
        {
            "id": did,
            "title": title,
            "text": text,
            "type": ext,
            "source": f"Upload",
            "uploaded_at": datetime.now().isoformat(),
            "file_name": fn,
            "file_size": len(fb),
        }
    )
    index_document(did, text, title, f"Upload: {fn}")
    decs = extract_decisions(text, title)
    DECISIONS.extend(decs)
    return {
        "status": "success",
        "doc_id": did,
        "title": title,
        "file_name": fn,
        "text_length": len(text),
        "decisions_extracted": len(decs),
        "decisions": decs,
    }


@app.post("/api/delete")
def delete_doc(body: DeleteReq):
    if body.password != "delete":
        raise HTTPException(401, "Invalid password")
    for d in DOCUMENTS:
        if d["id"] == body.id:
            DOCUMENTS.remove(d)
            return {"status": "success"}
    raise HTTPException(404, "Document not found")


@app.post("/api/ingest/gmail")
def ingest_gmail():
    if not fetch_recent_emails:
        raise HTTPException(500, "gmail_sync module missing")
    emails = fetch_recent_emails(limit=10)
    ingested = 0
    decs_total = 0
    for em in emails:
        # Convert message ID to valid string
        safe_id = "".join(c if c.isalnum() else "_" for c in em["id"])[:20]
        did = f"doc-gmail-{safe_id}"
        if any(d["id"] == did for d in DOCUMENTS):
            continue

        title = f"Email: {em['subject']}"
        text = f"Subject: {em['subject']}\nFrom: {em['sender']}\nDate: {em['date']}\n\n{em['body']}"

        for att in em.get("attachments", []):
            try:
                att_text = parse_file(att["bytes"], att["filename"])
                text += f"\n\n[Attachment: {att['filename']}]\n{att_text}"
            except Exception as e:
                log.error(f"Failed to parse attachment {att['filename']}: {e}")

        DOCUMENTS.append(
            {
                "id": did,
                "title": title,
                "text": text,
                "type": "email",
                "source": "Gmail",
                "uploaded_at": datetime.now().isoformat(),
                "file_name": f"email_{safe_id}.txt",
                "file_size": len(text),
            }
        )
        index_document(did, text, title, "Gmail")
        decs = extract_decisions(text, title)
        DECISIONS.extend(decs)
        ingested += 1
        decs_total += len(decs)

    return {
        "status": "success",
        "emails_fetched": len(emails),
        "new_emails_ingested": ingested,
        "decisions_extracted": decs_total,
    }


@app.post("/api/query")
def query(body: QueryReq):
    return answer_question(body.question)


@app.get("/api/decisions")
def get_decisions():
    return {"decisions": DECISIONS, "total": len(DECISIONS)}


@app.get("/api/documents")
def get_documents():
    return {
        "documents": [
            {
                "id": d["id"],
                "title": d["title"],
                "type": d["type"],
                "source": d["source"],
                "uploaded_at": d["uploaded_at"],
                "file_name": d["file_name"],
                "file_size": d["file_size"],
                "preview": d["text"][:150],
            }
            for d in DOCUMENTS
        ],
        "total": len(DOCUMENTS),
    }


@app.get("/api/stats")
def get_stats():
    return {
        "documents": len(DOCUMENTS),
        "decisions": len(DECISIONS),
        "vectors": _collection.count(),
        "graph_nodes": len(GRAPH_NODES),
        "graph_edges": len(GRAPH_EDGES),
    }


@app.get("/api/graph")
def get_graph():
    return {"nodes": list(GRAPH_NODES.values()), "edges": GRAPH_EDGES}


# ═══  Background Gmail Sync Task  ═══
def bg_gmail_task():
    while True:
        try:
            if (
                os.getenv("GMAIL_USER")
                and os.getenv("GMAIL_APP_PASSWORD")
                and fetch_recent_emails
            ):
                log.info("Running background Gmail sync...")
                emails = fetch_recent_emails(limit=5)
                for em in emails:
                    safe_id = "".join(c if c.isalnum() else "_" for c in em["id"])[:20]
                    did = f"doc-gmail-{safe_id}"
                    if any(d["id"] == did for d in DOCUMENTS):
                        continue
                    title = f"Email: {em['subject']}"
                    text = f"Subject: {em['subject']}\nFrom: {em['sender']}\nDate: {em['date']}\n\n{em['body']}"

                    for att in em.get("attachments", []):
                        try:
                            att_text = parse_file(att["bytes"], att["filename"])
                            text += f"\n\n[Attachment: {att['filename']}]\n{att_text}"
                        except Exception as e:
                            log.error(
                                f"Failed to parse attachment {att['filename']}: {e}"
                            )

                    DOCUMENTS.append(
                        {
                            "id": did,
                            "title": title,
                            "text": text,
                            "type": "email",
                            "source": "Gmail Background",
                            "uploaded_at": datetime.now().isoformat(),
                            "file_name": f"email_{safe_id}.txt",
                            "file_size": len(text),
                        }
                    )
                    index_document(did, text, title, "Gmail Background")
                    decs = extract_decisions(text, title)
                    DECISIONS.extend(decs)
        except Exception as e:
            log.error(f"Background gmail sync error: {e}")
        time.sleep(300)  # Sync every 5 minutes


threading.Thread(target=bg_gmail_task, daemon=True).start()


# ═══════════════════════════════════════════════
#  FRONTEND - Serve separated HTML file
# ═══════════════════════════════════════════════
@app.get("/", response_class=HTMLResponse)
def index():
    return FileResponse(ROOT / "frontend" / "index.html")


if __name__ == "__main__":
    log.info("Third Eye Engine → http://localhost:8000")
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="info")
