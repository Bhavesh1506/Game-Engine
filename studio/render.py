import hashlib
import json
import os
import re
import tempfile
from pathlib import Path

from .analysis import Clip
from .caster import Persona, script, speak
from .media import ff


def framing(vertical: bool, peak: float) -> str:
    w, h = (720, 1280) if vertical else (1280, 720)
    base = (f"[0:v]split=2[b][f];[b]scale={w}:{h}:force_original_aspect_ratio=increase,"
            f"crop={w}:{h},boxblur=20[bg];[f]scale={w}:{h}:force_original_aspect_ratio=decrease[fg];"
            "[bg][fg]overlay=(W-w)/2:(H-h)/2" if vertical else
            f"[0:v]scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2")
    return (base + f",setsar=1,fps=24,zoompan=z='1+0.04*max(0,1-abs(on/24-{peak:.3f})/0.4)':"
            f"x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s={w}x{h}:fps=24")


def subtitles(clip: Clip, line: str, duration: float, voiced: float, vertical: bool) -> str:
    def stamp(s: float) -> str:
        cs = round(s * 100)
        return f"{cs//360000}:{cs//6000%60:02}:{cs//100%60:02}.{cs%100:02}"
    w,h = (720,1280) if vertical else (1280,720)
    safe = re.sub(r"[{}\\\r\n]", "", line)
    return f"""[Script Info]
ScriptType: v4.00+
PlayResX: {w}
PlayResY: {h}
[V4+ Styles]
Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding
Style: Caption,Arial,36,&H00FFFFFF,&H00FFFFFF,&H00201815,&H88000000,-1,0,0,0,100,100,0,0,1,3,1,2,42,42,62,1
Style: Title,Arial,28,&H0074FFCE,&H00FFFFFF,&H00332719,&H00332719,-1,0,0,0,100,100,1,0,3,5,0,7,32,32,34,1
[Events]
Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text
Dialogue: 0,0:00:00.00,{stamp(min(2,duration))},Title,,0,0,0,,{clip.act.upper()}  /  {clip.score} PTS
Dialogue: 0,0:00:00.00,{stamp(voiced)},Caption,,0,0,0,,{safe}
"""


def render(directory: Path, source: Path, clips: list[Clip], persona: Persona, vertical: bool, audio: bool) -> Path:
    key = [2, [c.model_dump() for c in clips], persona, vertical, os.getenv("CASTER_SCRIPT"), os.getenv("CASTER_VOICE")]
    digest = hashlib.sha256(json.dumps(key).encode()).hexdigest()[:20]
    target = directory / f"reel-{digest}.mp4"
    if target.exists():
        return target
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        work = Path(temp).resolve()
        parts = []
        for index, clip in enumerate(clips):
            duration = clip.end - clip.start
            line = script(clip, persona)
            voice = work / "voice.wav"
            speak(line, voice)
            import wave
            with wave.open(str(voice), "rb") as wav:
                voice_len = wav.getnframes() / wav.getframerate()
            speed = max(1.0, voice_len / (duration * .96))
            (work / "clip.ass").write_text(subtitles(clip, line, duration, min(duration, voice_len/speed), vertical), encoding="utf-8")
            video = framing(vertical, clip.peak-clip.start)
            video += f",ass=clip.ass,fade=t=out:st={max(0,duration-.10):.3f}:d=0.10,format=yuv420p[v]"
            game = "[0:a]" if audio else "anullsrc=r=48000:cl=stereo,"
            sound = (f"{game}aresample=48000,apad,atrim=duration={duration}[game];"
                     f"[1:a]atempo={speed:.5f},aresample=48000,apad,atrim=duration={duration},asplit[key][speech];"
                     "[game][key]sidechaincompress=threshold=0.018:ratio=8:attack=10:release=220[duck];"
                     "[duck][speech]amix=normalize=0,alimiter=limit=0.94[a]")
            name = f"part{index}.mp4"
            ff("-ss", clip.start, "-t", duration, "-i", source.resolve(), "-i", voice,
               "-filter_complex", video+";"+sound, "-map", "[v]", "-map", "[a]", "-t", duration,
               "-c:v", "libx264", "-preset", "veryfast", "-crf", 21, "-c:a", "aac", "-ac", 2, name, cwd=work)
            parts.append(f"file '{name}'")
        (work / "list.txt").write_text("\n".join(parts), encoding="ascii")
        ff("-f", "concat", "-safe", 1, "-i", "list.txt", "-c", "copy", "-movflags", "+faststart", "out.mp4", cwd=work)
        (work / "out.mp4").replace(target)
    return target
