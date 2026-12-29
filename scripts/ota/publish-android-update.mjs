import { spawnSync } from "node:child_process";
import { createHash, randomUUID, sign } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { androidReleaseEnv } from "../android-release-env.mjs";
import { isMainModule } from "../is-main-module.mjs";

const require = createRequire(import.meta.url);
const DEFAULT_REPO = "callmeteus/paseo";
const DEFAULT_OUT = "artifacts/ota-android";
const DAY_MS = 24 * 60 * 60 * 1000;
const MANIFEST_MAX_AGE_MS = 30 * DAY_MS;
const CONTENT_TYPES = {
  bmp: "image/bmp",
  css: "text/css",
  gif: "image/gif",
  htm: "text/html",
  html: "text/html",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "application/javascript",
  json: "application/json",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  otf: "font/otf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  txt: "text/plain",
  wav: "audio/wav",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  xml: "application/xml",
};

export function sha256Base64Url(bytes) {
  return createHash("sha256").update(bytes).digest("base64url");
}

export function md5Hex(bytes) {
  return createHash("md5").update(bytes).digest("hex");
}

export function contentTypeFromExt(ext) {
  const normalized = ext.startsWith(".") ? ext.slice(1) : ext;
  return CONTENT_TYPES[normalized] ?? "application/octet-stream";
}

export function assertChannel(channel, channels) {
  if (!channels.includes(channel)) {
    throw new Error(
      `Invalid channel ${JSON.stringify(channel)}. Use one of: ${channels.join(", ")}.`,
    );
  }
}

export function releaseTag(channel) {
  return `ota-android-${channel}`;
}

export function releaseDownloadUrl(repo, channel, assetName) {
  return `https://github.com/${repo}/releases/download/${releaseTag(channel)}/${assetName}`;
}

export function launchAssetReleaseName(bundleKey, bundlePath) {
  const extension = path.extname(bundlePath) || ".bundle";
  return `bundle-${bundleKey}${extension}`;
}

export function assetReleaseName(assetKey, ext) {
  const normalized = ext.startsWith(".") ? ext.slice(1) : ext;
  return `${assetKey}.${normalized}`;
}

export function serializeManifest(manifest) {
  return Buffer.from(JSON.stringify(manifest));
}

export function signManifestBytes(manifestBytes, privateKeyPem, keyId) {
  const signature = sign("RSA-SHA256", manifestBytes, privateKeyPem).toString("base64");
  return `sig="${signature}", keyid="${keyId}"`;
}

export function parseRuntimeVersionOutput(stdout) {
  const lines = stdout
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const payload = lines.at(-1);
  if (!payload) {
    throw new Error("expo-updates runtimeversion:resolve produced no output.");
  }
  const parsed = JSON.parse(payload);
  if (typeof parsed.runtimeVersion !== "string" || parsed.runtimeVersion.length === 0) {
    throw new Error(`expo-updates runtimeversion:resolve returned no runtimeVersion: ${payload}`);
  }
  return parsed.runtimeVersion;
}

export function referencedAssetNames(manifest) {
  const names = new Set();
  const urls = [manifest.launchAsset?.url, ...(manifest.assets ?? []).map((asset) => asset.url)];
  for (const url of urls) {
    if (typeof url !== "string" || url.length === 0) continue;
    names.add(path.posix.basename(new URL(url).pathname));
  }
  return names;
}

function assetTimestamp(asset) {
  return Date.parse(asset.updatedAt ?? asset.createdAt);
}

function isUpdateEnvelope(name) {
  return /^update-.+\.json$/.test(name);
}

function updateRuntimeVersion(name) {
  const match = /^update-(.+)\.json$/.exec(name);
  return match?.[1] ?? null;
}

export function parseUpdateEnvelope(envelope) {
  if (typeof envelope?.manifest !== "string" || envelope.manifest.length === 0) {
    throw new Error("OTA envelope is missing the manifest string.");
  }
  return JSON.parse(envelope.manifest);
}

function assetHashSet(manifest) {
  return new Set((manifest.assets ?? []).map((asset) => asset.hash));
}

export function updateContentsEqual(current, next) {
  if (current?.launchAsset?.hash !== next?.launchAsset?.hash) return false;
  const currentHashes = assetHashSet(current);
  const nextHashes = assetHashSet(next);
  if (currentHashes.size !== nextHashes.size) return false;
  for (const hash of nextHashes) {
    if (!currentHashes.has(hash)) return false;
  }
  return true;
}

export function resolveOtaBranch({ abbreviated, env = process.env }) {
  if (typeof env.PASEO_OTA_BRANCH === "string" && env.PASEO_OTA_BRANCH.length > 0) {
    return env.PASEO_OTA_BRANCH;
  }
  if (abbreviated === "HEAD") {
    return env.GITHUB_REF_NAME || env.GITHUB_HEAD_REF || "HEAD";
  }
  return abbreviated;
}

