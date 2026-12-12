import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import labels from "./scenes.json";
import config from "./voice.json";
import phonemize from "espeak-ng";
import speechWasm from "espeak-ng/dist/espeak-ng.wasm?url";

env.wasm.numThreads = 1;
env.wasm.wasmPaths = new URL("/", self.location.href).href;

let model: InferenceSession | undefined;
async function load(name: "vision" | "voice") {
  model ??= await InferenceSession.create("/" + name + ".onnx", {
    executionProviders: ["wasm"],
  });
  return model;
}

async function classify(pixels: Uint8Array) {
  const session = await load("vision");
  const size = 224 * 224;
  const mean = [0.48145466, 0.4578275, 0.40821073],
    std = [0.26862954, 0.26130258, 0.27577711];
  const predictions = [];
  const data = new Float32Array(size * 3);
  for (
    let start = 0;
    start + data.length <= pixels.length;
    start += data.length
  ) {
    for (let channel = 0; channel < 3; channel++) {
      for (let i = 0; i < size; i++)
        data[channel * size + i] =
          (pixels[start + i * 3 + channel] / 255 - mean[channel]) /
          std[channel];
    }
    const { image_embeds } = await session.run({
      pixel_values: new Tensor("float32", data, [1, 3, 224, 224]),
    });
    const vector = image_embeds.data as Float32Array;
    const norm = Math.sqrt(vector.reduce((sum, x) => sum + x * x, 0));
    const ranked = Object.entries(labels)
      .map(([label, weights]) => ({
        label,
        similarity:
          weights.reduce((sum, x, i) => sum + x * vector[i], 0) / norm,
      }))
      .sort((a, b) => b.similarity - a.similarity);
    const first = ranked[0];
    predictions.push(
      first.similarity >= 0.205 &&
        first.similarity - ranked[1].similarity >= 0.012
        ? first.label
        : "Other",
    );
  }
  return predictions;
}

async function speak(text: string, speaker: number, pace: number) {
  const session = await load("voice");
  // eSpeak supplies IPA only. Piper produces the actual waveform.
  const engine = await phonemize({
    arguments: [
      "-q",
      "-v",
      "en-us",
      "--ipa",
      "--phonout",
      "/phones",
      " " + text,
    ],
    locateFile: () => new URL(speechWasm, self.location.href).href,
  });
  const ipa = new TextDecoder()
    .decode(engine.FS.readFile("/phones"))
    .trim()
    .normalize("NFD");
  if (!ipa) throw Error("No pronunciation was generated.");
  const map: Record<string, number[]> = config.phoneme_id_map;
  const ids = [...map["^"], ...map["_"]];
  const ending = text.endsWith("!") ? "!" : text.endsWith("?") ? "?" : ".";
  for (const phone of ipa.replace(/\s*\n+\s*/g, ", ") + ending) {
    if (map[phone]) ids.push(...map[phone], ...map["_"]);
  }
  ids.push(...map["$"]);
  const { output } = await session.run({
    input: new Tensor("int64", BigInt64Array.from(ids, BigInt), [
      1,
      ids.length,
    ]),
    input_lengths: new Tensor(
      "int64",
      BigInt64Array.of(BigInt(ids.length)),
      [1],
    ),
    scales: new Tensor("float32", Float32Array.of(0.3, pace, 0.25), [3]),
    sid: new Tensor("int64", BigInt64Array.of(BigInt(speaker)), [1]),
  });
  return new Float32Array(output.data as Float32Array);
}

self.onmessage = async ({ data }) => {
  try {
    const value = data.pixels
      ? await classify(data.pixels)
      : await speak(data.text, data.speaker, data.pace);
    self.postMessage({ value });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
