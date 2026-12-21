import { describe, expect, it } from "vitest";

import { formatPasteChipLabel, serializeInlineChip } from "@getpaseo/protocol/inline-chip";

import {
  buildAgentBranchNameSeed,
  buildAgentPrompt,
  renderPromptAttachmentAsText,
  submittedPromptMedia,
} from "./prompt-attachments.js";

const GITOPS_PASTE = [
  "Módulo",
  "GitOps de tenants:x: Sync Git de tenants falhou em luckymaker-tenants@master",
  "Failed to connect to github.com:443 after 19 ms: Could not connect to server",
].join("\n");

describe("prompt attachments", () => {
  it("places fork history before the new user prompt", () => {
    const chatHistory = {
      type: "text" as const,
      mimeType: "text/plain",
      contextKind: "chat_history" as const,
      title: "Chat history",
      text: "<chat-history-summary>\nPrevious work\n</chat-history-summary>",
    };
    const issue = {
      type: "github_issue" as const,
      mimeType: "application/github-issue",
      number: 55,
      title: "Issue",
      url: "https://github.com/getpaseo/paseo/issues/55",
    };

    const prompt = buildAgentPrompt(
      "  Take a different approach  ",
      [{ data: "image-data", mimeType: "image/png" }],
      [issue, chatHistory],
    );
    expect(prompt).toEqual([
      chatHistory,
      { type: "text", text: "Take a different approach" },
      { type: "image", data: "image-data", mimeType: "image/png" },
      issue,
    ]);
    expect(submittedPromptMedia(prompt)).toEqual({
      images: [{ data: "image-data", mimeType: "image/png" }],
      attachments: [chatHistory, issue],
    });
    expect(submittedPromptMedia("plain text")).toEqual({});
  });

  it("renders github_pr attachments as readable text", () => {
    expect(
      renderPromptAttachmentAsText({
        type: "github_pr",
        mimeType: "application/github-pr",
        number: 123,
        title: "Fix race in worktree setup",
        url: "https://github.com/getpaseo/paseo/pull/123",
        body: "PR body",
        baseRefName: "main",
        headRefName: "fix/worktree-race",
      }),
    ).toContain("GitHub PR #123: Fix race in worktree setup");
  });

  it("renders GitLab change request attachments with MR numbering", () => {
    expect(
      renderPromptAttachmentAsText({
        type: "forge_change_request",
        mimeType: "application/paseo-forge-change-request",
        forge: "gitlab",
        number: 123,
        title: "Fix race in worktree setup",
        url: "https://gitlab.com/getpaseo/paseo/-/merge_requests/123",
        body: "MR body",
        projectPath: "getpaseo/paseo",
        baseRefName: "main",
        headRefName: "fix/worktree-race",
      }),
    ).toContain("GitLab MR !123: Fix race in worktree setup");
  });

  it.each(["base", "uncommitted", "all"] as const)("renders %s reviews", (mode) => {
    expect(
      renderPromptAttachmentAsText({
        type: "review",
        mimeType: "application/paseo-review",
        cwd: "/tmp/repo",
        mode,
        baseRef: "main",
        comments: [
          {
            filePath: "src/index.ts",
            side: "new",
            lineNumber: 42,
            body: "Please guard this nullable value.",
            context: {
              hunkHeader: "@@ -40,3 +40,4 @@",
              targetLine: {
                oldLineNumber: null,
                newLineNumber: 42,
                type: "add",
                content: "const value = maybeNull.name;",
              },
              lines: [
                {
                  oldLineNumber: 41,
                  newLineNumber: 41,
                  type: "context",
                  content: "const before = true;",
                },
                {
                  oldLineNumber: null,
                  newLineNumber: 42,
                  type: "add",
                  content: "const value = maybeNull.name;",
                },
              ],
            },
          },
        ],
      }),
    ).toBe(
      [
        `Paseo review attachment (${mode})`,
        "CWD: /tmp/repo",
        "Base: main",
        "",
        "Comment 1: src/index.ts:new:42",
        "Please guard this nullable value.",
        "@@ -40,3 +40,4 @@",
        "  41 41  const before = true;",
        ">  - 42 +const value = maybeNull.name;",
      ].join("\n"),
    );
  });

  it("renders github_issue attachments as readable text", () => {
    expect(
      renderPromptAttachmentAsText({
        type: "github_issue",
        mimeType: "application/github-issue",
        number: 55,
        title: "Issue",
        url: "https://github.com/getpaseo/paseo/issues/55",
      }),
    ).toContain("GitHub Issue #55: Issue");
  });

  it("renders text attachments as their client-provided prompt text", () => {
    expect(
      renderPromptAttachmentAsText({
        type: "text",
        mimeType: "text/plain",
        title: "Browser element",
        text: "<browser-element>button.primary</browser-element>",
      }),
    ).toBe("<browser-element>button.primary</browser-element>");
  });

  it("renders uploaded file attachments as local file references", () => {
    expect(
      renderPromptAttachmentAsText({
        type: "uploaded_file",
        id: "upload_req-upload",
        fileName: "notes.txt",
        mimeType: "text/plain",
        size: 11,
        path: "/tmp/paseo/uploads/upload_req-upload/notes.txt",
      }),
    ).toBe(
      [
        "Uploaded file: notes.txt",
        "Path: /tmp/paseo/uploads/upload_req-upload/notes.txt",
        "MIME: text/plain",
        "Size: 11 bytes",
      ].join("\n"),
    );
  });

  it("drops Cursor project rules from the naming seed and keeps the task", () => {
    expect(
      buildAgentBranchNameSeed({
        prompt: [
          "<cursor-rules>",
          "Follow these Cursor project rules.",
          "",
          "Rule file: /repo/.cursor/rules/cve-report.mdc",
          "# CVE report",
          "</cursor-rules>",
          "",
          GITOPS_PASTE,
        ].join("\n"),
      }),
    ).toBe(`<user-prompt>\n${GITOPS_PASTE}\n</user-prompt>`);
  });

  it("puts the paste chip body in the naming seed, not the chip label", () => {
    const chip = serializeInlineChip({
      id: "paste:a9bf5da2-6707-42eb-aff7-05c8e3545655",
      kind: "paste",
      label: formatPasteChipLabel({ body: GITOPS_PASTE }),
      body: GITOPS_PASTE,
    });

    expect(buildAgentBranchNameSeed({ prompt: chip })).toBe(
      `<user-prompt>\n${GITOPS_PASTE}\n</user-prompt>`,
    );
  });

  it("drops plan and goal instructions from the naming seed and keeps the task", () => {
    expect(
      buildAgentBranchNameSeed({
        prompt: [
          "<paseo-workflow>",
          "You are in Paseo Plan mode.",
          "Call plan_create_update.",
          "</paseo-workflow>",
          "",
          "Fix the login redirect",
        ].join("\n"),
      }),
    ).toBe("<user-prompt>\nFix the login redirect\n</user-prompt>");
    expect(
      buildAgentBranchNameSeed({
        prompt: [
          "<paseo-goal>",
          "The user set a persistent goal for this session.",
          "",
          "Goal: make the test suite pass",
          "",
          "Start working toward this goal now.",
          "</paseo-goal>",
          "",
          "The suite is still red",
        ].join("\n"),
      }),
    ).toBe("<user-prompt>\nmake the test suite pass\n\nThe suite is still red\n</user-prompt>");
  });

  it("returns undefined when firstAgentContext is empty", () => {
    expect(buildAgentBranchNameSeed(undefined)).toBeUndefined();
    expect(buildAgentBranchNameSeed({})).toBeUndefined();
    expect(buildAgentBranchNameSeed({ prompt: "   " })).toBeUndefined();
    expect(buildAgentBranchNameSeed({ attachments: [] })).toBeUndefined();
  });

  it("wraps prompt and rendered attachments as tagged naming input", () => {
    expect(
      buildAgentBranchNameSeed({
        prompt: "Investigate flaky test",
        attachments: [
          {
            type: "github_pr",
            mimeType: "application/github-pr",
            number: 123,
            title: "Fix worktree naming",
            url: "https://github.com/getpaseo/paseo/pull/123",
            baseRefName: "main",
            headRefName: "fix/worktree-naming",
          },
        ],
      }),
    ).toBe(
      "<user-prompt>\nInvestigate flaky test\n</user-prompt>\n\n<attachments>\nGitHub PR #123: Fix worktree naming\nhttps://github.com/getpaseo/paseo/pull/123\nBase: main\nHead: fix/worktree-naming\n</attachments>",
    );
  });
});
