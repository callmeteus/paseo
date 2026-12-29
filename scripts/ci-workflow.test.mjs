import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative as relativePath } from "node:path";
import test from "node:test";

import { PUBLISH_WORKSPACES } from "./publish-release-packages.mjs";

const repoRoot = new URL("../", import.meta.url);
const forgejoWorkflows = new URL(".forgejo/workflows/", repoRoot);
const filtersPath = new URL(".github/ci-paths.yml", repoRoot);
const dockerfilePath = new URL("docker/base/Dockerfile", repoRoot);
const desktopPackagePath = new URL("packages/desktop/package.json", repoRoot);
const serverTsconfigPath = new URL("packages/server/tsconfig.server.json", repoRoot);

function workflow(name) {
  return readFileSync(new URL(name, forgejoWorkflows), "utf8");
}

function filesUnder(relativeDirectory, predicate) {
  const directory = new URL(`${relativeDirectory}/`, repoRoot);
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      [relativeDirectory, relativePath(directory.pathname, entry.parentPath), entry.name]
        .filter(Boolean)
        .join("/")
        .replaceAll("\\", "/"),
    )
    .filter(predicate)
    .sort();
}

function loadFilters(path) {
  const filters = {};
  let currentFilter;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const filterMatch = /^([a-z_]+):\s*$/.exec(line);
    if (filterMatch) {
      currentFilter = filterMatch[1];
      filters[currentFilter] = [];
      continue;
    }
    const patternMatch = /^  - "([^"]+)"\s*$/.exec(line);
    if (currentFilter && patternMatch) filters[currentFilter].push(patternMatch[1]);
  }
  return filters;
}

function jobBlocks(source) {
  const jobs = new Map();
  let currentJob;

  for (const line of (source.split("\njobs:\n")[1] ?? source).split("\n")) {
    const jobMatch = /^  ([a-z0-9_-]+):\s*$/.exec(line);
    if (jobMatch) {
      currentJob = jobMatch[1];
      jobs.set(currentJob, []);
      continue;
    }
    if (currentJob) jobs.get(currentJob).push(line);
  }
  return jobs;
}

test("every Forgejo workflow is dispatchable and uses the Linux runner", () => {
  const files = readdirSync(forgejoWorkflows).filter((name) => name.endsWith(".yml"));
  assert.ok(files.length > 0);
  for (const name of files) {
    const source = workflow(name);
    assert.match(source, /^name: /m, `${name} has a name`);
    assert.match(source, /^on:\n/m, `${name} has triggers`);
    assert.match(source, /workflow_dispatch:/, `${name} is manually dispatchable`);
    assert.doesNotMatch(
      source,
      /runs-on: (ubuntu-|windows-|macos-|macos-)/,
      `${name} uses the docker runner`,
    );
    assert.doesNotMatch(source, /permissions:/, `${name} has no GitHub-only permissions block`);
    assert.doesNotMatch(source, /actions\/setup-node/, `${name} relies on the runner image's Node`);
  }
});

test("GitHub Actions workflows stay removed", () => {
  assert.deepEqual(
    filesUnder(".github/workflows", (path) => /\.ya?ml$/.test(path)),
    [],
  );
  assert.equal(existsSync(new URL(".github/workflows/nix-update-hash.yml", repoRoot)), false);
});

test("nightly builds desktop and APK from develop and publishes a rolling release", () => {
  const source = workflow("nightly.yml");
  assert.match(source, /^\s+schedule:/m);
  assert.match(source, /cron:/);
  assert.match(source, /ref: develop/);
  assert.match(source, /npm run build:desktop/);
  assert.match(source, /npm run build:apk:arm64/);
  assert.match(source, /mingc\/android-build-box/);
  assert.match(source, /gh release delete/);
  assert.match(source, /gh release create/);
  assert.match(source, /--prerelease/);
});

