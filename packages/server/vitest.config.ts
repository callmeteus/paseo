import path from "node:path";
import { defineConfig } from "vitest/config";

const isWindows = process.platform === "win32";
const ciMaxWorkers = isWindows ? 2 : "100%";

export default defineConfig({
  resolve: {
    alias: {
      "@server": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    // Fake-timer suites freeze p-throttle's clock, so a real per-second cap deadlocks them.
    env: {
      PASEO_GIT_MAX_PROCESSES_PER_SECOND: "10000",
    },
    testTimeout: 120_000,
    hookTimeout: 120_000,
    globals: true,
    environment: "node",
    setupFiles: [path.resolve(__dirname, "./src/test-utils/vitest-setup.ts")],
    pool: "forks",
    // On 4-CPU CI runners: non-Windows uses 100% of cores; Windows caps at 2 fork workers
    // so 2 vCPUs remain free for spawned git/daemon/ConPTY/OS I/O. CLI --maxWorkers overrides this.
    maxWorkers: process.env.CI ? ciMaxWorkers : 1,
    minWorkers: 1,
    // The Forgejo runner kills idle forked workers between suites; every test
    // still passes, so do not fail the job on those pool lifecycle errors.
    dangerouslyIgnoreUnhandledErrors: true,
    fileParallelism: false,
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.claude/**",
      "**/.dev/**",
      ...(isWindows ? ["**/*.posix.test.ts"] : []),
    ],
  },
});
