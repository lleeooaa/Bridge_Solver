import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const hash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const verifyFiles = (manifestUrl, files) => {
    for (const [name, expected] of Object.entries(files)) {
        const assetUrl = new URL(name, manifestUrl);
        const actual = hash(assetUrl);
        if (actual !== expected) {
            throw new Error(`DDS asset checksum mismatch: ${name} (expected ${expected}, actual ${actual}). Restore the pinned asset or deliberately update its provenance.`);
        }
    }
};

const readVarUint32 = (bytes, state) => {
    let value = 0;
    let shift = 0;
    while (shift <= 28 && state.offset < bytes.length) {
        const byte = bytes[state.offset];
        state.offset += 1;
        value += (byte & 0x7f) * 2 ** shift;
        if ((byte & 0x80) === 0) return value;
        shift += 7;
    }
    throw new Error("Invalid WebAssembly unsigned integer.");
};

const skipName = (bytes, state) => {
    const length = readVarUint32(bytes, state);
    state.offset += length;
    if (state.offset > bytes.length) throw new Error("Invalid WebAssembly import name.");
};

const readMemoryLimits = (wasm) => {
    if (wasm.toString("hex", 0, 4) !== "0061736d") throw new Error("Invalid DDS WebAssembly binary.");
    const state = { offset: 8 };
    while (state.offset < wasm.length) {
        const sectionId = wasm[state.offset];
        state.offset += 1;
        const sectionSize = readVarUint32(wasm, state);
        const sectionEnd = state.offset + sectionSize;
        if (sectionEnd > wasm.length) throw new Error("Invalid WebAssembly section size.");
        if (sectionId === 2) {
            const importState = { offset: state.offset };
            const importCount = readVarUint32(wasm, importState);
            for (let index = 0; index < importCount; index += 1) {
                skipName(wasm, importState);
                skipName(wasm, importState);
                const kind = wasm[importState.offset];
                importState.offset += 1;
                if (kind === 0) {
                    readVarUint32(wasm, importState);
                } else if (kind === 1) {
                    importState.offset += 1;
                    const flags = readVarUint32(wasm, importState);
                    readVarUint32(wasm, importState);
                    if (flags & 1) readVarUint32(wasm, importState);
                } else if (kind === 2) {
                    const flags = readVarUint32(wasm, importState);
                    if (flags & 4) throw new Error("DDS mobile WASM unexpectedly uses memory64.");
                    const minimumPages = readVarUint32(wasm, importState);
                    const maximumPages = flags & 1 ? readVarUint32(wasm, importState) : null;
                    return { minimumPages, maximumPages };
                } else if (kind === 3) {
                    importState.offset += 2;
                } else if (kind === 4) {
                    readVarUint32(wasm, importState);
                    readVarUint32(wasm, importState);
                } else {
                    throw new Error(`Unsupported WebAssembly import kind: ${kind}.`);
                }
                if (importState.offset > sectionEnd) throw new Error("Invalid WebAssembly import section.");
            }
            throw new Error("DDS WebAssembly does not import linear memory.");
        }
        state.offset = sectionEnd;
    }
    throw new Error("DDS WebAssembly import section is missing.");
};

const manifestUrl = new URL("../public/dds/manifest.json", import.meta.url);
const manifest = JSON.parse(readFileSync(manifestUrl, "utf8"));
verifyFiles(manifestUrl, manifest.files);

const mobileManifestUrl = new URL("../public/dds/mobile/manifest.json", import.meta.url);
const mobileManifest = JSON.parse(readFileSync(mobileManifestUrl, "utf8"));
if (mobileManifest.schema !== "bridge-dds-mobile-runtime/v1"
    || mobileManifest.profile !== "mobile"
    || mobileManifest.repository !== manifest.repository
    || mobileManifest.revision !== manifest.revision) {
    throw new Error("DDS mobile runtime provenance does not match the pinned desktop runtime.");
}
const expectedBuildOptions = {
    allowMemoryGrowth: true,
    initialMemoryBytes: 67108864,
    maximumMemoryBytes: 536870912,
    stackBytes: 8388608,
    pthreadPoolSize: 2,
};
for (const [key, expected] of Object.entries(expectedBuildOptions)) {
    if (mobileManifest.buildOptions?.[key] !== expected) {
        throw new Error(`Unexpected DDS mobile build option: ${key}.`);
    }
}
verifyFiles(mobileManifestUrl, mobileManifest.files);

const wasm = readFileSync(new URL("dds_web_wasm.wasm", mobileManifestUrl));
const memoryLimits = readMemoryLimits(wasm);
if (memoryLimits.minimumPages * 65536 !== mobileManifest.buildOptions.initialMemoryBytes) {
    throw new Error(`DDS mobile WASM minimum memory is ${memoryLimits.minimumPages * 65536} bytes, expected ${mobileManifest.buildOptions.initialMemoryBytes}.`);
}
if (mobileManifest.buildOptions.allowMemoryGrowth
    && (memoryLimits.maximumPages === null || memoryLimits.maximumPages <= memoryLimits.minimumPages)) {
    throw new Error("DDS mobile WASM does not declare a growable linear memory.");
}
const maximumMemoryPages = mobileManifest.buildOptions.maximumMemoryBytes / 65536;
if (!Number.isInteger(maximumMemoryPages) || memoryLimits.maximumPages < maximumMemoryPages) {
    throw new Error(`DDS mobile WASM maximum memory is ${memoryLimits.maximumPages * 65536} bytes, below its configured runtime cap of ${mobileManifest.buildOptions.maximumMemoryBytes}.`);
}
const loader = readFileSync(new URL("dds_web_wasm.js", mobileManifestUrl), "utf8");
if (!new RegExp(`\\bINITIAL_MEMORY\\s*=\\s*${mobileManifest.buildOptions.initialMemoryBytes}\\b`).test(loader)
    || !new RegExp(`"maximum"\\s*:\\s*${maximumMemoryPages}\\b`).test(loader)
    || !new RegExp(`var getHeapMax = \\(\\) =>[\\s\\S]*?\\n${mobileManifest.buildOptions.maximumMemoryBytes};`).test(loader)
    || !new RegExp(`\\bpthreadPoolSize\\s*=\\s*${mobileManifest.buildOptions.pthreadPoolSize}\\b`).test(loader)) {
    throw new Error("DDS mobile JavaScript loader does not enforce the memory and worker settings in its manifest.");
}
if (readFileSync(new URL("runtime-worker.js", mobileManifestUrl), "utf8")
    !== readFileSync(new URL("runtime-worker.js", manifestUrl), "utf8")) {
    throw new Error("DDS mobile worker wrapper does not match the pinned desktop wrapper.");
}

console.log(`Verified DDS desktop and mobile runtimes (64 MiB initial, 512 MiB maximum) at upstream revision ${manifest.revision}.`);