test("GitHub access uses the gti-ci App, never a personal PAT", () => {
  const files = readdirSync(forgejoWorkflows).filter((name) => name.endsWith(".yml"));
  for (const name of files) {
    const source = workflow(name);
    assert.doesNotMatch(source, /secrets\.GITHUB_TOKEN/, `${name} uses the App token`);
    assert.doesNotMatch(source, /secrets\.GH_TOKEN/, `${name} does not use a PAT`);
    assert.doesNotMatch(source, /EXPO_TOKEN|secrets\.EXPO_TOKEN/, `${name} does not use Expo/EAS`);
    if (source.includes("steps.app-token.outputs.token")) {
      assert.match(source, /actions\/create-github-app-token/, `${name} generates the App token`);
      assert.match(source, /secrets\.GTI_CI_APP_ID/);
      assert.match(source, /secrets\.GTI_CI_APP_PRIVATE_KEY/);
    }
  }
  assert.match(workflow("desktop-release.yml"), /actions\/create-github-app-token/);
  assert.match(workflow("nightly.yml"), /actions\/create-github-app-token/);
  assert.match(workflow("android-ota.yml"), /actions\/create-github-app-token/);
  assert.match(
    workflow("android-ota.yml"),
    /GH_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}/,
  );
});

test("android OTA publishes nightly from develop on the daily schedule", () => {
  const source = workflow("android-ota.yml");
  assert.match(source, /^\s+schedule:/m);
  assert.match(source, /cron: "0 2 \* \* \*"/);
  assert.match(source, /channel=nightly/);
  assert.match(source, /ref=develop/);
  assert.match(source, /publish-android-update\.mjs --channel "\$CHANNEL"/);
  assert.match(source, /INPUT_CHANNEL: \$\{\{ inputs\.channel \}\}/);
  assert.match(source, /INPUT_REF: \$\{\{ inputs\.ref \}\}/);
  assert.match(source, /EVENT_NAME: \$\{\{ github\.event_name \}\}/);
  assert.match(source, /stable\|nightly\|homolog/);
  assert.match(source, /case "\$INPUT_CHANNEL"/);
  assert.doesNotMatch(source, /channel="\$\{\{/);
  assert.match(source, /PASEO_OTA_SIGNING_KEY: \$\{\{ secrets\.PASEO_OTA_SIGNING_KEY \}\}/);
  assert.match(source, /PASEO_OTA_BRANCH: \$\{\{ steps\.target\.outputs\.ref \}\}/);
  assert.doesNotMatch(source, /PASEO_OTA_URL/);
  assert.match(source, /cancel-in-progress: false/);
});

test("published npm packages declare and ship the repository license", () => {
  const rootManifest = JSON.parse(readFileSync(new URL("package.json", repoRoot), "utf8"));
  assert.match(rootManifest.scripts["release:publish"], /scripts\/publish-release-packages\.mjs/);
  assert.match(rootManifest.scripts["release:ship"], /^npm run release:push$/);
  assert.match(rootManifest.scripts["release:ship:beta"], /^npm run release:push$/);
  const workspaceArgs = PUBLISH_WORKSPACES.map((workspace) => `--workspace=${workspace}`);
  const packed = JSON.parse(
    execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--json", ...workspaceArgs], {
      cwd: repoRoot,
      encoding: "utf8",
    }),
  );
  const manifests = new Map(
    rootManifest.workspaces.map((workspace) => {
      const directory = new URL(`${workspace}/`, repoRoot);
      const manifest = JSON.parse(readFileSync(new URL("package.json", directory), "utf8"));
      return [manifest.name, { directory, manifest }];
    }),
  );
  const licenses = packed.map(({ name, files }) => ({
    name,
    license: manifests.get(name).manifest.license,
    files: files.filter((file) => file.path === "LICENSE").map((file) => file.path),
  }));
  assert.deepEqual(
    licenses,
    PUBLISH_WORKSPACES.map((workspace) => ({
      name: workspace,
      license: "Apache-2.0",
      files: ["LICENSE"],
    })),
  );
  const repositoryLicense = readFileSync(new URL("LICENSE", repoRoot), "utf8");
  for (const { name } of packed) {
    const { directory } = manifests.get(name);
    assert.equal(readFileSync(new URL("LICENSE", directory), "utf8"), repositoryLicense, name);
  }
});

