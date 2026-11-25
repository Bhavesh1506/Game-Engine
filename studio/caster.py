import importlib
import math
import os
import shutil
import subprocess
import wave
from pathlib import Path
from typing import Literal

import numpy as np

from .analysis import ACTS, Clip

Persona = Literal["Hype Esports Caster", "Tactical Analyst", "Documentary Storyteller", "Meme/Montage Mode"]
LINES = {
    "Hype Esports Caster": ["Here we go! The pressure is building already.", "What a swing! This changes everything.", "Unbelievable! The whole match comes down to this play.", "One last surge to close it out!"],
    "Tactical Analyst": ["Watch how the early tempo establishes control.", "The shift in pressure opens a new opportunity.", "Activity peaks here. Timing makes the difference.", "The closing sequence brings the pace back under control."],
    "Documentary Storyteller": ["Every match begins with a moment of possibility.", "Then the rhythm of the match begins to change.", "For one instant everything seems to happen at once.", "The final moments leave their own quiet impression."],
    "Meme/Montage Mode": ["Chat, the warmup just got serious.", "Wait. That was absolutely on purpose.", "Peak chaos. Somebody clip that immediately.", "Roll credits. The replay has receipts."],
}


def plugin(variable: str):
    module, symbol = os.environ[variable].split(":")
    return getattr(importlib.import_module(module), symbol)


def script(clip: Clip, persona: Persona) -> str:
    budget = math.floor((clip.end-clip.start) * 2.1)
    words = (plugin("CASTER_SCRIPT")(clip.model_dump(), persona, budget) if os.getenv("CASTER_SCRIPT")
             else LINES[persona][ACTS.index(clip.act)]).split()
    return " ".join(words[:budget])


def speak(line: str, path: Path) -> str:
    if line and os.getenv("CASTER_VOICE"):
        plugin("CASTER_VOICE")(line, path)
        return "custom"
    engine = shutil.which("espeak-ng") or shutil.which("espeak")
    if line and engine:
        if subprocess.run([engine, "-s", "165", "-w", str(path), line]).returncode == 0:
            return "eSpeak"
    if line and os.name == "nt":
        cmd = ("$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; "
               "$v=New-Object System.Speech.Synthesis.SpeechSynthesizer; "
               "$v.SetOutputToWaveFile($env:CASTER_WAV); $v.Speak($env:CASTER_LINE); $v.Dispose()")
        proc = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd],
                              capture_output=True, env={**os.environ, "CASTER_WAV": str(path), "CASTER_LINE": line})
        if proc.returncode == 0:
            return "Windows Speech"
    # Short deterministic syllabic formant pulses accompany the written captions.
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", ""))
        for word in line.split() or [""]:
            t = np.arange(4600) / 16000
            pitch = 104 + sum(map(ord, word)) % 72
            tone = sum(np.sin(2*np.pi*pitch*k*t)/k for k in range(1, 8))
            envelope = np.sin(np.pi*np.arange(t.size)/t.size)**2
            wav.writeframes((tone * envelope * (5400 if word else 0)).astype("<i2").tobytes())
    return "procedural"
