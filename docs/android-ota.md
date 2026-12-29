# Android OTA

OTA delivers a new JavaScript bundle to an installed Android APK. Native code stays in the APK. The publisher is `scripts/ota/publish-android-update.mjs`. Channel names, the default channel, and the signing key id live in `packages/app/ota-config.js`.

OTA turns on only when `PASEO_OTA_BUILD=1`. `scripts/android-release-env.mjs` sets that flag. `npm run build:apk`, the nightly APK job, and the publisher use that env. Store builds and F-Droid builds leave OTA off.

An empty `updateUrl` also turns OTA off. `PASEO_OTA_URL` overrides that value for a local dry run. CI must not set `PASEO_OTA_URL`: the committed `updateUrl` is what both the APK and the published update use, and it is part of the fingerprint.

## Channels

| Channel   | Branch    | When it publishes                              |
| --------- | --------- | ---------------------------------------------- |
| `stable`  | `main`    | gitops-webhook dispatch on a push to `main`    |
| `nightly` | `develop` | schedule at 02:00 UTC, and a manual dispatch   |
| `homolog` | `develop` | gitops-webhook dispatch on a push to `develop` |

The APK starts on `homolog` (`defaultChannel` in `packages/app/ota-config.js`). Switch channel in Settings → About. The phone stores that choice with `Updates.setUpdateRequestHeadersOverride`. Any byte change in `ota-config.js` changes the fingerprint and needs a new APK.

`gitops-webhook` in `techtail/infra` must dispatch `.forgejo/workflows/android-ota.yml` with `homolog` on `develop` pushes and `stable` on `main` pushes. Forgejo does not see the GitHub push itself; see [forgejo-ci.md](forgejo-ci.md).

## Runtime version

`runtimeVersion` uses the `fingerprint` policy. The fingerprint is the OTA compatibility key: the phone installs an update only when the manifest `runtimeVersion` matches the APK.

Ship a new APK when any of these change:

- native modules, including adding or removing one
- patches under `patches/` (native patches count because the fingerprint hashes each package's native folders after the patch is applied)
- React Native or Expo SDK upgrades
- config plugins
- any byte of `packages/app/ota-config.js`, `packages/app/native-release-version.js`, or `packages/app/plugins/*` (fingerprint sources `expoConfigPlugins`)
- `updateUrl`
- `packages/app/.gitignore` and `packages/app/eas.json`

These do not change the fingerprint, so an OTA update is enough:

- JavaScript and other Metro inputs
- `expo.extra` (`fingerprint.config.js` skips that section, including diagnostic revision and build time)
- an app version bump (`fingerprint.config.js` skips Expo config versions)

The publisher and `scripts/build-apk.mjs` both build with `androidReleaseEnv` from `scripts/android-release-env.mjs`. The runtime also depends on local `app.config.js` inputs: `GOOGLE_SERVICES_FILE_PROD` or `.secrets/google-services.prod.json`, `PASEO_FDROID_BUILD`, `PASEO_PROFILE_BUILD`, and a missing `PASEO_WATCHDOG_BUILD`. An APK built with any of those different from CI gets another runtime and never receives an update, with no error on the phone. Settings → About shows the APK runtime; compare it with the runtime the publisher prints.

## Homehost endpoint

`expo-updates` 57 rejects a manifest response that lacks the `expo-protocol-version` header. GitHub release downloads cannot set response headers. The phone asks your homehost for the manifest; the homehost reads the GitHub release and adds the headers. Bundles and assets download from the GitHub URLs in the manifest.

Request: `GET <updateUrl>` with headers `expo-platform`, `expo-runtime-version`, `expo-channel-name`, `expo-protocol-version: 1`, and `expo-expect-signature`.

The server must:

1. If `expo-platform` is not `android`, answer `204` with `expo-protocol-version: 1`, `expo-sfv-version: 0`, and `cache-control: private, max-age=0`.
2. Reject a channel that is not in the list, or a runtime that does not match `^[A-Za-z0-9._-]{1,128}$`, with HTTP 400.
3. Fetch `https://github.com/callmeteus/paseo/releases/download/ota-android-<channel>/update-<runtime>.json`, following redirects.
4. On HTTP 404 from GitHub, answer `204` with `expo-protocol-version: 1`, `expo-sfv-version: 0`, and `cache-control: private, max-age=0`.
5. Otherwise answer `200` with body = UTF-8 bytes of `envelope.manifest` unchanged, `content-type: application/json; charset=utf-8`, `expo-protocol-version: 1`, `expo-sfv-version: 0`, `cache-control: private, max-age=0`, and `expo-signature: <envelope.signature>`.

The envelope is `{"manifest":"<exact manifest string>","signature":"sig=\"...\", keyid=\"main\""}`. Serve the UTF-8 bytes of `envelope.manifest` unchanged. The APK verifies `expo-signature` over those exact bytes. Parsing the inner JSON and serializing it again invalidates the signature and the client rejects the update.

## Signing

The APK embeds `packages/app/certs/ota-code-signing-certificate.pem`. The matching private key stays off the repo. Forgejo stores it as the secret `PASEO_OTA_SIGNING_KEY`. Keep a copy in Vault next to `secret/infra/gti-ci`.

The fingerprint hashes the certificate path. Replacing the certificate file keeps the runtime, and old APKs then reject every new manifest with "Incorrect signature". To rotate: generate a new key pair, replace the certificate and `codeSigningKeyId` in `ota-config.js`, publish, and distribute a new APK.

Local publishes pass `--signing-key <path>` or set `PASEO_OTA_SIGNING_KEY` to the PEM contents.

## Releases

Each channel is one GitHub prerelease tagged `ota-android-<channel>`. Asset names are content-addressed: `<md5>.<ext>` for assets and `bundle-<md5>.<ext>` for the launch bundle. One `update-<runtimeVersion>.json` envelope holds the signed manifest string and the signature header. The publisher uploads new bundle and asset files first, then clobbers that envelope, so a client never reads a manifest that points at a missing file or a mismatched signature.

If the current envelope for that runtime already has the same `launchAsset.hash` and the same set of asset hashes, the publisher logs `unchanged, skipping` and leaves the envelope in place. `id` and `createdAt` change on every export; publishing that new envelope would make the phone ask to restart for the same JS.

After a publish, including a skip, the publisher deletes:

- bundle and asset files that no remaining `update-*.json` references and that are older than 24 hours
- `update-<runtimeVersion>.json` envelopes that have not been updated in 30 days

GitHub allows 1000 assets per release. If a channel approaches that limit, prune more aggressively or ship a new APK with a new runtime so old envelopes can expire.

## Publishing

Dispatch `android-ota.yml` from the Forgejo UI to publish one channel. The schedule publishes `nightly` from `develop`.

Local dry run, which writes under `artifacts/ota-android` and does not touch GitHub:

```bash
PASEO_OTA_URL=https://ota.example.invalid/android/manifest \
  node scripts/ota/publish-android-update.mjs --channel homolog --dry-run \
  --signing-key /path/to/private-key.pem
```

A real publish needs a non-empty committed `updateUrl`, `gh` auth for `callmeteus/paseo`, and the signing key. Omit `--dry-run`.