export function selectReleaseAssetsToDelete({
  assets,
  manifestsByName,
  now,
  assetMaxAgeMs = DAY_MS,
  manifestMaxAgeMs = MANIFEST_MAX_AGE_MS,
}) {
  const staleRuntimes = new Set();
  for (const asset of assets) {
    if (!isUpdateEnvelope(asset.name)) continue;
    if (now - assetTimestamp(asset) > manifestMaxAgeMs) {
      staleRuntimes.add(updateRuntimeVersion(asset.name));
    }
  }

  const remainingManifests = [];
  for (const [name, manifest] of Object.entries(manifestsByName)) {
    const runtimeVersion = updateRuntimeVersion(name);
    if (runtimeVersion && staleRuntimes.has(runtimeVersion)) continue;
    remainingManifests.push(manifest);
  }

  const referenced = new Set();
  for (const manifest of remainingManifests) {
    for (const name of referencedAssetNames(manifest)) referenced.add(name);
  }

  const deleted = [];
  for (const asset of assets) {
    const runtimeVersion = updateRuntimeVersion(asset.name);
    if (runtimeVersion && staleRuntimes.has(runtimeVersion)) {
      deleted.push(asset.name);
      continue;
    }
    if (isUpdateEnvelope(asset.name)) continue;
    if (referenced.has(asset.name)) continue;
    if (now - Date.parse(asset.createdAt) > assetMaxAgeMs) deleted.push(asset.name);
  }
  return deleted;
}

function readExportMetadata(distDir) {
  const metadataPath = path.join(distDir, "metadata.json");
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
  const android = metadata.fileMetadata?.android;
  if (!android?.bundle) {
    throw new Error(`${metadataPath} is missing fileMetadata.android.bundle.`);
  }
  return android;
}

export function buildManifestFromExport({
  distDir,
  runtimeVersion,
  expoClient,
  channel,
  repo,
  git,
  publishedAt,
  id = randomUUID(),
  createdAt = new Date().toISOString(),
}) {
  const android = readExportMetadata(distDir);
  const bundlePath = path.join(distDir, android.bundle);
  const bundleBytes = readFileSync(bundlePath);
  const bundleKey = md5Hex(bundleBytes);
  const bundleReleaseName = launchAssetReleaseName(bundleKey, android.bundle);
  const uploads = [
    {
      localPath: bundlePath,
      releaseName: bundleReleaseName,
    },
  ];

  const assets = (android.assets ?? []).map((asset) => {
    const localPath = path.join(distDir, asset.path);
    const bytes = readFileSync(localPath);
    const key = path.basename(asset.path);
    const releaseName = assetReleaseName(key, asset.ext);
    uploads.push({ localPath, releaseName });
    return {
      hash: sha256Base64Url(bytes),
      key,
      contentType: contentTypeFromExt(asset.ext),
      fileExtension: `.${asset.ext.replace(/^\./, "")}`,
      url: releaseDownloadUrl(repo, channel, releaseName),
    };
  });

  const manifest = {
    id,
    createdAt,
    runtimeVersion,
    launchAsset: {
      hash: sha256Base64Url(bundleBytes),
      key: bundleKey,
      contentType: "application/javascript",
      fileExtension: ".bundle",
      url: releaseDownloadUrl(repo, channel, bundleReleaseName),
    },
    assets,
    metadata: {},
    extra: {
      expoClient,
      paseo: {
        channel,
        commit: git.commit,
        commitShort: git.commitShort,
        branch: git.branch,
        publishedAt,
      },
    },
  };

  return { manifest, uploads };
}

export function buildUpdateEnvelope({ manifest, privateKeyPem, keyId }) {
  const manifestString = serializeManifest(manifest).toString("utf8");
  const signature = privateKeyPem
    ? signManifestBytes(Buffer.from(manifestString, "utf8"), privateKeyPem, keyId)
    : "";
  return { manifest: manifestString, signature };
}

export function writeUpdateEnvelope({ outDir, manifest, privateKeyPem, keyId }) {
  mkdirSync(outDir, { recursive: true });
  const envelope = buildUpdateEnvelope({ manifest, privateKeyPem, keyId });
  const envelopePath = path.join(outDir, `update-${manifest.runtimeVersion}.json`);
  writeFileSync(envelopePath, `${JSON.stringify(envelope)}\n`);
  return { envelopePath, envelope };
}

