# Apex Cut Studio

The studio runs entirely in the current browser tab. Import a gameplay file or select **Record session** to capture a screen or tab. Browser FFmpeg analyzes the recording and exports narrated landscape or vertical MP4s. The app loads its code, offline voice synthesizer, and renderer from the same site.

## Run on your computer

Install Node.js 22.13 or later and run these commands from the repository root in PowerShell.

```powershell
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run dev
```

Open the localhost URL printed by Vite. Use **Try sample match** to try the synthetic race, select a clip, and click **Export reel**. Keep the tab open until rendering finishes.

The program monitor plays the full recording. Selecting a timeline clip seeks to that moment. **Export reel** assembles the enabled highlights. Progress and the download link appear beside the export controls.

## Review the cut

The editor compares motion, flashes, changes near the HUD and audio peaks against nearby footage. It merges overlapping windows, selects up to 12 highlights and keeps them in recording order. A quiet recording stays editable as one full-length clip with no automatic line. No fixed number of acts is required.

For each peak, a local image model checks up to three nearby frames for a broad scene type. Uncertain predictions fall back to the measured cue. Menus and results are unchecked by default. Review **Scene** and **Include in reel** to correct guesses. The model can confuse games and does not verify specific eliminations, scores, players or wins.

**Neural voice** synthesizes English speech on your device. Choose **Bright**, **Calm** or **Deep** in the Voice menu. Suggestions use short templates based on the scene, signals and persona. Repeated or unsupported lines can be left silent. Edit the words in the inspector, clear a line to mute it, or use **Reset line** to restore suggestions. **Preview voice** plays the take used for export. The game mix dips during speech. If a line exceeds its time budget, shorten it or extend the trim. **Captions only** keeps the original soundtrack with text, and **Game audio only** omits both narration and text.

## Local models

The first dev server start or production build needs internet access to download two checksum-verified model files (about 168 MB total) into `frontend/public`. Subsequent starts reuse them. The browser loads the models as needed from the same host as the app, along with FFmpeg and ONNX Runtime Web. A local installation can run offline once these assets and npm dependencies are installed. No recording, frame, or script is sent for inference.

- Scene recognition uses [quantized CLIP ViT-B/32](https://huggingface.co/Xenova/clip-vit-base-patch32). Text vectors are included in the repo. To change labels, install Python packages `onnxruntime` and `tokenizers` alongside the project requirements and run `python scripts/scene_prompts.py data` with that model's tokenizer and quantized text encoder in `data/tokenizer.json` and `data/clip-text.onnx`.
- Speech uses [Piper LibriTTS-R medium](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/libritts_r/medium), trained on the [LibriTTS-R corpus by Koizumi et al.](https://www.openslr.org/141/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)). eSpeak NG supplies pronunciation symbols. Piper generates the audio.

## Session privacy

Recordings, decoded analysis windows, timeline edits, and generated reels live in the tab's working memory. The renderer reads the source using a read-only file mount and discards its temporary worker filesystem after each operation. **Clear session**, refreshing, or closing the page releases the current session. An explicit **Download MP4** or **Download match JSON** saves a copy you control. Existing imported files and files created using earlier versions are retained on your device.

Long sessions depend on the device's available memory. The app analyzes downsampled frames and audio in 30-second blocks. The browser edition exports 960 × 540 or 540 × 960 at 24 fps. Screen recording requires localhost or HTTPS and browser permission to capture the selected surface. Audio availability depends on the surface and browser.

## Deploy the static frontend

Import this repository in Vercel, set the root directory to `frontend`, and select the Vite preset. Build with `npm run build` and serve `dist`. The site requires only static hosting. Visitors process footage on their own devices. The studio uses zero API keys or backend environment variables.

The Python media pipeline remains available separately for native batch processing and its synthetic test fixtures. The web studio operates independently.

## Verification

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check studio scripts tests
.\.venv\Scripts\python.exe -m mypy studio scripts
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
```

After building the frontend, run the browser integration test with Chrome and the Python dependencies installed in `.venv`. It starts a temporary static server, generates a silent gameplay fixture to verify the narration audio, and uses a simulated screen capture.

```powershell
node frontend/tests/private-session.mjs
```
