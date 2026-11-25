"""Streaming FFmpeg operations and bounded metadata inspection."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import imageio_ffmpeg

FFMPEG = os.environ.get("FFMPEG") or shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe()


def ff(*args: object, cwd: Path | None = None) -> None:
    proc = subprocess.run([FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                           *map(str, args)], capture_output=True, cwd=cwd)
    if proc.returncode:
        raise ValueError(proc.stderr.decode(errors="replace")[-1500:])


def metadata(source: Path) -> tuple[float, bool]:
    probe = shutil.which("ffprobe")
    if probe:
        proc = subprocess.run([probe, "-v", "error", "-show_format", "-show_streams",
                               "-of", "json", str(source)], capture_output=True)
        info = json.loads(proc.stdout or b"{}")
        streams = info.get("streams", [])
        if not any(s["codec_type"] == "video" for s in streams):
            raise ValueError("No video stream found")
        duration = info.get("format", {}).get("duration")
        if duration:
            return float(duration), any(s["codec_type"] == "audio" for s in streams)
    proc = subprocess.run([FFMPEG, "-hide_banner", "-i", str(source)], capture_output=True)
    description = proc.stderr.decode(errors="replace")
    match = re.search(r"Duration: (\d+):(\d+):([\d.]+)", description)
    if "Video:" not in description:
        raise ValueError("No video stream found")
    if match:
        h, m, s = map(float, match.groups())
        return h * 3600 + m * 60 + s, "Audio:" in description
    # MediaRecorder WebM can omit container duration. Remux timestamps without decoding.
    scan = subprocess.run([FFMPEG, "-v", "error", "-progress", "pipe:1", "-i", str(source),
                           "-map", "0:v:0", "-c", "copy", "-f", "null", "-"], capture_output=True)
    times = re.findall(rb"out_time_us=(\d+)", scan.stdout)
    if not times or int(times[-1]) <= 0:
        raise ValueError("Could not read recording duration")
    return int(times[-1]) / 1e6, "Audio:" in description


def proxies(source: Path, directory: Path, duration: float, audio: bool) -> None:
    ff("-i", source, "-map", "0:v:0", "-vf", "fps=4,scale=320:-2", "-an",
       "-c:v", "libx264", "-pix_fmt", "yuv420p", directory / "analysis.mp4")
    inputs = ["-i", str(source)] if audio else ["-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono"]
    ff(*inputs, "-t", duration, "-vn", "-ac", 1, "-ar", 16000, "-c:a", "pcm_s16le", directory / "audio.wav")
    ff("-i", source, "-map", "0:v:0", "-map", "0:a:0?", "-vf", "scale='min(854,iw)':-2",
       "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac",
       "-movflags", "+faststart", directory / "preview.mp4")
