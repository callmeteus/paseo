import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertChannel,
  buildManifestFromExport,
  resolveOtaBranch,
  selectReleaseAssetsToDelete,
  updateContentsEqual,
  writeUpdateEnvelope,
} from "./publish-android-update.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DAY_MS = 24 * 60 * 60 * 1000;

function sha256Base64Url(bytes) {
  return createHash("sha256").update(bytes).digest("base64url");
}

function md5Hex(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

function writeFakeExport(distDir) {
  const bundleBytes = Buffer.from("fake-android-bundle");
  const assetBytes = Buffer.from("fake-png-bytes");
  const assetKey = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  mkdirSync(path.join(distDir, "assets"), { recursive: true });
  mkdirSync(path.join(distDir, "_expo/static/js/android"), { recursive: true });
  writeFileSync(path.join(distDir, "_expo/static/js/android/index.hbc"), bundleBytes);
  writeFileSync(path.join(distDir, "assets", assetKey), assetBytes);
  writeFileSync(
    path.join(distDir, "metadata.json"),
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        android: {
          bundle: "_expo/static/js/android/index.hbc",
          assets: [{ path: `assets/${assetKey}`, ext: "png" }],
        },
      },
    }),
  );
  return { bundleBytes, assetBytes, assetKey };
}

test("builds a protocol manifest from a fake export with hashes, keys, urls, and extensions", () => {
  const distDir = mkdtempSync(path.join(tmpdir(), "paseo-ota-export-"));
  try {
    const { bundleBytes, assetBytes, assetKey } = writeFakeExport(distDir);
    const bundleKey = md5Hex(bundleBytes);
    const { manifest, uploads } = buildManifestFromExport({
      distDir,
      runtimeVersion: "fp-test-runtime",
      expoClient: { name: "Paseo" },
      channel: "homolog",
      repo: "callmeteus/paseo",
      git: { commit: "a".repeat(40), commitShort: "aaaaaaa", branch: "develop" },
      publishedAt: "2026-12-29T00:00:00.000Z",
      id: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-12-29T00:00:00.000Z",
    });

    assert.equal(manifest.id, "11111111-1111-4111-8111-111111111111");
    assert.equal(manifest.runtimeVersion, "fp-test-runtime");
    assert.deepEqual(manifest.metadata, {});
    assert.equal(manifest.launchAsset.hash, sha256Base64Url(bundleBytes));
    assert.equal(manifest.launchAsset.key, bundleKey);
    assert.equal(manifest.launchAsset.contentType, "application/javascript");
    assert.equal(manifest.launchAsset.fileExtension, ".bundle");
    assert.equal(
      manifest.launchAsset.url,
      `https://github.com/callmeteus/paseo/releases/download/ota-android-homolog/bundle-${bundleKey}.hbc`,
    );
    assert.equal(manifest.assets.length, 1);
    assert.equal(manifest.assets[0].hash, sha256Base64Url(assetBytes));
    assert.equal(manifest.assets[0].key, assetKey);
    assert.equal(manifest.assets[0].contentType, "image/png");
    assert.equal(manifest.assets[0].fileExtension, ".png");
    assert.equal(
      manifest.assets[0].url,
      `https://github.com/callmeteus/paseo/releases/download/ota-android-homolog/${assetKey}.png`,
    );
    assert.equal(manifest.extra.expoClient.name, "Paseo");
    assert.deepEqual(manifest.extra.paseo, {
      channel: "homolog",
      commit: "a".repeat(40),
      commitShort: "aaaaaaa",
      branch: "develop",
      publishedAt: "2026-12-29T00:00:00.000Z",
    });
    assert.deepEqual(
      uploads.map((upload) => upload.releaseName).sort(),
      [`${assetKey}.png`, `bundle-${bundleKey}.hbc`].sort(),
    );
  } finally {
    rmSync(distDir, { recursive: true, force: true });
  }
});