test("CI contracts stay with the GitHub source of truth", () => {
  const filters = loadFilters(filtersPath);
  assert.ok(filters.routing.includes(".github/ci-paths.yml"));
  assert.ok(filters.ci.includes(".github/workflows/ci.yml") === false);
  assert.ok(filters.ci.includes(".forgejo/workflows/ci.yml"));
  assert.ok(Object.keys(filters).length > 0);
});

test("cross-package invariants live in the suite that owns them", () => {
  const cliTests = filesUnder("packages/cli", (path) => path.endsWith(".test.ts"));
  assert.ok(cliTests.length > 0);
  for (const path of cliTests) {
    assert.doesNotMatch(
      readFileSync(new URL(path, repoRoot), "utf8"),
      /server\/src\/server\/test-utils/,
    );
  }
  const protocolWireCompatibility = new URL(
    "packages/protocol/src/messages.wire-compat.test.ts",
    repoRoot,
  );
  assert.match(readFileSync(protocolWireCompatibility, "utf8"), /wire schema compatibility/);
});

test("server builds exclude test utilities at every domain depth", () => {
  const tsconfig = JSON.parse(readFileSync(serverTsconfigPath, "utf8"));
  assert.ok(tsconfig.exclude.includes("src/server/**/test-utils/**"));
  assert.ok(!tsconfig.exclude.includes("src/server/test-utils/**"));
});

