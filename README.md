# Apex Cut Studio

A local-first esports replay editor that detects gameplay highlights, builds a story timeline, and renders narrated landscape and vertical MP4s.

## Run locally

With Python 3.13 and Node.js 22, run these commands from the repository root in PowerShell.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
.\.venv\Scripts\python.exe -m uvicorn studio.app:app --host 127.0.0.1 --port 8000
```

Open [the studio](http://127.0.0.1:8000/). The first visit generates and analyzes the sample race. Use **Import footage** for MP4, MKV, or WebM, or **Record session** in a compatible browser.

## Host the studio

1. Run the included Dockerfile on a container host and mount persistent storage at `/data`. Give the API an HTTPS origin. The backend uses one server process and a writable workspace for its manifests, media, and cached renders.
2. Import the GitHub repository on Vercel. Set the project root to `frontend` and set `VITE_API_ORIGIN` to the API's HTTPS origin before building.
3. Set `STUDIO_ORIGINS` on the backend to the Vercel frontend's exact origin. Use a comma-separated list if you have multiple approved frontend origins.

The media service is designed for a trusted workspace. Configure access control at the hosting layer before exposing it to untrusted users. Vercel serves the static frontend, and the browser sends uploads and receives media directly from the API.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check studio scripts tests
.\.venv\Scripts\python.exe -m mypy studio scripts
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```
