import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const output = resolve("public", "onnx");
await mkdir(output, { recursive: true });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort.wasm.min.mjs"]) {
    await copyFile(resolve("node_modules", "onnxruntime-web", "dist", file), resolve(output, file));
}

const loaderPath = resolve(output, "ort-wasm-simd-threaded.mjs");
const loader = await readFile(loaderPath, "utf8");
const sharedMemory = /new WebAssembly\.Memory\(\{initial:256,maximum:65536,shared:!0\}\)/g;
const matches = loader.match(sharedMemory);
if (matches?.length !== 1) {
    throw new Error(`Expected one ONNX Runtime shared-memory declaration, found ${matches?.length ?? 0}.`);
}

// Bound the default 4 GiB shared heap for low-memory mobile browsers.
await writeFile(loaderPath, loader.replace(sharedMemory,
    "new WebAssembly.Memory({initial:256,maximum:8192,shared:!0})"));
