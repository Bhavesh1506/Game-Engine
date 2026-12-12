import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import core from "@ffmpeg/core?url";
import wasm from "@ffmpeg/core/wasm?url";
import { Inference, type Takes } from "./inference";
import {
  measure,
  score,
  sequence,
  personas,
  speakers,
  commentary,
  wordLimit,
  type Clip,
  type Match,
  type Feature,
} from "./moments";

const input = "/input/gameplay";
type Status = (message: string) => void;

async function withSource<T>(
  file: File,
  signal: AbortSignal,
  fn: (ff: FFmpeg) => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const ff = new FFmpeg();
  const stop = () => ff.terminate();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await ff.load({
      coreURL: new URL(core, location.href).href,
      wasmURL: new URL(wasm, location.href).href,
    });
    await ff.createDir("/input");
    if (
      !(await ff.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: "gameplay", data: file }] },
        "/input",
      ))
    )
      throw Error("The browser could not open the recording.");
    return await fn(ff);
  } finally {
    signal.removeEventListener("abort", stop);
    ff.terminate();
  }
}

async function run(ff: FFmpeg, args: string[]) {
  let detail = "";
  const log = ({ message }: { message: string }) => {
    detail = (detail + " " + message).slice(-500);
  };
  ff.on("log", log);
  try {
    if (await ff.exec(["-v", "error", "-threads", "1", ...args]))
      throw Error("Local media processing failed. " + detail);
  } finally {
    ff.off("log", log);
  }
}

async function bytes(ff: FFmpeg, name: string) {
  const data = await ff.readFile(name);
  if (typeof data === "string") throw Error("Invalid binary media");
  await ff.deleteFile(name);
  return data;
}

