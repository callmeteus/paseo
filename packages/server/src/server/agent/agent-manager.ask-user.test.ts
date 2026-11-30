import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";

import { createTestLogger } from "../../test-utils/test-logger.js";
import { createTestAgentClients } from "../test-utils/fake-agent-client.js";
import { AgentManager } from "./agent-manager.js";
import { AgentStorage } from "./agent-storage.js";

const logger = createTestLogger();

describe("AgentManager.askUserQuestion", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  test("shows a question card and returns the selected answer", async () => {
    const workdir = await mkdtemp(join(tmpdir(), "ask-user-"));
    dirs.push(workdir);
    const storage = new AgentStorage(join(workdir, "agents"), logger);
    const manager = new AgentManager({
      clients: createTestAgentClients(),
      registry: storage,
      logger,
    });
    const agent = await manager.createAgent({ provider: "codex", cwd: workdir }, undefined, {
      workspaceId: "wks_ask",
    });

    const request = new Promise<{ id: string }>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("No question card")), 2000);
      const unsubscribe = manager.subscribe(
        (event) => {
          if (event.type !== "agent_stream" || event.event.type !== "permission_requested") {
            return;
          }
          clearTimeout(timeout);
          unsubscribe();
          resolve(event.event.request);
        },
        { agentId: agent.id },
      );
    });
    const pending = manager.askUserQuestion(agent.id, {
      questions: [
        {
          question: "Commit and push to master?",
          header: "commit",
          options: [{ label: "Commit and push" }, { label: "Don't commit" }],
        },
      ],
    });
    const asked = await request;
    expect(manager.getPendingPermissions(agent.id)).toEqual([
      expect.objectContaining({ id: asked.id, kind: "question", name: "ask_user" }),
    ]);

    await manager.respondToPermission(agent.id, asked.id, {
      behavior: "allow",
      updatedInput: { answers: { commit: "Commit and push" } },
    });
    await expect(pending).resolves.toEqual({
      answers: { commit: "Commit and push" },
      cancelled: false,
    });
    expect(manager.getPendingPermissions(agent.id)).toEqual([]);
    await manager.flush();
    await storage.flush();
  });
});
