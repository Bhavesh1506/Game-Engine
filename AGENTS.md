# AGENTS.md — AI Personal Esports Editor & Highlight Studio

## Project Overview

A gameplay highlight and cinematic storytelling platform that ingests recorded gameplay video (or live screen/browser-capture sessions), detects peak moments via multimodal signals (audio hype/spikes, visual action density, HUD/score/kill-feed cues, and optional game telemetry), weaves selected clips into a coherent **match story arc** (Setup → Turning Point → Climax → Finale), generates hype esports caster commentary + captions, and renders shareable 16:9 and 9:16 (Shorts/Reels) highlight reels via FFmpeg.

## Architecture & Pipeline Invariants

1. **Modular, Reproducible Stage Pipeline:**
   - Separate ingestion, signal extraction, event scoring/deduplication, story-arc sequencing, commentary/TTS scripting, and FFmpeg rendering into clean, idempotent stages with persisted intermediate JSON manifests (`project_manifest.json`).
   - Any tweak to commentary style, pacing, or aspect ratio must re-render from cached analysis without re-running expensive video/audio scans.
2. **Video & Memory Safety:**
   - Never load entire raw 1080p/4K gameplay files into RAM as uncompressed numpy arrays; process video frames via streaming iterators/downsampled analysis proxies (e.g., 480p @ 2–4 fps for visual motion/OCR) and extract audio via `ffmpeg` to mono 16kHz WAV for fast spectral/RMS analysis.
   - Always clean up temporary slice/concat files and revoke browser `ObjectURL`s on teardown.
3. **Narrative & Anti-Spam Highlight Rules:**
   - Enforce minimum clip padding (pre-roll context + post-roll reaction), merge overlapping high-score windows, and cap highlight density so reels feel like curated storytelling rather than choppy 1-second jump cuts.
   - Align generated commentary duration strictly to each clip's actual runtime (word-count budget per clip duration) so TTS voiceovers never overrun or collide across transitions.
4. **Offline-First & Deterministic Testing:**
   - Support pluggable LLM/TTS providers alongside a deterministic built-in local/mock caster & procedural synth-voice/subtitle fallback so the entire pipeline runs end-to-end offline with zero external API keys required.

## Verification Standards

- Every stage (signal scoring, clip merging, story-arc ordering, TTS timing budget, FFmpeg filtergraph generation) must have automated unit/integration tests using synthetic video/audio fixtures generated via FFmpeg.
- Run typechecks, linters, tests, and build checks before finishing any implementation pass.
