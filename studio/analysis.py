import math
import wave
from pathlib import Path

import cv2
import numpy as np
from pydantic import BaseModel, Field


class Clip(BaseModel):
    id: str
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    peak: float
    score: int
    act: str
    enabled: bool = True


ACTS = ["Setup", "Turning Point", "Climax", "Finale"]


def normalize(values: np.ndarray) -> np.ndarray:
    baseline = np.percentile(values, 25)
    return np.clip((values - baseline) / max(0.001, np.percentile(values, 98) - baseline), 0, 1)


def signals(directory: Path) -> list[dict]:
    capture = cv2.VideoCapture(str(directory / "analysis.mp4"))
    features = []
    previous = None
    prior_energy = 0.0
    try:
        with wave.open(str(directory / "audio.wav"), "rb") as audio:
            while True:
                ok, frame = capture.read()
                if not ok:
                    break
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                delta = cv2.absdiff(gray, previous if previous is not None else gray)
                samples = np.frombuffer(audio.readframes(4000), dtype="<i2").astype(float) / 32768
                rms = np.sqrt(np.mean(samples**2)) if samples.size else 0
                onset = max(0, rms - prior_energy)
                # Energy in the voice band contributes an excitement cue, without speech recognition.
                spec = np.abs(np.fft.rfft(samples, n=4096))
                voice = np.linalg.norm(spec[77:769]) / 4096
                impact = np.mean(delta > 48)
                hud = delta[:max(1, gray.shape[0] // 4)].mean()
                features.append([rms, onset, voice, delta.mean(), impact, hud])
                previous, prior_energy = gray, rms
    finally:
        capture.release()
    if not features:
        raise ValueError("No decodable frames")
    columns = np.array([normalize(col) for col in np.asarray(features).T])
    sound = columns[:3].T @ [0.45, 0.30, 0.25]
    visual = columns[3:].T @ [0.45, 0.30, 0.25]
    combined = 0.55 * np.maximum(sound, visual) + 0.45 * np.minimum(sound, visual)
    return [dict(time=i/4, audio=round(float(a), 3), visual=round(float(v), 3),
                 score=round(float(s)*100)) for i, (a, v, s) in enumerate(zip(sound, visual, combined))]


def merge(windows: list[tuple[float, float, float, int]]) -> list[tuple[float, float, float, int]]:
    merged: list[tuple[float, float, float, int]] = []
    for start, end, peak, score in sorted(windows):
        if merged and start <= merged[-1][1]:
            old_start, old_end, old_peak, old_score = merged.pop()
            merged.append((old_start, max(end, old_end), peak if score > old_score else old_peak, max(score, old_score)))
        else:
            merged.append((start, end, peak, score))
    return merged


def sequence(rows: list[dict], duration: float) -> list[Clip]:
    peaks: list[dict] = []
    for row in sorted(rows, key=lambda r: -r["score"]):
        if peaks and row["score"] < 12:
            break
        if all(abs(row["time"] - p["time"]) > 8 for p in peaks):
            peaks.append(row)
        if len(peaks) >= min(12, max(1, math.ceil(duration / 12))):
            break
    windows = merge([(max(0, p["time"]-4), min(duration, p["time"]+3), p["time"], p["score"]) for p in peaks])
    # Reserve a closing beat and introduce the match before its strongest interior play.
    if len(windows) >= 4:
        climax = max(range(1, len(windows)-1), key=lambda i: windows[i][3])
        windows.insert(-1, windows.pop(climax))
    result = []
    for i, (start, end, peak, score) in enumerate(windows):
        act = ("Climax" if len(windows) == 1 else "Setup" if i == 0 else
               "Finale" if i == len(windows)-1 else "Climax" if i == len(windows)-2 else "Turning Point")
        result.append(Clip(id=f"c{i+1}", start=start, end=end, peak=peak, score=score, act=act))
    return result