export function analyze(
  file: File,
  signal: AbortSignal,
  status: Status,
  durationHint = 0,
) {
  return withSource(file, signal, async (ff) => {
    let audio = false,
      video = false,
      duration = 0,
      details = "";
    const inspect = ({ message }: { message: string }) => {
      details = (details + " " + message).slice(-500);
      if (/Stream #.*Audio:/.test(message)) audio = true;
      if (/Stream #.*Video:/.test(message)) video = true;
      const stamp = message.match(/Duration: (\d+):(\d+):([\d.]+)/);
      if (stamp)
        duration =
          Number(stamp[1]) * 3600 + Number(stamp[2]) * 60 + Number(stamp[3]);
    };
    ff.on("log", inspect);
    try {
      await ff.exec(["-hide_banner", "-i", input]);
    } finally {
      ff.off("log", inspect);
    }
    if (!video) throw Error("Could not open the video stream. " + details);
    duration ||= durationHint;
    if (!duration) {
      // WebM captures can omit the duration header. Use the final packet timestamp.
      const progress = ({ message }: { message: string }) => {
        const m = message.match(/out_time_us=(\d+)/);
        if (m) duration = Math.max(duration, Number(m[1]) / 1e6);
      };
      ff.on("log", progress);
      try {
        await run(ff, [
          "-i",
          input,
          "-map",
          "0:v:0",
          "-c",
          "copy",
          "-progress",
          "pipe:1",
          "-f",
          "null",
          "-",
        ]);
      } finally {
        ff.off("log", progress);
      }
    }
    if (!Number.isFinite(duration) || duration < 0.24)
      throw Error("Could not determine a usable video duration.");
    const features: Feature[] = [];
    let previous: Uint8Array | undefined;
    const pixels = 64 * 36;
    for (let start = 0; start < duration; start += 30) {
      status(
        "Analyzing in this tab · " + Math.round((100 * start) / duration) + "%",
      );
      const args = [
        "-ss",
        String(start),
        "-i",
        input,
        "-t",
        "30",
        "-map",
        "0:v:0",
        "-vf",
        "fps=4,scale=64:36",
        "-pix_fmt",
        "gray",
        "-f",
        "rawvideo",
        "frame.raw",
      ];
      if (audio)
        args.push(
          "-t",
          "30",
          "-map",
          "0:a:0",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-f",
          "s16le",
          "audio.raw",
        );
      await run(ff, args);
      const frames = await bytes(ff, "frame.raw"),
        pcm = audio
          ? new Int16Array((await bytes(ff, "audio.raw")).buffer)
          : new Int16Array();
      for (let j = 0; j < Math.floor(frames.length / pixels); j++) {
        const frame = frames.subarray(j * pixels, (j + 1) * pixels);
        features.push(
          measure(
            start + j / 4,
            frame,
            previous,
            pcm.subarray(j * 4000, (j + 1) * 4000),
          ),
        );
        previous = frame;
      }
    }
    if (!features.length) throw Error("No decodable video frames.");
    const signals = score(features);
    const clips = sequence(signals, duration);
    const match: Match = {
      id: crypto.randomUUID(),
      name: file.name,
      duration,
      audio,
      signals,
      clips,
      aspect: "16:9",
      persona: personas[0],
      voice: "Neural voice",
      speaker: speakers[0].id,
    };
    if (clips[0].score) {
      const vision = new Inference(signal);
      try {
        for (const [index, clip] of clips.entries()) {
          status(
            "Checking scenes on device · " +
              (index + 1) +
              " of " +
              clips.length,
          );
          const start = Math.max(0, Math.min(duration - 1.5, clip.peak - 0.75));
          await run(ff, [
            "-ss",
            String(start),
            "-i",
            input,
            "-t",
            "1.5",
            "-vf",
            "fps=2,scale=224:224",
            "-pix_fmt",
            "rgb24",
            "-f",
            "rawvideo",
            "views.raw",
          ]);
          clip.scene = await vision.scene(await bytes(ff, "views.raw"));
          if (["Menu", "Results"].includes(clip.scene)) clip.enabled = false;
        }
      } catch {
        signal.throwIfAborted();
        match.sceneWarning =
          "Scene model unavailable. Highlights use motion and sound only.";
      } finally {
        vision.close();
      }
    }
    return match;
  });
}

async function overlay(w: number, h: number, line: string) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.textAlign = "center";
  ctx.font = "bold 24px sans-serif";
  ctx.strokeStyle = "#17191c";
  ctx.fillStyle = "white";
  ctx.lineWidth = 4;
  const rows: string[] = [];
  for (const word of line.split(/\s+/)) {
    const last = rows.length - 1,
      joined = (rows[last] || "") + " " + word;
    if (last >= 0 && ctx.measureText(joined).width < w - 50)
      rows[last] = joined;
    else rows.push(word);
  }
  rows.forEach((row, i) => {
    const y = h - 34 - (rows.length - i - 1) * 29;
    ctx.strokeText(row, w / 2, y, w - 50);
    ctx.fillText(row, w / 2, y, w - 50);
  });
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error("Could not draw captions."))),
      "image/png",
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

