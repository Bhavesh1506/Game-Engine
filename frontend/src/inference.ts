import { personas, wordLimit, type Clip } from "./moments";

// Keep only the latest take per clip in this session. Export reuses the exact preview.
export class Takes {
  private cache = new Map<string, { key: string; samples: Float32Array }>();
  clear() {
    this.cache.clear();
  }
  async speech(
    engine: Inference,
    clip: Clip,
    line: string,
    persona: string,
    speaker: number,
  ) {
    if (line.split(/\s+/).length > wordLimit(clip))
      throw Error(
        "Shorten the commentary for " + clip.id + " or extend its trim.",
      );
    const key = speaker + "\n" + persona + "\n" + line;
    const last = this.cache.get(clip.id);
    const samples =
      last?.key === key
        ? last.samples
        : await engine.voice(
            line,
            speaker,
            [0.94, 1, 1.04, 0.96][personas.indexOf(persona)],
          );
    if (samples.length / 22050 > clip.end - clip.start - 0.08)
      throw Error(
        "The voice line for " +
          clip.id +
          " is too long. Shorten the line or extend the trim.",
      );
    this.cache.set(clip.id, { key, samples });
    return samples;
  }
}

// Each operation owns a worker, including its model and any transient media.
export class Inference {
  private worker = new Worker(
    new URL("./inference.worker.ts", import.meta.url),
    { type: "module" },
  );
  private reject?: (error: Error) => void;
  constructor(private signal: AbortSignal) {
    signal.addEventListener("abort", this.close, { once: true });
  }
  close = () => {
    this.signal.removeEventListener("abort", this.close);
    this.worker.terminate();
    this.reject?.(new Error("Processing cancelled."));
  };
  private run<T>(data: object): Promise<T> {
    this.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      this.reject = reject;
      this.worker.onmessage = ({ data }) => {
        this.reject = undefined;
        if (data.error) reject(new Error(data.error));
        else resolve(data.value);
      };
      this.worker.onerror = (e) =>
        reject(new Error(e.message || "Browser model unavailable"));
      this.worker.postMessage(data);
    });
  }
  async scene(pixels: Uint8Array) {
    const votes = await this.run<string[]>({ pixels });
    return (
      votes.find(
        (v) =>
          v !== "Other" &&
          votes.filter((other) => other === v).length > votes.length / 2,
      ) ?? ""
    );
  }
  async voice(text: string, speaker: number, pace: number) {
    const audio = await this.run<Float32Array>({ text, speaker, pace });
    // Remove excess model silence and apply bounded gain with headroom for game audio.
    let first = 0,
      last = audio.length;
    while (first < last && Math.abs(audio[first]) < 0.006) first++;
    while (last > first && Math.abs(audio[last - 1]) < 0.006) last--;
    if (last - first < 1000)
      throw Error("The neural voice returned no usable speech.");
    const samples = audio.slice(Math.max(0, first - 900), last + 1600);
    let power = 0,
      peak = 0;
    for (const x of samples) {
      power += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    const gain = Math.min(
      0.72 / peak,
      0.12 / Math.sqrt(power / samples.length),
    );
    for (let i = 0; i < samples.length; i++) {
      samples[i] *= gain * Math.min(1, i / 220, (samples.length - 1 - i) / 440);
    }
    return samples;
  }
}
