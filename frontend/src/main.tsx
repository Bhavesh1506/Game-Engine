import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import "./style.css";
import sampleURL from "./neon-circuit.mp4?url";

import { analyze, render } from "./localMedia";
import {
  commentary,
  personas,
  speakers,
  voices,
  title,
  scenes,
  wordLimit,
  type Clip,
  type Match,
} from "./moments";
import { Inference, Takes } from "./inference";

const colors = ["#c6f66c", "#92b6fa", "#fdab83", "#d2adff"];
const time = (n: number) =>
  Math.floor(n / 60)
    .toString()
    .padStart(2, "0") +
  ":" +
  (Math.floor(n) % 60).toString().padStart(2, "0");

function useMediaURL(blob: Blob | null) {
  const [url, setURL] = useState("");
  useEffect(() => {
    if (!blob) {
      setURL("");
      return;
    }
    const next = URL.createObjectURL(blob);
    setURL(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

function App() {
  const [match, set] = useState<Match | null>(null),
    [selected, select] = useState(""),
    [busy, status] = useState(""),
    [error, fail] = useState(""),
    [recording, record] = useState(false),
    [clock, tick] = useState(0);
  const [source, setSource] = useState<File | null>(null),
    [exported, result] = useState<Blob | null>(null);
  const [exportKind, setExportKind] = useState<"clip" | "reel" | null>(null);
  const [exportProgress, setExportProgress] = useState(""),
    [exportError, setExportError] = useState("");
  const [previewDuration, setPreviewDuration] = useState(0);
  const sourceURL = useMediaURL(source),
    output = useMediaURL(exported);
  const input = useRef<HTMLInputElement>(null),
    video = useRef<HTMLVideoElement>(null),
    recorder = useRef<MediaRecorder | null>(null);
  const [audition, setAudition] = useState(false);
  const [takes] = useState(() => new Takes());
  const voicePreview = useRef<{
    engine: Inference;
    context: AudioContext;
  } | null>(null);
  function stopPreview() {
    const current = voicePreview.current;
    if (!current) return;
    voicePreview.current = null;
    current.engine.close();
    void current.context.close();
    setAudition(false);
  }
  async function hearLine() {
    if (audition) {
      stopPreview();
      return;
    }
    if (!clip || !match) return;
    video.current?.pause();
    const engine = new Inference(lifetime.current.signal);
    const context = new AudioContext();
    voicePreview.current = { engine, context };
    setAudition(true);
    fail("");
    try {
      await context.resume();
      const samples = await takes.speech(
        engine,
        clip,
        commentary(match, clip).trim(),
        match.persona,
        match.speaker,
      );
      if (voicePreview.current?.engine !== engine) return;
      const buffer = context.createBuffer(1, samples.length, 22050);
      buffer.getChannelData(0).set(samples);
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      node.onended = () => {
        if (voicePreview.current?.engine === engine) stopPreview();
      };
      node.start();
    } catch (error) {
      if (voicePreview.current?.engine === engine) {
        stopPreview();
        fail("Voice preview failed. " + String(error));
      }
    }
  }
  const pendingSeek = useRef(0);
  const lifetime = useRef(new AbortController());
  const clip = match?.clips.find((c) => c.id === selected);
  useEffect(() => {
    const controller = lifetime.current;
    return () => {
      stopPreview();
      controller.abort();
      const r = recorder.current;
      if (r) {
        r.onstop = null;
        r.ondataavailable = null;
        r.stream.getTracks().forEach((t) => t.stop());
        if (r.state !== "inactive") r.stop();
      }
    };
  }, []);
  async function task(label: string, fn: () => Promise<void>) {
    status(label);
    fail("");
    try {
      await fn();
    } catch (e) {
      if (!lifetime.current.signal.aborted)
        fail(e instanceof Error ? e.message : String(e));
    } finally {
      status("");
    }
  }
  function change(patch: Partial<Match>) {
    stopPreview();
    fail("");
    if (match) {
      set({ ...match, ...patch });
      result(null);
      setExportError("");
    }
  }
  function update(id: string, patch: Partial<Clip>) {
    change({
      clips: match?.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  }
  function move(direction: number) {
    if (!match) return;
    const list = [...match.clips],
      i = list.findIndex((c) => c.id === selected),
      j = i + direction;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    change({ clips: list });
  }
  async function openFile(file: File, hint = 0) {
    stopPreview();
    const m = await analyze(file, lifetime.current.signal, status, hint);
    takes.clear();
    pendingSeek.current = 0;
    setSource(file);
    set(m);
    select(m.clips[0].id);
    result(null);
    setExportKind(null);
    tick(0);
  }
  function ingest(file: File, hint = 0) {
    void task("Opening footage locally", () => openFile(file, hint));
  }
  function demo() {
    void task("Opening sample race", async () => {
      const response = await fetch(sampleURL, {
        signal: lifetime.current.signal,
      });
      if (!response.ok) throw Error("The sample race could not be opened.");
      await openFile(
        new File([await response.blob()], "Neon Circuit Invitational", {
          type: "video/mp4",
        }),
      );
    });
  }
  function clear() {
    stopPreview();
    takes.clear();
    set(null);
    setSource(null);
    result(null);
    select("");
    fail("");
    setExportKind(null);
    setExportError("");
    tick(0);
  }
  function breakdown() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(match, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = "match-breakdown.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  function capture() {
    stopPreview();
    if (recording) {
      recorder.current?.stop();
      return;
    }
    void task("Selecting capture", async () => {
      if (!navigator.mediaDevices?.getDisplayMedia || !window.MediaRecorder)
        throw Error(
          "Screen capture requires a supported browser on localhost or HTTPS.",
        );
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      try {
        const format = [
          "video/webm;codecs=vp9,opus",
          "video/webm",
          "video/mp4",
        ].find((t) => MediaRecorder.isTypeSupported(t));
        const r = new MediaRecorder(
          stream,
          format ? { mimeType: format } : undefined,
        );
        recorder.current = r;
        const started = performance.now();
        const chunks: BlobPart[] = [];
        r.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data);
        };
        r.onstop = () => {
          stream.getTracks().forEach((t) => t.stop());
          recorder.current = null;
          record(false);
          const ext = r.mimeType.includes("mp4") ? "mp4" : "webm";
          ingest(
            new File(chunks, "Session capture." + ext, { type: r.mimeType }),
            (performance.now() - started) / 1000,
          );
        };
        stream.getVideoTracks()[0].onended = () => {
          if (r.state !== "inactive") r.stop();
        };
        r.start(1000);
        record(true);
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop());
        throw e;
      }
    });
  }
  function exportReel(single = false) {
    stopPreview();
    video.current?.pause();
    if (!source || !match) return;
    const clips = match.clips.filter((c) =>
      single ? c.id === selected : c.enabled,
    );
    if (!clips.length) return;
    result(null);
    setExportError("");
    setExportKind(single ? "clip" : "reel");
    setExportProgress("Loading the local renderer…");
    void render(
      source,
      match,
      clips,
      lifetime.current.signal,
      setExportProgress,
      takes,
    )
      .then(result)
      .catch((e) => {
        if (!lifetime.current.signal.aborted)
          setExportError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setExportProgress(""));
  }
  function seekClip(next: Clip) {
    stopPreview();
    select(next.id);
    if (!output && video.current && video.current.readyState >= 1) {
      video.current.currentTime = next.start;
    } else {
      pendingSeek.current = next.start;
      result(null);
    }
  }
  function exportFeedback(kind: "clip" | "reel") {
    if (exportKind !== kind) return null;
    return (
      <>
        {exportProgress && (
          <p role="status" className="export-progress">
            {exportProgress}
          </p>
        )}
        {exportError && (
          <p role="alert" className="export-error">
            {exportError}
          </p>
        )}
        {output && (
          <div className="export-result">
            <span role="status">MP4 ready</span>
            <a
              href={output}
              download={
                kind === "clip" ? "apex-cut-clip.mp4" : "apex-cut-reel.mp4"
              }
            >
              Download MP4 ↓
            </a>
            <button onClick={() => result(null)}>Back to source</button>
          </div>
        )}
      </>
    );
  }
  const locked = Boolean(busy || exportProgress) || recording,
    active = match?.clips.filter((c) => c.enabled) ?? [];
  return (
    <main>
      <header>
        <strong className="brand">
          <i className="logo">◢</i> APEX<span>CUT</span>
        </strong>
        <span className="workspace">/ &nbsp; REPLAY STUDIO</span>
        <span className="local">
          <i /> Private tab session
        </span>
      </header>
      <div className="shell">
        <div className="eyebrow mb-2">MATCH WORKSPACE</div>
        <div className="headrow">
          <div>
            <h1>{match?.name ?? "Replay studio"}</h1>
            <p className="meta">
              {match
                ? time(match.duration) +
                  " source footage　/　" +
                  match.clips.filter((c) => c.score).length +
                  " detected moments"
                : "Import a recording or try the sample match. Refreshing clears this session."}
            </p>
          </div>
          <div className="actions">
            <button disabled={locked} onClick={() => input.current?.click()}>
              ＋ Import footage
            </button>
            <button disabled={!!(busy || exportProgress)} onClick={capture}>
              <b className="record">●</b>{" "}
              {recording ? "Stop recording" : "Record session"}
            </button>
          </div>
        </div>
        {!match && (
          <button disabled={locked} onClick={demo}>
            Try sample match
          </button>
        )}
        <input
          hidden
          type="file"
          ref={input}
          accept=".mp4,.webm,.mkv"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) ingest(f);
            e.target.value = "";
          }}
        />
        {busy && (
          <p role="status" className="notice">
            {busy}…
          </p>
        )}
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        {match?.sceneWarning && <p className="notice">{match.sceneWarning}</p>}
        <fieldset disabled={locked || !match}>
          <div className="gridroom">
            <section className="monitor">
              <div className="bar">
                <h2>
                  <em /> Program monitor
                </h2>
                <span className="micro">
                  {output ? "RENDERED OUTPUT" : "FULL SOURCE"}
                </span>
              </div>
              <div
                className={
                  "screen " + (match?.aspect === "9:16" ? "vertical" : "")
                }
              >
                <video
                  controls
                  playsInline
                  ref={video}
                  src={output || sourceURL || undefined}
                  onLoadedMetadata={(e) => {
                    const seek = output ? 0 : pendingSeek.current;
                    pendingSeek.current = 0;
                    e.currentTarget.currentTime = seek;
                    tick(seek);
                  }}
                  onDurationChange={(e) =>
                    setPreviewDuration(
                      Number.isFinite(e.currentTarget.duration)
                        ? e.currentTarget.duration
                        : 0,
                    )
                  }
                  onTimeUpdate={(e) => tick(e.currentTarget.currentTime)}
                />
              </div>
              <div className="monitorfoot">
                <span className="time">
                  {time(clock)}{" "}
                  <small>
                    / {time(output ? previewDuration : (match?.duration ?? 0))}
                  </small>
                </span>
                <div className="switch">
                  {["16:9", "9:16"].map((a) => (
                    <button
                      key={a}
                      className={match?.aspect === a ? "chosen" : ""}
                      onClick={() => change({ aspect: a })}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            </section>
            <aside>
              <div className="bar">
                <h2>
                  <em /> Clip inspector
                </h2>
              </div>
              {clip && (
                <div className="inspect">
                  <div className="eyebrow">
                    {clip.id.toUpperCase()}　/　
                    {clip.score ? "PEAK " + time(clip.peak) : "SOURCE"}
                  </div>
                  <h3>{title(clip)}</h3>
                  {clip.score > 0 ? (
                    <>
                      <p className="cue">
                        {clip.cue} at {time(clip.peak)}
                      </p>
                      <label className="scene">
                        Scene
                        <select
                          value={clip.sceneOverride ?? "auto"}
                          onChange={(e) =>
                            update(clip.id, {
                              sceneOverride:
                                e.target.value === "auto"
                                  ? undefined
                                  : e.target.value,
                            })
                          }
                        >
                          <option value="auto">
                            Auto · {clip.scene || "Uncertain"}
                          </option>
                          <option value="">Use cue only</option>
                          {scenes.map((scene) => (
                            <option key={scene}>{scene}</option>
                          ))}
                        </select>
                      </label>
                    </>
                  ) : (
                    <p className="cue">
                      No distinct action peak. Trim the source or keep it in
                      full.
                    </p>
                  )}
                  <div className="score">
                    <span>Excitement score</span>
                    <strong>
                      {clip.score}
                      <small> / 100</small>
                    </strong>
                  </div>
                  <div className="meter">
                    <i style={{ width: clip.score + "%" }} />
                  </div>
                  <div className="trims">
                    {(["start", "end"] as const).map((k) => (
                      <label key={k}>
                        {k === "start" ? "Trim in" : "Trim out"} · s
                        <input
                          key={clip.id + k + clip[k]}
                          type="number"
                          step=".05"
                          min="0"
                          max={match?.duration}
                          defaultValue={clip[k]}
                          onBlur={(e) => {
                            const n = e.currentTarget.valueAsNumber;
                            if (
                              !Number.isFinite(n) ||
                              n < 0 ||
                              n > (match?.duration ?? 0) ||
                              (k === "start" ? clip.end - n : n - clip.start) <
                                0.24
                            ) {
                              e.currentTarget.value = String(clip[k]);
                              fail(
                                "Choose a trim inside the recording with at least 0.24 seconds of footage.",
                              );
                            } else if (n !== clip[k])
                              update(clip.id, { [k]: n });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  {match && match.voice !== "Game audio only" && (
                    <div className="script">
                      <label htmlFor="commentary">
                        Commentary · up to {wordLimit(clip)} words
                      </label>
                      <textarea
                        id="commentary"
                        rows={2}
                        maxLength={220}
                        value={commentary(match, clip)}
                        placeholder="Optional. Add a line for this moment."
                        onChange={(e) =>
                          update(clip.id, { commentary: e.target.value })
                        }
                      />
                      <div className="actions">
                        {match.voice === "Neural voice" && (
                          <button
                            onClick={hearLine}
                            disabled={!commentary(match, clip).trim()}
                          >
                            {audition ? "Stop preview" : "Preview voice"}
                          </button>
                        )}
                        {clip.commentary !== undefined && (
                          <button
                            onClick={() =>
                              update(clip.id, { commentary: undefined })
                            }
                          >
                            Reset line
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <label className="include">
                    <input
                      type="checkbox"
                      checked={clip.enabled}
                      onChange={(e) =>
                        update(clip.id, { enabled: e.target.checked })
                      }
                    />{" "}
                    Include in reel
                  </label>
                  <div className="clip-actions">
                    <button
                      onClick={() => move(-1)}
                      disabled={match?.clips[0].id === selected}
                      aria-label="Move clip earlier"
                    >
                      ←
                    </button>
                    <button
                      onClick={() => move(1)}
                      disabled={match?.clips.at(-1)?.id === selected}
                      aria-label="Move clip later"
                    >
                      →
                    </button>
                    <button onClick={() => exportReel(true)}>
                      Export clip
                    </button>
                  </div>
                  {exportFeedback("clip")}
                </div>
              )}
            </aside>
          </div>
          <section className="timeline">
            <div className="bar">
              <h2>
                <em /> Highlight timeline
              </h2>
              <span className="micro">
                {active.length} CLIPS　/　
                {time(active.reduce((n, c) => n + c.end - c.start, 0))}
              </span>
            </div>
            <div className="beats">
              {match?.clips.map((c, i) => (
                <button
                  key={c.id}
                  style={
                    {
                      "--accent": colors[i % colors.length],
                      opacity: c.enabled ? 1 : 0.5,
                    } as React.CSSProperties
                  }
                  className={"beat " + (selected === c.id ? "selected" : "")}
                  onClick={() => seekClip(c)}
                >
                  <small>CLIP {String(i + 1).padStart(2, "0")}</small>
                  <strong>{title(c)}</strong>
                  <span>
                    {time(c.start)} – {time(c.end)}
                  </span>
                  <div className="wave" aria-hidden>
                    {match.signals
                      .filter((s) => s.time >= c.start && s.time <= c.end)
                      .slice(0, 72)
                      .map((s) => (
                        <i
                          key={s.time}
                          style={{ height: 12 + s.score * 0.86 + "%" }}
                        />
                      ))}
                  </div>
                </button>
              ))}
            </div>
          </section>
          <footer>
            <label>
              Audio
              <select
                value={match?.voice ?? voices[0]}
                onChange={(e) => change({ voice: e.target.value })}
              >
                {voices.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            {match?.voice === "Neural voice" && (
              <label>
                Voice
                <select
                  value={match.speaker}
                  onChange={(e) => change({ speaker: Number(e.target.value) })}
                >
                  {speakers.map((s) => (
                    <option value={s.id} key={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Caster persona
              <select
                value={match?.persona ?? personas[0]}
                onChange={(e) => change({ persona: e.target.value })}
              >
                {personas.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <div>
              <button
                disabled={!active.length}
                className="primary"
                onClick={() => exportReel()}
              >
                Export reel ↗
              </button>
              {exportFeedback("reel")}
            </div>
          </footer>
          <div className="bottom">
            <button onClick={clear}>Clear session</button>
            <button onClick={breakdown}>Download match JSON</button>
          </div>
        </fieldset>
      </div>
    </main>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(<App />);
window.addEventListener("pagehide", () => flushSync(() => root.render(null)));
window.addEventListener("pageshow", (e) => {
  if (e.persisted) root.render(<App key={crypto.randomUUID()} />);
});