test("signs the exact envelope manifest string written to disk", () => {
  const outDir = mkdtempSync(path.join(tmpdir(), "paseo-ota-sign-"));
  try {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
    const manifest = {
      id: "11111111-1111-4111-8111-111111111111",
      createdAt: "2026-12-29T00:00:00.000Z",
      runtimeVersion: "fp-test-runtime",
      launchAsset: {
        hash: "abc",
        key: "def",
        contentType: "application/javascript",
        fileExtension: ".bundle",
        url: "https://example.invalid/bundle",
      },
      assets: [],
      metadata: {},
      extra: {},
    };
    const written = writeUpdateEnvelope({
      outDir,
      manifest,
      privateKeyPem,
      keyId: "main",
    });
    const envelope = JSON.parse(readFileSync(written.envelopePath, "utf8"));
    const headerMatch = /^sig="([^"]+)", keyid="main"$/.exec(envelope.signature);
    assert.notEqual(headerMatch, null);
    const signature = Buffer.from(headerMatch[1], "base64");
    assert.equal(verify("RSA-SHA256", Buffer.from(envelope.manifest), publicKey, signature), true);
    assert.equal(envelope.manifest, JSON.stringify(manifest));
    assert.equal(JSON.parse(envelope.manifest).runtimeVersion, "fp-test-runtime");
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});

test("prune selection keeps referenced and recent assets and drops old unreferenced ones", () => {
  const now = Date.parse("2026-12-29T12:00:00.000Z");
  const currentManifest = {
    launchAsset: {
      url: "https://github.com/callmeteus/paseo/releases/download/ota-android-homolog/bundle-keep.hbc",
    },
    assets: [
      {
        url: "https://github.com/callmeteus/paseo/releases/download/ota-android-homolog/keep.png",
      },
    ],
  };
  const staleManifest = {
    launchAsset: {
      url: "https://github.com/callmeteus/paseo/releases/download/ota-android-homolog/bundle-stale.hbc",
    },
    assets: [],
  };
  const assets = [
    {
      name: "bundle-keep.hbc",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
    {
      name: "keep.png",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
    {
      name: "orphan-old.png",
      createdAt: "2026-12-27T00:00:00.000Z",
      updatedAt: "2026-12-27T00:00:00.000Z",
    },
    {
      name: "orphan-recent.png",
      createdAt: "2026-12-29T06:00:00.000Z",
      updatedAt: "2026-12-29T06:00:00.000Z",
    },
    {
      name: "bundle-stale.hbc",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
    {
      name: "update-current.json",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    },
    {
      name: "update-stale.json",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    },
  ];
  const deleted = selectReleaseAssetsToDelete({
    assets,
    manifestsByName: {
      "update-current.json": currentManifest,
      "update-stale.json": staleManifest,
    },
    now,
    assetMaxAgeMs: DAY_MS,
    manifestMaxAgeMs: 30 * DAY_MS,
  });
  assert.deepEqual(deleted.sort(), ["bundle-stale.hbc", "orphan-old.png", "update-stale.json"]);
});

test("treats manifests with the same launch and asset hashes as unchanged", () => {
  const current = {
    id: "11111111-1111-4111-8111-111111111111",
    createdAt: "2026-12-28T00:00:00.000Z",
    launchAsset: { hash: "launch-a" },
    assets: [{ hash: "asset-b" }, { hash: "asset-a" }],
  };
  const sameContent = {
    id: "22222222-2222-4222-8222-222222222222",
    createdAt: "2026-12-29T00:00:00.000Z",
    launchAsset: { hash: "launch-a" },
    assets: [{ hash: "asset-a" }, { hash: "asset-b" }],
  };
  const differentLaunch = {
    ...sameContent,
    launchAsset: { hash: "launch-b" },
  };
  const differentAssets = {
    ...sameContent,
    assets: [{ hash: "asset-a" }, { hash: "asset-c" }],
  };
  assert.equal(updateContentsEqual(current, sameContent), true);
  assert.equal(updateContentsEqual(current, differentLaunch), false);
  assert.equal(updateContentsEqual(current, differentAssets), false);
});

test("prefers PASEO_OTA_BRANCH over a detached HEAD ref name", () => {
  assert.equal(
    resolveOtaBranch({
      abbreviated: "HEAD",
      env: { PASEO_OTA_BRANCH: "abc123def", GITHUB_REF_NAME: "android-ota" },
    }),
    "abc123def",
  );
});

test("rejects an invalid channel", () => {
  assert.throws(() => assertChannel("beta", ["stable", "nightly", "homolog"]), /channel/i);
  const result = spawnSync(
    process.execPath,
    [
      path.join(repoRoot, "scripts/ota/publish-android-update.mjs"),
      "--channel",
      "beta",
      "--dry-run",
    ],
    { encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(`${result.stderr}${result.stdout}`, /channel/i);
});
