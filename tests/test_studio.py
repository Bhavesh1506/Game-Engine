import wave

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

import studio.app as server
from scripts.generate_sample_gameplay import generate
from studio.analysis import ACTS, Clip, merge, sequence
from studio.caster import LINES, script
from studio.media import ff, metadata
from studio.render import framing


def test_merge_keeps_strongest_and_unions_bounds():
    assert merge([(8, 14, 11, 53), (2, 9, 6, 95), (20, 24, 21, 70)]) == [
        (2, 14, 6, 95), (20, 24, 21, 70)]


def test_story_nms_and_padding():
    rows = [dict(time=t, score=s) for t,s in [(4,60),(4.25,58),(14,95),(26,75),(39,50)]]
    clips = sequence(rows, 45)
    assert [c.act for c in clips] == ACTS
    assert [c.peak for c in clips] == [4,26,14,39]
    assert [(c.start,c.end) for c in clips] == [(0,7),(22,29),(10,17),(35,42)]


@pytest.mark.parametrize("length",[.25, 1, 3.1, 7])
def test_word_budget(length):
    clip = Clip(id="c1",start=0,end=length,peak=.2,score=70,act="Climax")
    for persona in LINES:
        assert len(script(clip,persona).split()) <= int(2.1*length)


def test_filtergraphs():
    assert "zoompan" in framing(False,2)
    assert "boxblur" in framing(True,2)


@pytest.fixture
def api(tmp_path,monkeypatch):
    monkeypatch.setattr(server,"ROOT",tmp_path)
    return TestClient(server.app)


def test_demo_full_analysis_and_cache(api,tmp_path):
    generate(tmp_path/"demo"/"source.mp4")
    m = api.post("/api/demo").json()
    assert m["duration"] == pytest.approx(45,abs=.1)
    assert sorted(c["peak"] for c in m["clips"]) == pytest.approx([6,17,29,40],abs=1)
    assert len(m["signals"]) == 180
    with wave.open(str(tmp_path/"demo"/"audio.wav")) as wav:
        assert (wav.getframerate(),wav.getnchannels()) == (16000,1)
    cached = tmp_path/"demo"/"signals.json"
    stamp = cached.stat().st_mtime_ns
    m["clips"].reverse()
    m["clips"][0]["enabled"] = False
    m["persona"] = "Tactical Analyst"
    assert api.put("/api/projects/demo",json=m).status_code == 200
    assert api.put("/api/projects/demo",json=m).status_code == 409
    restored = api.post("/api/demo").json()
    assert restored["clips"] == m["clips"]
    assert cached.stat().st_mtime_ns == stamp


@pytest.mark.parametrize("aspect,size",[("16:9",(1280,720)),("9:16",(720,1280))])
def test_render_upload_caption_audio_and_cache(api,tmp_path,aspect,size):
    # Uniform black silent input isolates burned-in glyphs and synthesized audio.
    source = tmp_path/"black.mkv"
    ff("-f","lavfi","-i","color=black:size=320x180:rate=24","-t",3,"-c:v","libx264",source)
    with source.open("rb") as f:
        res = api.post("/api/projects",files={"file":("black.mkv",f,"video/x-matroska")})
    assert res.status_code == 200,res.text
    m = res.json()
    base = "/api/projects/"+m["id"]
    m["aspect"] = aspect
    m["clips"][0].update(start=.25,end=2.75)
    assert api.put(base,json=m).status_code == 200
    res = api.post(base+"/export?clip=c1&revision=1")
    assert res.status_code == 200,res.text
    url = res.json()["url"]
    out = tmp_path/m["id"]/url.split("/")[-1]
    duration, audio = metadata(out)
    assert audio and duration == pytest.approx(2.5,abs=.12)
    capture = cv2.VideoCapture(str(out))
    try:
        capture.set(cv2.CAP_PROP_POS_MSEC, 300)
        ok,frame = capture.read()
        assert ok and frame.shape[1::-1] == size
        assert np.count_nonzero(frame[size[1]//2:,:,:].min(axis=2)>180)>100
    finally:
        capture.release()
    stamp = out.stat().st_mtime_ns
    assert api.post(base+"/export").json()["url"] == url
    assert out.stat().st_mtime_ns == stamp
    assert api.get(url,headers={"Range":"bytes=0-99"}).status_code == 206
    ff("-i",out,"-vn","-ar",16000,"-ac",1,tmp_path/"mixed.wav")
    with wave.open(str(tmp_path/"mixed.wav")) as wav:
        assert np.max(np.abs(np.frombuffer(wav.readframes(wav.getnframes()),dtype="<i2"))) > 300
