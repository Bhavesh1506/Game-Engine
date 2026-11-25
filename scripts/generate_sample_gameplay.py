"""Generate an original, deterministic arcade race with four synchronized action peaks."""

import argparse
import math
import os
import shutil
import subprocess
import tempfile
import wave
from pathlib import Path

import cv2
import numpy as np

WIDTH, HEIGHT, FPS = 768, 432, 24
HORIZON = 211
CYAN, PINK, WHITE = (246, 231, 57), (183, 54, 255), (244, 247, 246)
AA = cv2.LINE_AA


def ffmpeg_binary() -> str:
    executable = os.environ.get("FFMPEG_BINARY") or shutil.which("ffmpeg")
    if executable:
        return executable
    import imageio_ffmpeg

    return imageio_ffmpeg.get_ffmpeg_exe()


def skyline() -> np.ndarray:
    rng = np.random.default_rng(82)
    ys, xs = np.mgrid[:HEIGHT, :WIDTH]
    glow = np.exp(-((xs - 424) / 224) ** 2 - ((ys - 180) / 100) ** 2)
    sky = np.stack([43 + 70 * glow, 15 + 36 * glow, 25 + 129 * glow], axis=-1).astype(np.uint8)
    for _ in range(160):
        star_x, star_y = rng.integers(0, WIDTH), rng.integers(0, HORIZON)
        sky[star_y, star_x] = (126, 94, 140)
    for y in range(100, 193):
        delta = math.sqrt(max(0, 47**2 - (y - 146) ** 2))
        if y < 150 or (y % 7) < 4:
            cv2.line(sky, (int(424 - delta), y), (int(424 + delta), y),
                     (90 + (y - 100), 188 - (y - 100), 249), 1)
    for depth in range(2):
        x = -6
        while x < WIDTH:
            w = int(rng.integers(7, 27)) + depth * 6
            h = int(rng.integers(12, 45) + 65 * abs(x - 420) / 420)
            if depth:
                h = int(h * 0.76)
            y = HORIZON - h
            color = (72, 44, 76) if not depth else (42, 27, 44)
            cv2.rectangle(sky, (x, y), (x + w, HORIZON), color, -1)
            cv2.line(sky, (x + w, y), (x + w, HORIZON), (100, 65, 104))
            for dy in range(y + 4, HORIZON, 7):
                for dx in range(x + 3, x + w - 1, 6):
                    if rng.random() < 0.43:
                        cv2.line(sky, (dx, dy), (dx + 1, dy), (122, 100, 168))
            x += w + int(rng.integers(0, 5))
    return sky


def label(frame, value, x, y, size=0.42, color=WHITE, thickness=1):
    cv2.putText(frame, value, (x, y), cv2.FONT_HERSHEY_DUPLEX, size, color, thickness, AA)


def car(frame, x, y, scale, body):
    def pts(coords):
        return np.array([(round(x + a * scale), round(y + b * scale)) for a, b in coords], np.int32)

    def shape(coords, color):
        cv2.fillPoly(frame, [pts(coords)], color, AA)

    def line(coords, color, width=1):
        cv2.polylines(frame, [pts(coords)], False, color, max(1, round(width * scale)), AA)

    cv2.ellipse(frame, (int(x), int(y + 9 * scale)), (int(66 * scale), max(1, int(9 * scale))),
                0, 0, 360, (30, 16, 30), -1, AA)
    shape([(-57, -8), (57, -8), (52, 13), (39, 13), (38, 6), (-40, 6), (-41, 13), (-53, 13)], (19, 12, 22))
    shape([(-64, -9), (-53, -22), (-36, -25), (-19, -42), (22, -42),
           (39, -25), (57, -22), (64, -8), (57, 3), (-56, 3)], body)
    shape([(-31, -25), (-17, -39), (20, -39), (32, -25)], (55, 32, 54))
    line([(-31, -25), (-17, -39), (20, -39), (32, -25)], (226, 185, 244))
    shape([(-62, -13), (62, -13), (56, 0), (-55, 0)], (60, 29, 72))
    line([(-57, -11), (-23, -10), (-16, -6)], (121, 121, 255), 3)
    line([(57, -11), (23, -10), (16, -6)], (121, 121, 255), 3)
    line([(-47, 3), (-21, 6), (20, 6), (48, 3)], CYAN, 2)
    line([(-64, -22), (-54, -20), (54, -20), (64, -22)], (181, 137, 206), 3)


