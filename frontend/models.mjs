// Model assets are fetched at build time. The running studio only reads same-origin assets.
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";

const folder = new URL("./public/", import.meta.url);
await mkdir(folder, { recursive: true });
const models = [
  [
    "vision.onnx",
    "Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model_quantized.onnx",
    "583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299",
  ],
  [
    "voice.onnx",
    "rhasspy/piper-voices/resolve/main/en/en_US/libritts_r/medium/en_US-libritts_r-medium.onnx",
    "10bb85e071d616fcf4071f369f1799d0491492ab3c5d552ec19fb548fac13195",
  ],
];
function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
for (const [name, path, digest] of models) {
  const file = new URL(name, folder);
  const local = await readFile(file).catch(() => null);
  if (local && hash(local) === digest) continue;
  const response = await fetch("https://huggingface.co/" + path);
  if (!response.ok)
    throw Error(name + " download failed (HTTP " + response.status + ")");
  const data = new Uint8Array(await response.arrayBuffer());
  if (hash(data) !== digest) throw Error("Unexpected checksum for " + name);
  const temp = new URL(name + ".part", folder);
  await writeFile(temp, data);
  await rename(temp, file);
}
for (const ext of ["mjs", "wasm"]) {
  const runtime = "ort-wasm-simd-threaded." + ext;
  await copyFile(
    new URL("./node_modules/onnxruntime-web/dist/" + runtime, import.meta.url),
    new URL(runtime, folder),
  );
}
