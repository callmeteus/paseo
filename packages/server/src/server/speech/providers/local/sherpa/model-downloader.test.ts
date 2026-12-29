import { describe, expect, test } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  truncateSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";

import {
  ensureSherpaOnnxModel,
  extractTarArchive,
  getSherpaOnnxModelDir,
  isSherpaOnnxModelInstalled,
} from "./model-downloader.js";
import { getSherpaOnnxModelSpec } from "./model-catalog.js";

function makeTmpDir(): string {
  return mkdtempSync(path.join(tmpdir(), "paseo-speech-models-"));
}

const logger = pino({ level: "silent" });

// A real .tar.bz2 containing the files kokoro-en-v0_19 needs. Extraction must not
// rely on a `tar` or `bzip2` executable.
const BZ2_MODEL_ARCHIVE = Buffer.from(
  [
    "QlpoOTFBWSZTWWojJoYAARffgcuQwAP/8mFAUAD+799AIBAIKDABmAAY0NDQAZDQAAAAAxoaGgAyGgAAAAAikQajITKeKP0k0NPSZPNQT1PKeU7eN+PPlP+DtKh1BQCAYM4/pkCEXKKmBbstjaOUHB7hi0kKYDBrGoYwYqyDcCpAA3O6Imvs8GYzHifA+59B7dft2Jd45x6Z4w8vIGGUG8LAcIFHWOoGQKPB88ePqNgiXkDAQO4PFS4cp1H85pqSGH7jA0HEfccg5Kx4s2433DMdw3t47BqoM6DA45QsLhy02lJBUNJDlmMUvCgzkGgJzZ1k5jSwZDQay0oNCsZDUNhXvHvGQcBj2GBrGAcVsAgHkO4fDDn83WRHwegWDkeg8h/xeFo8ZD01no4lt9w88xPsMDrCx1Dpbq2QzrHQVSi7+jqDzz6h0uzrMfU0Ubx1A5hlmg7A+FY1UBrbRpd2B0jO35DkHu+oIH/F3JFOFCQaiMmhgA==",
  ].join(""),
  "base64",
);

describe("sherpa model downloader", () => {
  test("rejects an incorrect retained archive before extraction", async () => {
    const modelsDir = makeTmpDir();
    const spec = getSherpaOnnxModelSpec("piper-fr-siwis");
    const archive = path.join(
      modelsDir,
      ".downloads",
      path.basename(new URL(spec.archiveUrl).pathname),
    );
    try {
      mkdirSync(path.dirname(archive), { recursive: true });
      writeFileSync(archive, "tampered");
      await expect(ensureSherpaOnnxModel({ modelsDir, modelId: spec.id, logger })).rejects.toThrow(
        /size/i,
      );
      expect(existsSync(archive)).toBe(false);
      expect(existsSync(getSherpaOnnxModelDir(modelsDir, spec.id))).toBe(false);
    } finally {
      rmSync(modelsDir, { recursive: true, force: true });
    }
  });

  test("rejects tampered bytes of the expected size before extraction", async () => {
    const modelsDir = makeTmpDir();
    const spec = getSherpaOnnxModelSpec("piper-fr-siwis");
    const archive = path.join(
      modelsDir,
      ".downloads",
      path.basename(new URL(spec.archiveUrl).pathname),
    );
    try {
      mkdirSync(path.dirname(archive), { recursive: true });
      writeFileSync(archive, "tampered");
      truncateSync(archive, spec.downloadSizeBytes);
      await expect(ensureSherpaOnnxModel({ modelsDir, modelId: spec.id, logger })).rejects.toThrow(
        /sha256/i,
      );
      expect(existsSync(archive)).toBe(false);
      expect(existsSync(getSherpaOnnxModelDir(modelsDir, spec.id))).toBe(false);
    } finally {
      rmSync(modelsDir, { recursive: true, force: true });
    }
  });

  test("invalidates a partial legacy extraction when its cached archive is invalid", async () => {
    const root = makeTmpDir();
    const modelsDir = path.join(root, "models");
    const spec = getSherpaOnnxModelSpec("kokoro-en-v0_19");
    const sourceDir = path.join(root, "source", spec.extractedDir);
    const modelDir = getSherpaOnnxModelDir(modelsDir, spec.id);
    const archive = path.join(
      modelsDir,
      ".downloads",
      path.basename(new URL(spec.archiveUrl).pathname),
    );
    try {
      for (const dir of [sourceDir, modelDir]) {
        mkdirSync(path.join(dir, "espeak-ng-data"), { recursive: true });
        for (const filename of ["model.onnx", "voices.bin", "tokens.txt"]) {
          writeFileSync(path.join(dir, filename), "complete model data");
        }
      }
      mkdirSync(path.dirname(archive), { recursive: true });
      execFileSync("tar", ["cf", archive, "-C", path.dirname(sourceDir), spec.extractedDir]);
      writeFileSync(path.join(modelDir, "model.onnx"), "truncated");
      await expect(ensureSherpaOnnxModel({ modelsDir, modelId: spec.id, logger })).rejects.toThrow(
        /size/i,
      );
      expect(await isSherpaOnnxModelInstalled(modelsDir, spec.id)).toBe(false);
      expect(existsSync(modelDir)).toBe(false);
      expect(existsSync(archive)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("extracts a bzip2 archive without external tar or bzip2 tools", async () => {
    const root = makeTmpDir();
    try {
      const archive = path.join(root, "model.tar.bz2");
      writeFileSync(archive, BZ2_MODEL_ARCHIVE);
      const destDir = path.join(root, "out");
      await extractTarArchive(archive, destDir);
      expect(readFileSync(path.join(destDir, "kokoro-en-v0_19", "model.onnx"), "utf8")).toBe(
        "complete model data",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("getSherpaOnnxModelDir maps modelId to extractedDir", () => {
    const modelsDir = "/tmp/models";
    expect(getSherpaOnnxModelDir(modelsDir, "parakeet-tdt-0.6b-v2-int8")).toContain(
      "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
    );
    expect(getSherpaOnnxModelDir(modelsDir, "kokoro-en-v0_19")).toContain("kokoro-en-v0_19");
  });

  test("ensureSherpaOnnxModel succeeds without downloading when files exist", async () => {
    const modelsDir = makeTmpDir();
    const modelDir = getSherpaOnnxModelDir(modelsDir, "kokoro-en-v0_19");

    mkdirSync(path.join(modelDir, "espeak-ng-data"), { recursive: true });
    writeFileSync(path.join(modelDir, "model.onnx"), "x");
    writeFileSync(path.join(modelDir, "voices.bin"), "x");
    writeFileSync(path.join(modelDir, "tokens.txt"), "x");

    const out = await ensureSherpaOnnxModel({
      modelsDir,
      modelId: "kokoro-en-v0_19",
      logger,
    });

    expect(out).toBe(modelDir);
  });
});
