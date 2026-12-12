import assert from "node:assert/strict";
import test from "node:test";
import {
  commentary,
  measure,
  personas,
  score,
  sequence,
  wordLimit,
} from "../src/moments.ts";

const mock = (time, overrides = {}) => ({
  time,
  rms: 0,
  motion: 0,
  brightness: 0,
  hud: 0,
  focus: "",
  ...overrides,
});
const samples = (fn) =>
  score(Array.from({ length: 240 }, (_, i) => mock(i / 4, fn(i / 4))));
const matchFor = (signals) => ({
  clips: sequence(signals, 60),
  signals,
  persona: personas[0],
  voice: "Neural voice",
});

test("steady audio and a lone hard cut do not require a story", () => {
  const match = matchFor(
    samples((t) => ({ motion: t === 10 ? 95 : 1, rms: 0.3 })),
  );
  assert.equal(match.clips.length, 1);
  assert.equal(match.clips[0].score, 0);
  assert.equal(commentary(match, match.clips[0]), "");
});

test("overlap uses the strongest cue while separate clips stay chronological", () => {
  const signals = samples((t) => ({
    rms: [10, 14, 33, 48].includes(t) ? 0.2 : 0,
    motion: [14, 33].includes(t) ? 45 : 0,
  }));
  const match = matchFor(signals);
  assert.deepEqual(
    match.clips.map((c) => [c.start, c.peak, c.end]),
    [
      [6, 14, 17],
      [29, 33, 36],
      [44, 48, 51],
    ],
  );
  assert.equal(match.clips[0].cue, "Impact");
  assert.equal(match.clips[2].cue, "Audio surge");
  assert.equal(commentary(match, match.clips[1]), "");
  match.clips[0].enabled = false;
  assert.ok(commentary(match, match.clips[1]));
});

test("calls follow measured movement and disappear when trimmed out", () => {
  const blank = new Uint8Array(64 * 36);
  const changed = blank.map((_, i) => (i % 64 < 20 ? 125 : 0));
  const feature = measure(10, changed, blank, new Int16Array());
  assert.equal(feature.focus, "left");
  const match = matchFor(
    samples((t) => (t === 10 || t === 10.25 ? { ...feature, time: t } : {})),
  );
  const [clip] = match.clips;
  for (const persona of personas) {
    match.persona = persona;
    const line = commentary(match, clip);
    assert.match(line, /left/);
    assert.ok(line.split(/\s+/).length <= wordLimit(clip));
  }
  clip.end = clip.peak - 0.1;
  assert.equal(commentary(match, clip), "");
  clip.commentary = "My line";
  assert.equal(commentary(match, clip), "My line");
  match.voice = "Game audio only";
  assert.equal(commentary(match, clip), "");
});
