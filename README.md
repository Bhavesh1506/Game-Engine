# Apex Cut Studio

The studio runs entirely in the current browser tab. Import a gameplay file or select **Record session** to capture a screen or tab. Browser FFmpeg analyzes the recording and exports narrated landscape or vertical MP4s. The app loads its code, offline voice synthesizer, and renderer from the same site.

## Run on your computer

Install Node.js 22 and run these commands from the repository root in PowerShell.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open the localhost URL printed by Vite. Use **Try sample match** to try the synthetic race, select a clip, and click **Export reel**. Keep the tab open until rendering finishes.

The program monitor can play the full recording. Selecting a timeline clip seeks to that moment. **Export reel** assembles the enabled highlights and mixes synthesized commentary into the MP4. Progress and the download link appear beside the export controls.

## Session privacy

Recordings, decoded analysis windows, timeline edits, and generated reels live in the tab's working memory. The renderer reads the source using a read-only file mount and discards its temporary worker filesystem after each operation. **Clear session**, refreshing, or closing the page releases the current session. An explicit **Download MP4** or **Download match JSON** saves a copy you control. Existing imported files and files created using earlier versions are retained on your device.

Long sessions depend on the device's available memory. The app analyzes downsampled frames and audio in 30-second blocks. The browser edition exports 960?540 or 540?960 at 24 fps. Screen recording requires localhost or HTTPS and browser permission to capture the selected surface. Audio availability depends on the surface and browser.

## Deploy the static frontend

Import this repository in Vercel, set the root directory to `frontend`, and select the Vite preset. Build with `npm run build` and serve `dist`. The site requires only static hosting. Visitors process footage on their own devices. The studio uses zero API keys or backend environment variables.

The Python media pipeline remains available separately for native batch processing and its synthetic test fixtures. The web studio operates independently.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check studio scripts tests
.\.venv\Scripts\python.exe -m mypy studio scripts
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
```

After building the frontend, run the browser integration test with Chrome and the Python dependencies installed in `.venv`. It starts a temporary static server, generates a silent gameplay fixture to verify the narration audio, and uses a simulated screen capture.

```powershell
node frontend/tests/private-session.mjs
```
