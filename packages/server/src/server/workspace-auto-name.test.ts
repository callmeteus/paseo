import pino from "pino";
import { expect, test } from "vitest";
import type { AgentManager } from "./agent/agent-manager.js";
import type { ProviderSnapshotManager } from "./agent/provider-snapshot-manager.js";
import { createTestProjectConfigStore } from "../test-utils/project-config-store.js";
import { WorkspaceAutoName } from "./workspace-auto-name.js";
import { createPersistedWorkspaceRecord, type WorkspaceRegistry } from "./workspace-registry.js";
import type { WorkspaceGitService } from "./workspace-git-service.js";

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

test("auto-name preserves workspace archival that lands during its metadata write", async () => {
  let workspace = createPersistedWorkspaceRecord({
    workspaceId: "workspace-auto-name",
    projectId: "project-auto-name",
    cwd: "/workspace",
    kind: "directory",
    displayName: "workspace",
    createdAt: "2026-08-08T00:00:00.000Z",
    updatedAt: "2026-08-08T00:00:00.000Z",
  });
  const mutationStarted = deferred();
  const allowMutation = deferred();
  const updateEmitted = deferred();
  const workspaceRegistry = {
    update: async (_workspaceId, updater) => {
      mutationStarted.resolve();
      await allowMutation.promise;
      workspace = updater(workspace);
      return workspace;
    },
  } satisfies Pick<WorkspaceRegistry, "update">;
  const autoName = new WorkspaceAutoName({
    agentManager: {} as AgentManager,
    workspaceRegistry,
    workspaceGitService: {} as WorkspaceGitService,
    projectConfigStore: createTestProjectConfigStore(),
    providerSnapshotManager: {} as ProviderSnapshotManager,
    readDaemonConfig: () => ({}),
    gitMutation: { notifyGitMutation: async () => {} },
    emitWorkspaceUpdateForCwd: async () => {},
    emitWorkspaceUpdateForWorkspaceId: async () => updateEmitted.resolve(),
    logger: pino({ level: "silent" }),
    generateWorkspaceName: async () => ({ title: "generated", branch: null }),
  });

  autoName.scheduleForDirectory({
    workspaceId: workspace.workspaceId,
    cwd: workspace.cwd,
    firstAgentContext: { prompt: "Name this workspace" },
  });
  await mutationStarted.promise;
  const archivedAt = "2026-08-08T00:01:00.000Z";
  workspace = { ...workspace, updatedAt: archivedAt, archivedAt };
  allowMutation.resolve();
  await updateEmitted.promise;

  expect(workspace).toMatchObject({
    title: "generated",
    archivedAt,
  });
});

test("auto-name gives the workspace and the OpenCode agent the same title", async () => {
  const prompt = "Fix the login bug before the release";
  let workspace = createPersistedWorkspaceRecord({
    workspaceId: "workspace-shared-title",
    projectId: "project-shared-title",
    cwd: "/workspace",
    kind: "directory",
    displayName: "workspace",
    title: prompt,
    createdAt: "2026-08-08T00:00:00.000Z",
    updatedAt: "2026-08-08T00:00:00.000Z",
  });
  const agentTitles: string[] = [];
  const updateEmitted = deferred();
  const autoName = new WorkspaceAutoName({
    agentManager: {
      setTitle: async (_agentId: string, title: string) => {
        agentTitles.push(title);
      },
    } as AgentManager,
    workspaceRegistry: {
      update: async (_workspaceId, updater) => {
        workspace = updater(workspace);
        return workspace;
      },
    },
    workspaceGitService: {} as WorkspaceGitService,
    providerSnapshotManager: {} as ProviderSnapshotManager,
    readDaemonConfig: () => ({}),
    gitMutation: { notifyGitMutation: async () => {} },
    emitWorkspaceUpdateForCwd: async () => {},
    emitWorkspaceUpdateForWorkspaceId: async () => updateEmitted.resolve(),
    logger: pino({ level: "silent" }),
    generateWorkspaceName: async () => ({ title: "Repair the login", branch: null }),
    listWorkspaceAgentTitles: async () => [
      { id: "opencode", title: prompt },
      { id: "cloud", title: prompt },
    ],
    readWorkspace: async () => workspace,
  });

  autoName.scheduleForDirectory({
    workspaceId: workspace.workspaceId,
    cwd: workspace.cwd,
    firstAgentContext: { prompt },
  });
  await updateEmitted.promise;

  expect(workspace.title).toBe("Repair the login");
  expect(agentTitles).toEqual(["Repair the login", "Repair the login"]);

  await autoName.applyObservedSessionTitle({
    workspaceId: workspace.workspaceId,
    agentId: "opencode",
    agentTitle: "Repair the login",
    observedTitle: "Shorter login fix",
  });

  expect(workspace.title).toBe("Shorter login fix");

  await autoName.applyObservedSessionTitle({
    workspaceId: workspace.workspaceId,
    agentId: "opencode",
    agentTitle: "Shorter login fix",
    observedTitle: "You are in Paseo Plan mode.",
  });

  expect(workspace.title).toBe("Shorter login fix");
  expect(agentTitles).toEqual([
    "Repair the login",
    "Repair the login",
    "Shorter login fix",
    "Shorter login fix",
  ]);

  await autoName.applyObservedSessionTitle({
    workspaceId: workspace.workspaceId,
    agentId: "opencode",
    agentTitle: "Shorter login fix",
    observedTitle: "CVE Vulnerability Assessor",
  });

  expect(workspace.title).toBe("Shorter login fix");
});

