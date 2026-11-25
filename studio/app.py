import json
import os
import re
import shutil
import threading
import uuid
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from scripts.generate_sample_gameplay import generate

from .analysis import Clip, sequence, signals
from .caster import Persona
from .media import metadata, proxies
from .render import render

ROOT = Path(os.getenv("STUDIO_DATA", "data")).resolve()
ROOT.mkdir(parents=True, exist_ok=True)
app = FastAPI(title="Apex Cut Studio")
origins = [origin.strip() for origin in os.getenv("STUDIO_ORIGINS", "").split(",") if origin.strip()]
if origins:
    app.add_middleware(
        CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST", "PUT"],
        allow_headers=["Content-Type", "Range"], expose_headers=["Accept-Ranges", "Content-Range"],
    )
locks = [threading.RLock() for _ in range(64)]


def lock(key: str):
    return locks[hash(key) % len(locks)]


def save(path: Path, payload: object):
    temp = path.with_suffix(".pending")
    temp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    temp.replace(path)


def project(key: str) -> Path:
    if not re.fullmatch(r"(?:[0-9a-f]{32}|demo)", key) or not (ROOT/key/"project_manifest.json").exists():
        raise HTTPException(404, "Match not found")
    return ROOT/key


def read(directory: Path) -> dict:
    return json.loads((directory/"project_manifest.json").read_text(encoding="utf-8"))


def ingest(directory: Path, source: Path, name: str) -> dict:
    if (directory/"project_manifest.json").exists():
        return read(directory)
    duration, audio = metadata(source)
    if duration < .25:
        raise ValueError("Recording must be at least a quarter second")
    if not (directory/"signals.json").exists():
        proxies(source, directory, duration, audio)
        save(directory/"signals.json", signals(directory))
    rows = json.loads((directory/"signals.json").read_text())
    manifest = dict(id=directory.name, name=name, source=source.name, duration=duration,
                    audio=audio, persona="Hype Esports Caster", aspect="16:9", revision=0,
                    clips=[c.model_dump() for c in sequence(rows, duration)], signals=rows)
    save(directory/"project_manifest.json", manifest)
    return manifest


@app.post("/api/demo")
def demo():
    with lock("demo"):
        directory = ROOT/"demo"
        directory.mkdir(exist_ok=True)
        source = directory/"source.mp4"
        if not source.exists():
            generate(source)
        return ingest(directory, source, "Neon Circuit Invitational")


@app.post("/api/projects")
def upload(file: UploadFile):
    name = file.filename or "recording.webm"
    ext = Path(name).suffix.lower()
    if ext not in {".mp4", ".mkv", ".webm"}:
        raise HTTPException(415, "Choose an MP4, MKV or WebM recording")
    directory = ROOT/uuid.uuid4().hex
    directory.mkdir()
    source = directory/f"source{ext}"
    try:
        with source.open("wb") as out:
            shutil.copyfileobj(file.file, out, 1024*1024)
        return ingest(directory, source, Path(name).name)
    except Exception as exc:
        shutil.rmtree(directory)
        raise HTTPException(422, f"Could not ingest recording. {exc}") from exc


@app.get("/api/projects/{key}")
def get_project(key: str):
    return read(project(key))


class Edit(BaseModel):
    clips: list[Clip]
    persona: Persona
    aspect: Literal["16:9", "9:16"]
    revision: int


@app.put("/api/projects/{key}")
def edit(key: str, body: Edit):
    with lock(key):
        directory = project(key)
        current = read(directory)
        if current["revision"] != body.revision:
            raise HTTPException(409, "Match changed in another window. Reload the studio.")
        originals = {c["id"]: c for c in current["clips"]}
        if sorted(c.id for c in body.clips) != sorted(originals):
            raise HTTPException(422, "Edit must contain each original clip once")
        for clip in body.clips:
            if clip.end > current["duration"] or clip.end-clip.start < .24:
                raise HTTPException(422, "Clip must be within the recording and at least 0.24 seconds")
            original = originals[clip.id]
            clip.peak, clip.act, clip.score = original["peak"], original["act"], original["score"]
        current.update(body.model_dump(), revision=current["revision"]+1)
        save(directory/"project_manifest.json", current)
        return current


@app.post("/api/projects/{key}/export")
def export(key: str, clip: str | None = None, revision: int | None = None):
    with lock(key):
        directory = project(key)
        match = read(directory)
        if revision is not None and revision != match["revision"]:
            raise HTTPException(409, "The edit changed. Reload and export again.")
        selected = [Clip(**c) for c in match["clips"] if (c["id"] == clip if clip else c["enabled"])]
        if not selected:
            raise HTTPException(422, "Select at least one clip")
        path = render(directory, directory/match["source"], selected, match["persona"], match["aspect"] == "9:16", match["audio"])
        return {"url": f"/api/projects/{key}/media/{path.name}"}


@app.get("/api/projects/{key}/media/{name}")
def media(key: str, name: str, download: bool = False):
    directory = project(key)
    if not re.fullmatch(r"preview\.mp4|project_manifest\.json|reel-[a-f0-9]{20}\.mp4", name) or not (directory/name).is_file():
        raise HTTPException(404, "Media not found")
    return FileResponse(directory/name, filename=name if download else None)


dist = Path(__file__).resolve().parents[1]/"frontend"/"dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="studio")