test("browser and desktop tests have exclusive, directory-owned suites", () => {
  const browserSpecs = filesUnder("packages/app/e2e", (path) => path.endsWith(".spec.ts"));
  const desktopSpecs = filesUnder("packages/desktop/e2e", (path) => path.endsWith(".spec.ts"));

  assert.ok(browserSpecs.length > 0);
  assert.ok(desktopSpecs.length > 0);
  assert.ok(browserSpecs.every((path) => path.startsWith("packages/app/e2e/browser/")));
  assert.ok(desktopSpecs.every((path) => path.startsWith("packages/desktop/e2e/")));

  const desktopPackage = JSON.parse(readFileSync(desktopPackagePath, "utf8"));
  assert.match(desktopPackage.scripts.test, /--exclude ["']e2e\/\*\*["']/);

  for (const path of browserSpecs) {
    assert.doesNotMatch(
      readFileSync(new URL(path, repoRoot), "utf8"),
      /paseoDesktop|injectDesktopBridge/,
    );
  }
});

test("Docker image installs the daemon closure traced from the lockfile tree", () => {
  const dockerfile = readFileSync(dockerfilePath, "utf8").replace(/\\\n/g, " ");
  const stages = dockerfile.split(/^FROM /m).slice(1);
  const finalStage = stages.at(-1);

  assert.doesNotMatch(dockerfile, /npm install\b/, "no install resolves dependencies afresh");
  assert.doesNotMatch(dockerfile, /npm pack\b|paseo-packs/, "no workspace tarballs");
  assert.match(dockerfile, /^RUN .*\bnpm ci\b/m, "dependencies come from package-lock.json");
  assert.match(
    dockerfile,
    /scripts\/trace-daemon\.mjs/,
    "the closure is traced like the Nix package",
  );
  const closureStage = stages.find((stage) => /\bAS closure\b/.test(stage.split("\n", 1)[0]));
  assert.ok(closureStage, "a closure stage assembles the runtime tree");
  assert.doesNotMatch(
    closureStage.split("\n", 1)[0],
    /--platform=\$BUILDPLATFORM/,
    "native packages resolve for the target architecture",
  );
  assert.doesNotMatch(finalStage, /\bnpm\b/, "the final stage never talks to the npm registry");
  assert.match(finalStage, /COPY --from=\S+ \/opt\/paseo \/opt\/paseo/);
  assert.match(finalStage, /\/usr\/local\/bin\/paseo\b/, "paseo is on PATH");
});

test("stable iOS releases upload once and distribute to external testers before App Store review", () => {
  const source = readFileSync(
    new URL("packages/app/.eas/workflows/release-mobile.yml", repoRoot),
    "utf8",
  );
  const jobs = jobBlocks(source);
  const uploads = [...jobs.entries()].filter(
    ([, lines]) =>
      lines.some((line) => /^    type: (submit|testflight)$/.test(line)) &&
      lines.some((line) => line.includes("needs.build_ios.outputs.build_id")),
  );
  assert.equal(uploads.length, 1, "the iOS binary must be uploaded exactly once");
  const [distributionId, distributionLines] = uploads[0];
  const distribution = distributionLines.join("\n");
  assert.match(distribution, /^    type: testflight$/m);
  assert.match(distribution, /external_groups:\s*\n\s+- Paseo Beta/);
  assert.match(distribution, /^      submit_beta_review: true$/m);
  assert.match(distribution, /^      wait_processing_timeout_seconds: 3600$/m);

  const review = jobs.get("submit_ios_for_review").join("\n");
  assert.match(review, new RegExp(`needs: \\[build_ios, ${distributionId}\\]`));
  assert.match(review, /APP_VERSION="\$\{\{ needs\.build_ios\.outputs\.app_version \}\}"/);
  assert.match(
    review,
    /APP_BUILD_VERSION="\$\{\{ needs\.build_ios\.outputs\.app_build_version \}\}"/,
  );
  assert.match(review, /REPLACE_IN_REVIEW="false"/);
  assert.match(review, /bundle exec fastlane ios submit_review/);
});

test("iOS App Store review queue EAS workflows stay wired", () => {
  const resubmit = readFileSync(
    new URL("packages/app/.eas/workflows/resubmit-ios-review.yml", repoRoot),
    "utf8",
  );
  assert.match(
    resubmit,
    /replace_in_review:\s*\n\s+type: boolean\s*\n\s+required: false\s*\n\s+default: false/,
  );
  assert.match(resubmit, /export REPLACE_IN_REVIEW="\$\{\{ inputs\.replace_in_review \}\}"/);
  assert.match(resubmit, /bundle exec fastlane ios submit_review/);

  const status = readFileSync(
    new URL("packages/app/.eas/workflows/ios-review-status.yml", repoRoot),
    "utf8",
  );
  assert.match(status, /^  workflow_dispatch: \{\}$/m);
  assert.match(status, /bundle exec fastlane ios review_status/);

  const cancel = readFileSync(
    new URL("packages/app/.eas/workflows/cancel-ios-review.yml", repoRoot),
    "utf8",
  );
  assert.match(cancel, /expected_version:\s*\n\s+type: string\s*\n\s+required: false/);
  assert.match(cancel, /export EXPECTED_VERSION="\$\{\{ inputs\.expected_version \}\}"/);
  assert.match(cancel, /bundle exec fastlane ios cancel_review/);
});

test("Nix desktop packaging resolves the workspace-local builder", () => {
  const source = readFileSync(new URL("nix/desktop-package.nix", repoRoot), "utf8");
  const invocation = source.match(/^\s+([^\n]*electron-builder) \\\n/m)?.[1];
  assert.ok(invocation, "Nix invokes the desktop packaging tool");
  const directory = mkdtempSync(join(tmpdir(), "nix-builder-resolution-"));
  try {
    const desktop = join(directory, "packages/desktop");
    mkdirSync(join(desktop, "node_modules/.bin"), { recursive: true });
    mkdirSync(join(desktop, "node_modules/electron-builder"));
    writeFileSync(
      join(desktop, "node_modules/electron-builder/package.json"),
      JSON.stringify({
        name: "electron-builder",
        version: "1.0.0",
        bin: { "electron-builder": "../.bin/electron-builder" },
      }),
    );
    writeFileSync(
      join(directory, "package.json"),
      JSON.stringify({ private: true, workspaces: ["packages/desktop"] }),
    );
    writeFileSync(
      join(desktop, "package.json"),
      JSON.stringify({
        name: "desktop-fixture",
        private: true,
        devDependencies: { "electron-builder": "1.0.0" },
      }),
    );
    writeFileSync(
      join(desktop, "node_modules/.bin/electron-builder"),
      '#!/bin/sh\nprintf "workspace-builder\\n"\n',
      { mode: 0o755 },
    );
    const result = spawnSync("sh", ["-c", `${invocation} --version`], {
      cwd: desktop,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), "workspace-builder");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("every installable lockfile entry can be fetched by Nix", () => {
  const lockfile = JSON.parse(readFileSync(new URL("package-lock.json", repoRoot), "utf8"));
  const incomplete = [];
  for (const [key, entry] of Object.entries(lockfile.packages ?? {})) {
    if (!key.includes("node_modules/") || entry.link || entry.inBundle) continue;
    const hasHttpUrl = typeof entry.resolved === "string" && /^https?:\/\//.test(entry.resolved);
    const hasIntegrity = typeof entry.integrity === "string" && entry.integrity.length > 0;
    if (!hasHttpUrl || !hasIntegrity) {
      incomplete.push(key);
    }
  }
  assert.equal(
    incomplete.length,
    0,
    `package-lock.json entries cannot be fetched by Nix (${incomplete.join(", ")}). Run: node scripts/fix-lockfile.mjs`,
  );
});

test("update-nix.sh --check reports the exact expected hash when stale without mutating the lockfile", () => {
  const scriptSource = readFileSync(new URL("scripts/update-nix.sh", repoRoot), "utf8");
  const directory = mkdtempSync(join(tmpdir(), "update-nix-check-"));
  try {
    mkdirSync(join(directory, "scripts"), { recursive: true });
    mkdirSync(join(directory, "nix"), { recursive: true });
    mkdirSync(join(directory, "bin"), { recursive: true });

    writeFileSync(join(directory, "scripts/update-nix.sh"), scriptSource, { mode: 0o755 });
    writeFileSync(
      join(directory, "scripts/fix-lockfile.mjs"),
      'throw new Error("fix-lockfile.mjs must not run in --check mode");\n',
    );
    writeFileSync(
      join(directory, "flake.lock"),
      JSON.stringify({
        nodes: { nixpkgs: { locked: { owner: "NixOS", repo: "nixpkgs", rev: "abc" } } },
      }),
    );
    const lockContent = JSON.stringify({ lockfileVersion: 3, packages: {} }) + "\n";
    writeFileSync(join(directory, "package-lock.json"), lockContent);
    writeFileSync(join(directory, "bin/nix"), '#!/bin/sh\nprintf "sha256-expectedHash123=\\n"\n', {
      mode: 0o755,
    });

    const env = { ...process.env, PATH: `${join(directory, "bin")}:${process.env.PATH}` };
    const scriptPath = join(directory, "scripts/update-nix.sh");

    writeFileSync(join(directory, "nix/npm-deps.hash"), "sha256-staleHash000=\n");
    const stale = spawnSync("bash", [scriptPath, "--check"], { encoding: "utf8", env });
    assert.notEqual(stale.status, 0);
    assert.match(stale.stdout + stale.stderr, /sha256-staleHash000=/);
    assert.match(stale.stdout + stale.stderr, /sha256-expectedHash123=/);
    assert.match(stale.stdout + stale.stderr, /\.\/scripts\/update-nix\.sh/);
    assert.equal(readFileSync(join(directory, "package-lock.json"), "utf8"), lockContent);

    writeFileSync(join(directory, "nix/npm-deps.hash"), "sha256-expectedHash123=\n");
    const fresh = spawnSync("bash", [scriptPath, "--check"], { encoding: "utf8", env });
    assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
    assert.equal(readFileSync(join(directory, "package-lock.json"), "utf8"), lockContent);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
