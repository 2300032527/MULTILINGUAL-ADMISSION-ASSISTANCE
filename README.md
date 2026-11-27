# Multilingual Admission Assistance Chatbot

A local React interface and Python API for asking questions about official admission PDFs.

## Windows setup

Use 64-bit Python 3.13 or 3.14, Node.js 22 or newer with npm, and internet access for first-time setup. Open PowerShell in the project folder and run:

```powershell
py -3.14 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

If Python 3.13 is installed, use `py -3.13` instead. An existing `.venv` can be reused. Add your Inception Labs key to `.env` as `INCEPTION_API_KEY`. `INCEPTION_MODEL` defaults to `mercury-2`. Keep the key private.

Double-click `run_platform.bat` to install missing frontend packages, build React, start the local app, and open it in your browser. Keep the terminal open. Close it to stop the app.

## Use the assistant

1. Upload official admissions PDFs or put them in the `documents` directory.
2. Select **Index documents**. Use OCR-processed copies for scanned PDFs. The first indexing run downloads the multilingual embedding model unless it is already cached.
3. Choose a reply language or let the chatbot match your question. Include the institution, course, and admission year when relevant.
4. Expand the PDF excerpts to confirm the page references.

PDF indexing and FAISS search run locally. Inception Labs receives the question, the preceding question for context, and relevant excerpts. When the provider is unavailable, the app shows retrieved excerpts. Each document index is held in memory for up to an hour since its last use. Re-index after restarting the app.
