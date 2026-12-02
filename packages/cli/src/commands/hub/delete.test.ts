import { strict as assert } from "node:assert";
import { describe, it } from "vitest";
import type { HubCredentialStore, StoredHubCredential } from "./credentials.js";
import { runHubDelete, type HubDeleteDependencies } from "./delete.js";
import { HubCommandError } from "./error.js";
import type { HubTriggerDeletionResult } from "./hub-client/index.js";

describe("Hub trigger deletion", () => {
  it("deletes with --yes using the stored login for the resolved origin", async () => {
    const calls: Array<{ origin: string; credential: string; name: string }> = [];
    const dependencies = harness({
      credentials: new MemoryCredentials({
        origin: "https://hub.test",
        credential: "stored-secret",
      }),
      hub: {
        async deleteTrigger(origin, credential, name) {
          calls.push({ origin, credential, name });
          return { name, deleted: true };
        },
      },
    });

    const result = await runHubDelete("slack-help", { yes: true }, dependencies);

    assert.deepEqual(calls, [
      { origin: "https://hub.test", credential: "stored-secret", name: "slack-help" },
    ]);
    assert.deepEqual(result.data, {
      name: "slack-help",
      deleted: true,
      origin: "https://hub.test",
    });
  });

  it("prefers --hub and --api-key over the stored login", async () => {
    const calls: Array<{ origin: string; credential: string; name: string }> = [];
    const dependencies = harness({
      credentials: new MemoryCredentials({
        origin: "https://stored.test",
        credential: "stored-secret",
      }),
      hub: {
        async deleteTrigger(origin, credential, name) {
          calls.push({ origin, credential, name });
          return { name, deleted: true };
        },
      },
    });

    await runHubDelete(
      "slack-help",
      { hub: "https://flag.test", apiKey: "flag-secret", yes: true },
      dependencies,
    );

    assert.deepEqual(calls, [
      { origin: "https://flag.test", credential: "flag-secret", name: "slack-help" },
    ]);
  });

  it("refuses to delete without --yes when it cannot ask", async () => {
    const dependencies = harness({
      hub: {
        deleteTrigger: () => Promise.reject(new Error("should not be called")),
      },
    });

    await assert.rejects(runHubDelete("slack-help", {}, dependencies), (error: unknown) => {
      assert.ok(error instanceof HubCommandError);
      assert.equal(error.code, "HUB_DELETE_CONFIRMATION_REQUIRED");
      return true;
    });
  });

  it("asks an interactive caller and stops when the answer is no", async () => {
    let confirmations = 0;
    const dependencies = harness({
      isInteractive: () => true,
      confirmDelete: () => {
        confirmations += 1;
        return Promise.resolve(false);
      },
      hub: {
        deleteTrigger: () => Promise.reject(new Error("should not be called")),
      },
    });

    await assert.rejects(runHubDelete("slack-help", {}, dependencies), (error: unknown) => {
      assert.ok(error instanceof HubCommandError);
      assert.equal(error.code, "HUB_DELETE_CANCELLED");
      return true;
    });
    assert.equal(confirmations, 1);
  });

  it("asks an interactive caller and deletes when the answer is yes", async () => {
    const names: string[] = [];
    const dependencies = harness({
      isInteractive: () => true,
      confirmDelete: (name) => {
        names.push(name);
        return Promise.resolve(true);
      },
      hub: {
        async deleteTrigger(_origin, _credential, name) {
          return { name, deleted: true };
        },
      },
    });

    const result = await runHubDelete("slack-help", {}, dependencies);

    assert.deepEqual(names, ["slack-help"]);
    assert.equal(result.data.deleted, true);
  });

  it("never asks when --json is set and requires --yes instead", async () => {
    let confirmations = 0;
    const dependencies = harness({
      isInteractive: () => true,
      confirmDelete: () => {
        confirmations += 1;
        return Promise.resolve(true);
      },
      hub: {
        deleteTrigger: () => Promise.reject(new Error("should not be called")),
      },
    });

    await assert.rejects(
      runHubDelete("slack-help", { json: true }, dependencies),
      (error: unknown) => {
        assert.ok(error instanceof HubCommandError);
        assert.equal(error.code, "HUB_DELETE_CONFIRMATION_REQUIRED");
        return true;
      },
    );
    assert.equal(confirmations, 0);
  });

  it("rejects a name that is not a trigger identifier before contacting Hub", async () => {
    const dependencies = harness({
      hub: {
        deleteTrigger: () => Promise.reject(new Error("should not be called")),
      },
    });

    await assert.rejects(runHubDelete("Slack Help", { yes: true }, dependencies), (error) => {
      assert.ok(error instanceof HubCommandError);
      assert.equal(error.code, "HUB_TRIGGER_NAME_INVALID");
      return true;
    });
  });
});

interface HarnessOverrides {
  credentials?: HubCredentialStore;
  hub?: Partial<HubDeleteDependencies["hub"]>;
  isInteractive?: () => boolean;
  confirmDelete?: (name: string, origin: string) => Promise<boolean>;
}

function harness(overrides: HarnessOverrides = {}): HubDeleteDependencies {
  return {
    env: {},
    credentials:
      overrides.credentials ??
      new MemoryCredentials({ origin: "https://hub.test", credential: "stored-secret" }),
    hub: {
      deleteTrigger: () =>
        Promise.resolve<HubTriggerDeletionResult>({ name: "slack-help", deleted: true }),
      ...overrides.hub,
    },
    reporter: { progress() {} },
    isInteractive: overrides.isInteractive ?? (() => false),
    confirmDelete: overrides.confirmDelete ?? (() => Promise.resolve(false)),
  };
}

class MemoryCredentials implements HubCredentialStore {
  constructor(private readonly record: StoredHubCredential) {}

  active(): StoredHubCredential {
    return this.record;
  }

  get(origin: string): StoredHubCredential | null {
    return origin === this.record.origin ? this.record : null;
  }

  save(): void {}
  logoutActive(): StoredHubCredential {
    return this.record;
  }
}