test("a provider title that ignores the opening prompt does not rename the chat", async () => {
  const prompt = [
    "Módulo",
    "GitOps de tenants:x: Sync Git de tenants falhou em luckymaker-tenants@master",
    "Failed to connect to github.com:443 after 19 ms: Could not connect to server",
  ].join("\n");
  let workspace = createPersistedWorkspaceRecord({
    workspaceId: "workspace-prompt-title",
    projectId: "project-prompt-title",
    cwd: "/workspace",
    kind: "directory",
    displayName: "workspace",
    title: "Módulo",
    createdAt: "2026-08-08T00:00:00.000Z",
    updatedAt: "2026-08-08T00:00:00.000Z",
  });
  const autoName = new WorkspaceAutoName({
    agentManager: {
      setTitle: async () => {},
    } as AgentManager,
    workspaceRegistry: {
      update: async (_workspaceId, updater) => {
        workspace = updater(workspace);
        return workspace;
      },
    },
    workspaceGitService: {} as WorkspaceGitService,
    providerSnapshotManager: {} as ProviderSnapshotManager,
    readDaemonConfig: () => ({}),
    gitMutation: { notifyGitMutation: async () => {} },
    emitWorkspaceUpdateForCwd: async () => {},
    emitWorkspaceUpdateForWorkspaceId: async () => {},
    logger: pino({ level: "silent" }),
    generateWorkspaceName: async () => null,
    listWorkspaceAgentTitles: async () => [{ id: "cursor", title: "Módulo" }],
    readWorkspace: async () => workspace,
  });

  autoName.scheduleForDirectory({
    workspaceId: workspace.workspaceId,
    cwd: workspace.cwd,
    firstAgentContext: { prompt },
  });

  await autoName.applyObservedSessionTitle({
    workspaceId: workspace.workspaceId,
    agentId: "cursor",
    agentTitle: "Módulo",
    observedTitle: "CVE Vulnerability Assessor",
  });

  expect(workspace.title).toBe("Módulo");
});

test("a provider title names a workspace that is still the git branch", async () => {
  let workspace = createPersistedWorkspaceRecord({
    workspaceId: "workspace-branch-title",
    projectId: "project-branch-title",
    cwd: "/workspace",
    kind: "local_checkout",
    displayName: "master",
    title: null,
    createdAt: "2026-12-03T17:45:47.354Z",
    updatedAt: "2026-12-03T17:45:47.354Z",
  });
  const autoName = new WorkspaceAutoName({
    agentManager: {
      setTitle: async () => {},
    } as AgentManager,
    workspaceRegistry: {
      update: async (_workspaceId, updater) => {
        workspace = updater(workspace);
        return workspace;
      },
    },
    workspaceGitService: {} as WorkspaceGitService,
    providerSnapshotManager: {} as ProviderSnapshotManager,
    readDaemonConfig: () => ({}),
    gitMutation: { notifyGitMutation: async () => {} },
    emitWorkspaceUpdateForCwd: async () => {},
    emitWorkspaceUpdateForWorkspaceId: async () => {},
    logger: pino({ level: "silent" }),
    listWorkspaceAgentTitles: async () => [
      { id: "opencode", title: "Kevin: SSH pelo Warpgate até a Viva Sorte" },
    ],
    readWorkspace: async () => workspace,
  });

  await autoName.applyObservedSessionTitle({
    workspaceId: workspace.workspaceId,
    agentId: "opencode",
    agentTitle: "Kevin: SSH pelo Warpgate até a Viva Sorte",
    observedTitle: "Kevin: SSH pelo Warpgate até a Viva Sorte",
  });

  expect(workspace.title).toBe("Kevin: SSH pelo Warpgate até a Viva Sorte");
  expect(workspace.updatedAt).not.toBe(workspace.createdAt);
});
