import { execFileSync } from "node:child_process";

export function androidReleaseEnv({ root, baseEnv = process.env }) {
  return {
    ...baseEnv,
    APP_VARIANT: "production",
    PASEO_WATCHDOG_BUILD: "1",
    PASEO_OTA_BUILD: "1",
    PASEO_DIAGNOSTIC_BUILD_TIME: new Date().toISOString(),
    PASEO_DIAGNOSTIC_REVISION:
      execFileSync("git", ["rev-parse", "--short", "HEAD"], {
        cwd: root,
        encoding: "utf8",
      }).trim() +
      (execFileSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).trim()
        ? "-dirty"
        : ""),
  };
}