export function parsePublishArgs(argv) {
  const options = {
    channel: "",
    repo: process.env.GH_REPO || DEFAULT_REPO,
    out: DEFAULT_OUT,
    dryRun: false,
    skipAppDeps: false,
    signingKeyPath: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--channel") {
      options.channel = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--repo") {
      options.repo = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--out") {
      options.out = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--signing-key") {
      options.signingKeyPath = argv[index + 1] ?? "";
      index += 1;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--skip-app-deps") {
      options.skipAppDeps = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function usage() {
  return [
    "Usage: node scripts/ota/publish-android-update.mjs --channel <stable|nightly|homolog>",
    "  [--repo callmeteus/paseo] [--out artifacts/ota-android] [--dry-run]",
    "  [--skip-app-deps] [--signing-key <path>]",
  ].join("\n");
}

function loadOtaConfig() {
  return require("../../packages/app/ota-config.js");
}

function resolveSigningKeyPem({ signingKeyPath, dryRun }) {
  if (signingKeyPath) {
    return readFileSync(signingKeyPath, "utf8");
  }
  const fromEnv = process.env.PASEO_OTA_SIGNING_KEY;
  if (typeof fromEnv === "string" && fromEnv.trim().length > 0) {
    return fromEnv;
  }
  if (dryRun) return "";
  throw new Error(
    "Missing OTA signing key. Set PASEO_OTA_SIGNING_KEY or pass --signing-key <path>.",
  );
}

function run(command, args, { cwd, env, encoding } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    encoding,
    stdio: encoding ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = encoding ? `${result.stderr ?? ""}${result.stdout ?? ""}`.trim() : "";
    throw new Error(
      `${command} ${args.join(" ")} failed with exit code ${result.status}${detail ? `: ${detail}` : ""}`,
    );
  }
  return result.stdout ?? "";
}

function gitOutput(root, args) {
  return run("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function readGitInfo(root) {
  const commit = gitOutput(root, ["rev-parse", "HEAD"]);
  const commitShort = gitOutput(root, ["rev-parse", "--short", "HEAD"]);
  const abbreviated = gitOutput(root, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return { commit, commitShort, branch: resolveOtaBranch({ abbreviated }) };
}

function gh(args, { encoding } = {}) {
  return run("gh", args, { encoding });
}

function releaseExists(repo, tag) {
  const result = spawnSync("gh", ["api", `repos/${repo}/releases/tags/${tag}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.status === 0) return true;
  if (String(result.stderr).includes("HTTP 404")) return false;
  throw new Error(`gh api releases/tags/${tag} failed: ${result.stderr || result.stdout}`);
}

function ensureRelease(repo, channel) {
  const tag = releaseTag(channel);
  if (releaseExists(repo, tag)) return tag;
  gh([
    "release",
    "create",
    tag,
    "--repo",
    repo,
    "--prerelease",
    "--title",
    `Paseo OTA android ${channel}`,
    "--notes",
    "Machine-managed Android OTA assets. Do not edit by hand.",
  ]);
  return tag;
}

function listReleaseAssets(repo, tag) {
  const raw = gh(["api", `repos/${repo}/releases/tags/${tag}`, "--jq", ".assets"], {
    encoding: "utf8",
  });
  return JSON.parse(raw).map((asset) => ({
    id: asset.id,
    name: asset.name,
    createdAt: asset.created_at,
    updatedAt: asset.updated_at,
  }));
}

function stageUploads(outDir, uploads) {
  const uploadDir = path.join(outDir, "upload");
  mkdirSync(uploadDir, { recursive: true });
  return uploads.map((upload) => {
    const stagedPath = path.join(uploadDir, upload.releaseName);
    copyFileSync(upload.localPath, stagedPath);
    return { ...upload, stagedPath };
  });
}

function uploadMissingAssets(repo, tag, stagedUploads, existingNames) {
  for (const upload of stagedUploads) {
    if (existingNames.has(upload.releaseName)) {
      console.log(`Skipping existing asset ${upload.releaseName}`);
      continue;
    }
    gh(["release", "upload", tag, upload.stagedPath, "--repo", repo]);
  }
}

function uploadUpdateEnvelope(repo, tag, envelopePath) {
  gh(["release", "upload", tag, envelopePath, "--clobber", "--repo", repo]);
}

function downloadUpdateManifest(repo, tag, assetName, directory) {
  gh([
    "release",
    "download",
    tag,
    "--repo",
    repo,
    "--pattern",
    assetName,
    "--dir",
    directory,
    "--clobber",
  ]);
  return parseUpdateEnvelope(JSON.parse(readFileSync(path.join(directory, assetName), "utf8")));
}

function pruneRelease(repo, tag) {
  const assets = listReleaseAssets(repo, tag);
  const downloadDir = mkdtempSync(path.join(tmpdir(), "paseo-ota-prune-"));
  try {
    const manifestsByName = {};
    for (const asset of assets) {
      if (!isUpdateEnvelope(asset.name)) continue;
      manifestsByName[asset.name] = downloadUpdateManifest(repo, tag, asset.name, downloadDir);
    }
    const deleted = selectReleaseAssetsToDelete({
      assets,
      manifestsByName,
      now: Date.now(),
    });
    const byName = new Map(assets.map((asset) => [asset.name, asset]));
    for (const name of deleted) {
      const asset = byName.get(name);
      if (!asset) continue;
      console.log(`Deleting stale release asset ${name}`);
      gh(["api", "--method", "DELETE", `repos/${repo}/releases/assets/${asset.id}`]);
    }
  } finally {
    rmSync(downloadDir, { recursive: true, force: true });
  }
}

function publish({ root, options, otaConfig, env }) {
  const appDir = path.join(root, "packages/app");
  const outDir = path.resolve(root, options.out);
  mkdirSync(outDir, { recursive: true });

  if (!options.skipAppDeps) {
    run("npm", ["run", "build:app-deps"], { cwd: root, env });
  }

  const runtimeVersion = parseRuntimeVersionOutput(
    run("npx", ["expo-updates", "runtimeversion:resolve", "--platform", "android"], {
      cwd: appDir,
      env,
      encoding: "utf8",
    }),
  );

  const distDir = path.join(outDir, "dist");
  rmSync(distDir, { recursive: true, force: true });
  run("npx", ["expo", "export", "--platform", "android", "--output-dir", distDir], {
    cwd: appDir,
    env,
  });

  const expoClient = JSON.parse(
    run("npx", ["expo", "config", "--type", "public", "--json"], {
      cwd: appDir,
      env,
      encoding: "utf8",
    }),
  );

  const publishedAt = new Date().toISOString();
  const { manifest, uploads } = buildManifestFromExport({
    distDir,
    runtimeVersion,
    expoClient,
    channel: options.channel,
    repo: options.repo,
    git: readGitInfo(root),
    publishedAt,
  });

  const privateKeyPem = resolveSigningKeyPem(options);
  if (!options.dryRun && !privateKeyPem) {
    throw new Error("Signing is required unless --dry-run is set.");
  }
  const written = writeUpdateEnvelope({
    outDir,
    manifest,
    privateKeyPem,
    keyId: otaConfig.codeSigningKeyId,
  });
  console.log(`Wrote ${written.envelopePath}`);

  if (options.dryRun) {
    console.log("Dry run: skipped GitHub release upload and prune.");
    return;
  }

  if (!written.envelope.signature) {
    throw new Error("Signed update envelope is required before upload.");
  }

  const tag = ensureRelease(options.repo, options.channel);
  const existingAssets = listReleaseAssets(options.repo, tag);
  const envelopeName = path.basename(written.envelopePath);
  const currentManifest = downloadCurrentManifest(options.repo, tag, envelopeName, existingAssets);
  if (currentManifest && updateContentsEqual(currentManifest, manifest)) {
    console.log("unchanged, skipping");
    pruneRelease(options.repo, tag);
    return;
  }

  const existingNames = new Set(existingAssets.map((asset) => asset.name));
  const stagedUploads = stageUploads(outDir, uploads);
  uploadMissingAssets(options.repo, tag, stagedUploads, existingNames);
  uploadUpdateEnvelope(options.repo, tag, written.envelopePath);
  pruneRelease(options.repo, tag);
  console.log(`Published ${releaseDownloadUrl(options.repo, options.channel, envelopeName)}`);
}

function downloadCurrentManifest(repo, tag, envelopeName, existingAssets) {
  if (!existingAssets.some((asset) => asset.name === envelopeName)) return null;
  const downloadDir = mkdtempSync(path.join(tmpdir(), "paseo-ota-current-"));
  try {
    return downloadUpdateManifest(repo, tag, envelopeName, downloadDir);
  } finally {
    rmSync(downloadDir, { recursive: true, force: true });
  }
}

function main(argv) {
  const options = parsePublishArgs(argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  const otaConfig = loadOtaConfig();
  if (!options.channel) {
    throw new Error(`Missing --channel.\n${usage()}`);
  }
  assertChannel(options.channel, otaConfig.channels);
  if (!options.repo) {
    throw new Error("Missing --repo.");
  }
  if (!options.out) {
    throw new Error("Missing --out.");
  }
  if (!otaConfig.updateUrl && !options.dryRun) {
    throw new Error(
      "OTA is off because packages/app/ota-config.js updateUrl is empty. Refusing to publish.",
    );
  }

  const root = fileURLToPath(new URL("../..", import.meta.url));
  const env = androidReleaseEnv({ root });
  publish({ root, options, otaConfig, env });
}

if (isMainModule(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