export function render(
  file: File,
  match: Match,
  clips: Clip[],
  signal: AbortSignal,
  status: Status,
  takes: Takes,
) {
  return withSource(file, signal, async (ff) => {
    if (!clips.length) throw Error("Select a clip to export.");
    const vertical = match.aspect === "9:16",
      [w, h] = vertical ? [540, 960] : [960, 540];
    const parts: string[] = [];
    const neural = new Inference(signal);
    try {
      for (const [index, clip] of clips.entries()) {
        const label = "Rendering clip " + (index + 1) + " of " + clips.length;
        status(
          "Preparing commentary · clip " + (index + 1) + " of " + clips.length,
        );
        const duration = clip.end - clip.start;
        const line = commentary(match, clip).trim();
        if (line && line.split(/\s+/).length > wordLimit(clip))
          throw Error(
            "Shorten the commentary for " + clip.id + " or extend its trim.",
          );
        let voiceInput: string[] = [];
        let spoken = 0;
        if (line && match.voice === "Neural voice") {
          const speech = await takes.speech(
            neural,
            clip,
            line,
            match.persona,
            match.speaker,
          );
          spoken = speech.length / 22050;
          // FFmpeg transfers the supplied buffer into its worker. Preserve the cached take.
          await ff.writeFile(
            "speech.raw",
            new Uint8Array(speech.slice().buffer),
          );
          voiceInput = [
            "-f",
            "f32le",
            "-ar",
            "22050",
            "-ac",
            "1",
            "-i",
            "speech.raw",
          ];
        }
        const captionLength =
          spoken ||
          Math.min(duration, Math.max(1.4, line.split(/\s+/).length / 2.1));
        const anchor =
          clip.peak >= clip.start && clip.peak < clip.end
            ? clip.peak - clip.start
            : 0;
        const delay = Math.max(
          0,
          Math.min(anchor - 0.25, duration - captionLength - 0.08),
        );
        await ff.writeFile("caption.png", await overlay(w, h, line));
        const video = vertical
          ? `[0:v]split[b][f];[b]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},boxblur=16[bg];[f]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`
          : `[0:v]scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2`;
        const game = match.audio
          ? "[0:a:0]aresample=48000"
          : "anullsrc=r=48000:cl=stereo";
        const zoom =
          clip.score && anchor > 0
            ? `,zoompan=z='1+0.035*max(0,1-abs(on/24-${anchor.toFixed(3)})/0.4)':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${w}x${h}:fps=24`
            : "";
        const picture =
          video +
          `,setsar=1,fps=24${zoom}[base];[base][1:v]overlay=enable='between(t,${delay},${delay + captionLength})',fade=t=out:st=${Math.max(0, duration - 0.1)}:d=0.1,format=yuv420p[v];`;
        const bed =
          game +
          `,aformat=channel_layouts=stereo,apad,atrim=duration=${duration},asetpts=PTS-STARTPTS`;
        // Smooth ducking covers the whole sentence, including pauses between words.
        const duck = `volume='0.78-0.59*clip(min((t-${delay}+.20)/.20,(${delay + spoken}+.42-t)/.42),0,1)':eval=frame`;
        const sound = spoken
          ? `${bed},${duck}[g];[2:a]aresample=48000,pan=stereo|c0=c0|c1=c0,adelay=${Math.round(delay * 1000)}:all=1[voice];[g][voice]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.82:level=false:latency=1[a]`
          : bed + "[a]";
        const filters = picture + sound;
        const name = "clip" + index + ".mp4";
        let percent = 0;
        const progress = ({ time }: { time: number }) => {
          const next = Math.min(99, Math.floor((time / 1e6 / duration) * 100));
          if (next > percent) {
            percent = next;
            status(label + " · " + percent + "%");
          }
        };
        status(label);
        ff.on("progress", progress);
        try {
          await run(ff, [
            "-ss",
            String(clip.start),
            "-t",
            String(duration),
            "-i",
            input,
            "-i",
            "caption.png",
            ...voiceInput,
            "-filter_complex",
            filters,
            "-map",
            "[v]",
            "-map",
            "[a]",
            "-t",
            String(duration),
            "-c:v",
            "libx264",
            "-threads",
            "1",
            "-preset",
            "ultrafast",
            "-crf",
            "23",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-ar",
            "48000",
            "-ac",
            "2",
            name,
          ]);
        } finally {
          ff.off("progress", progress);
        }
        parts.push("file '" + name + "'");
      }
    } finally {
      neural.close();
    }
    status("Assembling the MP4…");
    await ff.writeFile("clips.txt", parts.join("\n"));
    await run(ff, [
      "-f",
      "concat",
      "-safe",
      "1",
      "-i",
      "clips.txt",
      "-c",
      "copy",
      "-movflags",
      "+faststart",
      "reel.mp4",
    ]);
    return new Blob([new Uint8Array(await bytes(ff, "reel.mp4"))], {
      type: "video/mp4",
    });
  });
}
