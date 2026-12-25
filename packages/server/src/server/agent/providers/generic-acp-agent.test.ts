import { describe, expect, test, vi } from "vitest";

import { createTestLogger } from "../../../test-utils/test-logger.js";

const mockState = vi.hoisted(() => ({
  superConstructorOptions: [] as unknown[],
  execCommand: vi.fn(async () => ({ stdout: "", stderr: "" })),
}));

vi.mock("../../../utils/spawn.js", () => ({
  execCommand: mockState.execCommand,
}));

vi.mock("./acp-agent.js", () => ({
  DEFAULT_ACP_CAPABILITIES: {
    supportsStreaming: true,
    supportsSessionPersistence: true,
    supportsDynamicModes: true,
    supportsMcpServers: true,
    supportsReasoningStream: true,
    supportsToolInvocations: true,
    supportsRewindConversation: false,
    supportsRewindFiles: false,
    supportsRewindBoth: false,
  },
  ACPAgentClient: class ACPAgentClient {
    readonly provider: string;

    constructor(options: unknown) {
      this.provider = "acp";
      mockState.superConstructorOptions.push(options);
    }

    async closeProbe(): Promise<void> {}
  },
}));

import { GenericACPAgentClient } from "./generic-acp-agent.js";

describe("GenericACPAgentClient", () => {
  test("passes the custom command only as defaultCommand", () => {
    const _client = new GenericACPAgentClient({
      logger: createTestLogger(),
      command: ["hermes", "acp"],
      env: {
        HERMES_LOG: "info",
      },
    });
    void _client;

    expect(mockState.superConstructorOptions).toEqual([
      {
        provider: "acp",
        logger: expect.any(Object),
        runtimeSettings: {
          env: {
            HERMES_LOG: "info",
          },
        },
        defaultCommand: ["hermes", "acp"],
        capabilities: {
          supportsStreaming: true,
          supportsSessionPersistence: true,
          supportsDynamicModes: true,
          supportsMcpServers: true,
          supportsReasoningStream: true,
          supportsToolInvocations: true,
          supportsRewindConversation: false,
          supportsRewindFiles: false,
          supportsRewindBoth: false,
        },
        waitForInitialCommands: true,
      },
    ]);
  });
});

describe("GenericACPAgentClient probe cleanup", () => {
  class ProbeClient extends GenericACPAgentClient {
    async finishProbe(sessionId: string | null): Promise<void> {
      await this.closeProbe({} as never, sessionId);
    }
  }

  test("deletes the probe session of Kilo", async () => {
    mockState.execCommand.mockClear();
    const client = new ProbeClient({ logger: createTestLogger(), command: ["kilo", "acp"] });

    await client.finishProbe("ses_probe");

    expect(mockState.execCommand).toHaveBeenCalledWith(
      "kilo",
      ["session", "delete", "ses_probe"],
      expect.any(Object),
    );
  });

  test("leaves other agents and unopened sessions alone", async () => {
    mockState.execCommand.mockClear();
    const other = new ProbeClient({ logger: createTestLogger(), command: ["hermes", "acp"] });
    const kilo = new ProbeClient({ logger: createTestLogger(), command: ["kilo", "acp"] });

    await other.finishProbe("ses_probe");
    await kilo.finishProbe(null);

    expect(mockState.execCommand).not.toHaveBeenCalled();
  });
});
