#!/usr/bin/env node
/**
 * Invokes electron-builder with the default config, except on Linux hosts that
 * lack rpmbuild: electron-builder would fail after producing .deb/.AppImage.
 * CI and Fedora-style machines keep rpmbuild and still get .rpm from the base
 * electron-builder.yml targets list.
 *
 * A child config that `extends` the base file concatenates `linux.target`, so
 * the rpm entry survives. Copy the file and drop that line instead.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { precompressAssets } from "../../../scripts/precompress-web-assets.mjs";

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const defaultConfig = join(pkgRoot, "electron-builder.yml");
const require = createRequire(join(pkgRoot, "package.json"));
const electronBuilderCli = join(
  dirname(require.resolve("electron-builder/package.json")),
  "cli.js",
);

/** Only these flags: never inject --config (electron-builder treats default as "run"). */
const PASSTHROUGH_FLAGS_ONLY = new Set(["--help", "-h", "--version"]);

function normalizeUserArgs(argv) {
  if (argv[0] === "--") {
    return argv.slice(1);
  }
  return argv;
}

function shouldPassthroughWithoutConfig(userArgs) {
  return userArgs.length > 0 && userArgs.every((arg) => PASSTHROUGH_FLAGS_ONLY.has(arg));
}

function linuxHostLacksRpmbuild() {
  if (process.platform !== "linux") {
    return false;
  }
  // Do not use shell: true here — Node concatenates args unsafely and the exit
  // status is unreliable for `command -v`. `which` is sufficient for PATH lookup.
  const check = spawnSync("which", ["rpmbuild"], { stdio: "ignore" });
  return check.status !== 0;
}

function resolveConfigPath() {
  if (!linuxHostLacksRpmbuild()) {
    return defaultConfig;
  }
  const source = readFileSync(defaultConfig, "utf8");
  const withoutRpm = source.replace("\n    - rpm\n", "\n");
  if (withoutRpm === source) {
    console.error("[desktop] expected a linux rpm target in electron-builder.yml");
    process.exit(1);
  }
  const dir = mkdtempSync(join(tmpdir(), "paseo-electron-builder-"));
  const path = join(dir, "no-rpm.yml");
  writeFileSync(path, withoutRpm);
  return path;
}

const userArgs = normalizeUserArgs(process.argv.slice(2));
const configPath = shouldPassthroughWithoutConfig(userArgs) ? null : resolveConfigPath();
const childArgs = configPath ? ["--config", configPath, ...userArgs] : userArgs;

if (!existsSync(electronBuilderCli)) {
  console.error(`[desktop] electron-builder CLI not found at ${electronBuilderCli}`);
  process.exit(1);
}

// electron-builder.yml copies ../app/dist to resources/app-dist, which the bundled daemon serves
// to browsers on other devices, such as a phone over Tailscale. Without sidecars the main bundle
// goes out raw at about 35 MB; brotli brings it to about 6 MB. Quality 9 takes 2 s on that bundle
// against 41 s at the maximum, for a file 12% larger.
const appDist = resolve(pkgRoot, "..", "app", "dist");
if (configPath && existsSync(appDist)) {
  console.log("[desktop] precompressing app-dist for the daemon web UI");
  await precompressAssets(appDist, { brotliQuality: 9 });
}

const result = spawnSync(process.execPath, [electronBuilderCli, ...childArgs], {
  cwd: pkgRoot,
  stdio: "inherit",
  env: process.env,
});

process.exit(result.status ?? 1);
