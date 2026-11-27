"""Local API and React host for the admissions assistant."""
import asyncio
import hashlib
import logging
import os
import socket
import sys
import time
import webbrowser
from functools import lru_cache
from pathlib import Path
from secrets import token_urlsafe
from threading import Lock, Thread
from urllib.request import urlopen

import uvicorn
from dotenv import load_dotenv
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.middleware import Middleware
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.exceptions import HTTPException
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from rag import EMBEDDING_MODEL, build_index, generate_answer

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "frontend" / "dist"
load_dotenv(ROOT / ".env")
log = logging.getLogger(__name__)
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES = 12
LANGUAGES = ("Match my question", "English", "Tamil", "Hindi", "Telugu", "Malayalam",
             "Kannada", "Bengali", "Marathi", "Gujarati", "Urdu")
INDEX_TTL = 60 * 60
INDEX_LIMIT = 16
indexes = {}
embedding_lock = Lock()
indexing_lock = asyncio.Lock()


@lru_cache(maxsize=1)
def embedding_model():
    from sentence_transformers import SentenceTransformer

    cache = ROOT / ".cache"
    local = cache / "multilingual-e5-small"
    source = str(local) if (local / ".ready").is_file() else EMBEDDING_MODEL
    return SentenceTransformer(source, device="cpu", cache_folder=str(cache))


def local_documents():
    return sorted(p for p in (ROOT / "documents").glob("*")
                  if p.is_file() and p.suffix.lower() == ".pdf")


def home(request):
    return FileResponse(DIST / "index.html", headers={"Cache-Control": "no-store"})


def config(request):
    return JSONResponse({
        "languages": LANGUAGES,
        "localDocuments": [path.name for path in local_documents()],
        "generationEnabled": bool(os.getenv("INCEPTION_API_KEY", "").strip()),
    })


def error(message, status):
    return JSONResponse({"error": message}, status_code=status)


def index_files(files):
    with embedding_lock:
        return build_index(files, embedding_model())


def search_index(index, question, previous):
    with embedding_lock:
        return index.search(embedding_model(), question, previous)


def prune_indexes():
    now = time.monotonic()
    for key, (created, _) in list(indexes.items()):
        if now - created >= INDEX_TTL:
            indexes.pop(key)


async def index_documents(request):
    if indexing_lock.locked():
        return error("Another set of documents is being indexed. Try again in a moment.", 409)
    async with indexing_lock:
        files, notices = [], []
        try:
            async with request.form(max_files=MAX_FILES, max_fields=0) as form:
                for upload in form.getlist("files"):
                    if not isinstance(upload, UploadFile) or not upload.filename or not upload.filename.lower().endswith(".pdf"):
                        return error("Choose PDF files to index.", 400)
                    data = await upload.read(MAX_FILE_BYTES + 1)
                    if len(data) > MAX_FILE_BYTES:
                        return error("Each PDF must be 25 MB or smaller.", 413)
                    files.append((upload.filename, data))
        except HTTPException as exc:
            return error(str(exc.detail), exc.status_code)
        except (ValueError, OSError):
            return error("The upload could not be read.", 400)

        for path in local_documents():
            try:
                with path.open("rb") as handle:
                    data = handle.read(MAX_FILE_BYTES + 1)
                if len(data) > MAX_FILE_BYTES:
                    notices.append(f"{path.name} exceeds the 25 MB limit.")
                else:
                    files.append((path.name, data))
            except OSError:
                notices.append(f"Could not open {path.name}.")
        unique = {(name, hashlib.sha256(data).digest()): (name, data) for name, data in files}
        if not unique:
            return JSONResponse({"error": "Add at least one readable PDF.", "notices": notices}, status_code=400)
        if len(unique) > MAX_FILES:
            return error(f"Index up to {MAX_FILES} PDFs at a time.", 400)
        try:
            index, read_notices = await run_in_threadpool(index_files, list(unique.values()))
        except Exception:
            log.exception("Indexing failed")
            return error("Indexing failed. Check the embedding model and try again.", 500)
        notices.extend(read_notices)
        if index is None:
            return JSONResponse({"error": "No searchable PDF text was found.", "notices": notices}, status_code=422)
        prune_indexes()
        if len(indexes) >= INDEX_LIMIT:
            indexes.pop(next(iter(indexes)))
        index_id = token_urlsafe(24)
        indexes[index_id] = (time.monotonic(), index)
        return JSONResponse({"indexId": index_id, "passages": len(index.passages), "notices": notices})


async def chat(request):
    try:
        payload = await request.json()
        question = payload["question"].strip()
        index_id = payload["indexId"]
        previous = payload.get("previous", "").strip()
        language = payload.get("language", LANGUAGES[0])
        if not isinstance(index_id, str) or not question or len(question) > 1000 or len(previous) > 1000 or language not in LANGUAGES:
            raise ValueError()
    except (AttributeError, KeyError, TypeError, ValueError):
        return error("Enter a question of up to 1,000 characters and select a reply language.", 400)

    prune_indexes()
    entry = indexes.get(index_id)
    if entry is None:
        return error("Your document index expired. Index your PDFs again.", 404)
    index = entry[1]
    indexes[index_id] = (time.monotonic(), index)
    try:
        passages = await run_in_threadpool(search_index, index, question, previous)
        answer, notice = await run_in_threadpool(
            generate_answer, os.getenv("INCEPTION_API_KEY", "").strip(), question, language, previous, passages
        )
    except Exception:
        log.exception("Question processing failed")
        return error("The question could not be processed. Please try again.", 500)
    return JSONResponse({
        "answer": answer, "notice": notice,
        "sources": [
            {"document": doc.metadata["document"], "page": doc.metadata["page"], "excerpt": doc.page_content}
            for doc in passages
        ],
    })


app = Starlette(routes=[
    Route("/", home),
    Route("/api/config", config),
    Route("/api/index", index_documents, methods=["POST"]),
    Route("/api/chat", chat, methods=["POST"]),
    Mount("/assets", app=StaticFiles(directory=DIST / "assets", check_dir=False)),
], middleware=[Middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])])


def open_when_ready(url):
    for _ in range(50):
        try:
            with urlopen(url + "/api/config", timeout=1):
                break
        except OSError:
            time.sleep(0.2)
    else:
        return
    webbrowser.open(url)


if __name__ == "__main__":
    if not (DIST / "index.html").is_file():
        sys.exit("Build the React frontend first. See README.md.")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        # Prefer the familiar port and let Windows select a free one if it is occupied.
        try:
            listener.bind(("127.0.0.1", 8501))
        except OSError:
            listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        print(f"Admissions Assistant: {url}", flush=True)
        if "--open" in sys.argv:
            Thread(target=open_when_ready, args=(url,), daemon=True).start()
        uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port)).run(sockets=[listener])

