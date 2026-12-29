import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { createTempDir, removeTempDir } from "../../../test-utils/temp-dir.js";
import {
  acpCreatePlanFileName,
  extractAcpPlanMarkdown,
  isAcpCreatePlanTool,
  persistAcpCreatePlan,
  resolveAcpPlanFilePath,
} from "./acp-create-plan.js";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => removeTempDir(dir)));
});

async function tempPlanFile(name: string, contents: string): Promise<string> {
  const dir = await createTempDir("paseo-acp-plan-", { cleanup: "manual" });
  tempDirs.push(dir);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, name);
  await writeFile(filePath, contents, "utf8");
  return filePath;
}

describe("isAcpCreatePlanTool", () => {
  test("matches Cursor Create Plan and Update Plan titles", () => {
    expect(isAcpCreatePlanTool({ title: "Create Plan: LM payment load test" })).toBe(true);
    expect(isAcpCreatePlanTool({ title: "Update Plan: auth flow" })).toBe(true);
    expect(isAcpCreatePlanTool({ title: "Read file" })).toBe(false);
  });

  test("matches a saved .plan.md location or output", () => {
    expect(
      isAcpCreatePlanTool({
        title: "other",
        locationPath: "/home/gio/.cursor/plans/auth-297bb657.plan.md",
      }),
    ).toBe(true);
    expect(
      isAcpCreatePlanTool({
        title: "other",
        textContent: "Plan saved to file:///tmp/foo.plan.md",
      }),
    ).toBe(true);
  });
});

describe("acpCreatePlanFileName", () => {
  test("uses the title after Create Plan", () => {
    expect(acpCreatePlanFileName("Create Plan: LM payment load test")).toBe(
      "LM payment load test.md",
    );
  });
});

describe("extractAcpPlanMarkdown", () => {
  test("prefers the plan field on raw input", () => {
    expect(
      extractAcpPlanMarkdown({
        title: "Create Plan: ship it",
        rawInput: { plan: "# Ship it\n\nDo the thing." },
        textContent: "Plan saved to file:///tmp/missing.plan.md",
      }),
    ).toBe("# Ship it\n\nDo the thing.");
  });

  test("reads the saved Cursor plan file and strips its envelope", async () => {
    const filePath = await tempPlanFile(
      "LM payment load test-297bb657.plan.md",
      `<!-- 297bb657-cfff-4c33-82a1-405ba75574f6 -->
---
todos:
  - id: scaffold
    content: Create the package
    status: pending
isProject: false
---
# Plano de carga

O runner é k6.
`,
    );
    const encoded = encodeURI(filePath);

    expect(
      extractAcpPlanMarkdown({
        title: "Create Plan: LM payment load test",
        textContent: `Plan saved to file://${encoded}`,
      }),
    ).toBe("# Plano de carga\n\nO runner é k6.");
  });

  test("does not treat the save confirmation as the plan", () => {
    expect(
      extractAcpPlanMarkdown({
        title: "Create Plan: missing file",
        textContent: "Plan saved to file:///tmp/does-not-exist.plan.md",
      }),
    ).toBeNull();
  });
});

describe("resolveAcpPlanFilePath", () => {
  test("parses a file URL from the tool output", () => {
    expect(
      resolveAcpPlanFilePath({
        textContent:
          "Plan saved to file:///home/gio/.cursor/plans/LM%20payment%20load%20test-297bb657.plan.md",
      }),
    ).toBe("/home/gio/.cursor/plans/LM payment load test-297bb657.plan.md");
  });
});

describe("persistAcpCreatePlan", () => {
  test("writes the markdown under the workspace plan directory", async () => {
    const home = await createTempDir("paseo-home-plan-", { cleanup: "manual" });
    tempDirs.push(home);

    const saved = await persistAcpCreatePlan({
      paseoHome: home,
      workspaceId: "wks_abc",
      title: "Create Plan: LM payment load test",
      markdown: "# Plano de carga\n\nO runner é k6.",
    });

    expect(saved).toEqual({
      absolutePath: path.join(home, "plans", "wks_abc", "LM payment load test.md"),
      title: "LM payment load test",
    });
    expect(await readFile(saved!.absolutePath, "utf8")).toBe(
      "# Plano de carga\n\nO runner é k6.\n",
    );
  });
});