def race_frame(sky, t, events):
    frame = sky.copy()
    phase = math.sin(t * 0.44)
    vanishing = int(390 + 30 * phase)
    y0 = HORIZON
    cv2.rectangle(frame, (0, y0), (WIDTH, HEIGHT), (49, 29, 49), -1)

    def point(lane, z):
        return int(vanishing + lane * (15 + 495 * z) - 25 * phase * z), int(y0 + 225 * z)

    for i in range(22):
        z = ((i + t * 4) % 22 / 22) ** 2
        cv2.line(frame, (0, point(0, z)[1]), (WIDTH, point(0, z)[1]), (92, 54, 91), 1, AA)
    road = np.array([point(-0.91, 0), point(0.91, 0), point(0.91, 1), point(-0.91, 1)], np.int32)
    cv2.fillPoly(frame, [road], (42, 36, 46))
    for side in [-1, 1]:
        cv2.line(frame, point(side * 0.91, 0), point(side * 0.91, 1), PINK, 3, AA)
        cv2.line(frame, point(side * 0.94, 0), point(side * 0.94, 1), CYAN, 1, AA)
        for i in range(14):
            z = ((i + t * 3.7) % 14 / 14) ** 2
            cv2.line(frame, point(side * 0.34, z), point(side * 0.34, z * 1.08), (151, 137, 145), 2, AA)
            x, y = point(side * 1.1, z)
            top = y - int(63 * z + 1)
            cv2.line(frame, (x, y), (x, top), (111, 75, 115), max(1, int(5 * z)), AA)
            cv2.line(frame, (x, top), (x - int(side * z * 15), top), CYAN, max(1, int(3 * z)), AA)
    car(frame, vanishing + 63 * math.sin(t * 0.31 + 1), 256 + 9 * math.sin(t), 0.32, (77, 170, 241))
    car(frame, 382 + 76 * math.sin(t * 0.55), 350, 1.18, (190, 73, 167))
    delta = t - events[np.argmin(abs(t - events))]
    if 0 <= delta < 1.3:
        for i in range(21):
            angle = i * 2.399
            a = 50 + (delta * 460 + i * 33) % 475
            dx, dy = math.cos(angle), math.sin(angle) * 0.54
            cv2.line(frame, (int(vanishing + a * dx), int(y0 + a * dy)),
                     (int(vanishing + (a + 22) * dx), int(y0 + (a + 22) * dy)), CYAN, 1, AA)
        if delta < 0.32:
            frame = cv2.convertScaleAbs(frame, alpha=1.0, beta=int(93 * (1 - delta / 0.32)))
        label(frame, "BOOST  +500", 300, 110, 0.8, WHITE, 2)
    score = int(np.count_nonzero(t >= events)) * 500
    cv2.rectangle(frame, (17, 18), (172, 63), (36, 23, 38), -1)
    cv2.line(frame, (17, 18), (17, 62), CYAN, 3)
    label(frame, "N I G H T   C I R C U I T", 28, 36, 0.35, CYAN)
    label(frame, f"SECTOR  {1 + score // 500:02d}", 28, 55, 0.47)
    cv2.rectangle(frame, (603, 18), (750, 63), (36, 23, 38), -1)
    label(frame, "RACE SCORE", 615, 35, 0.37, PINK)
    label(frame, f"{score:06d}  PTS", 615, 55, 0.54)
    label(frame, f"{int(241 + 17 * phase + 41 * (0 <= delta < 1.3)):03d}  KM/H", 645, 399, 0.49, CYAN)
    return frame


def write_audio(path, duration, events):
    rate = 24000
    rng = np.random.default_rng(13)
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        total = round(rate * duration)
        for start in range(0, total, rate):
            t = np.arange(start, min(start + rate, total)) / rate
            engine = 2 * np.pi * 76 * t + 2 * np.sin(t * 3.7)
            signal = 0.055 * np.sin(engine) + 0.025 * np.sin(2 * engine)
            for i, peak in enumerate(events):
                elapsed = np.maximum(t - peak, 0)
                envelope = (t >= peak) * np.exp(-elapsed * 2.6)
                burst = 0.56 * np.sin(2 * np.pi * (205 * elapsed + 37 * elapsed**2))
                signal += envelope * (burst + rng.normal(0, 0.21, len(t))) * (0.72 + (i == 2) * 0.28)
            wav.writeframes(np.int16(np.clip(signal, -1, 1) * 32767).tobytes())


def generate(path, duration=45):
    """Stream frames into an H.264/AAC MP4, replacing the destination on success."""
    if not math.isfinite(duration) or duration < 1:
        raise ValueError("duration must be at least one second")
    target = Path(path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    events = np.array([6, 17, 29, 40]) * duration / 45
    sky = skyline()
    with tempfile.TemporaryDirectory(dir=target.parent) as scratch:
        audio = Path(scratch) / "engine.wav"
        movie = Path(scratch) / "race.mp4"
        write_audio(audio, duration, events)
        command = [ffmpeg_binary(), "-hide_banner", "-loglevel", "error", "-f", "rawvideo",
                   "-pix_fmt", "bgr24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS),
                   "-i", "pipe:0", "-i", str(audio), "-c:v", "libx264", "-preset", "veryfast",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(movie)]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
            assert encoder.stdin is not None
            try:
                for index in range(round(duration * FPS)):
                    encoder.stdin.write(race_frame(sky, index / FPS, events).tobytes())
            finally:
                encoder.stdin.close()
            if encoder.wait():
                raise RuntimeError("FFmpeg failed to encode the synthetic race")
        movie.replace(target)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", nargs="?", default="sample_gameplay.mp4")
    parser.add_argument("--output", type=Path, help="Override the destination MP4")
    parser.add_argument("--duration", type=float, default=45)
    args = parser.parse_args()
    print(generate(args.output or args.path, args.duration))
