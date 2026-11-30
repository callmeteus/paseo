import { describe, expect, test } from "vitest";
import type { ProviderPaseoToolsPolicy } from "@getpaseo/protocol/provider-config";

import { isPaseoToolEnabled, resolvePaseoToolPolicy } from "./paseo-tool-policy.js";

describe("Paseo tool policy", () => {
  test("defaults to all Paseo tools and resolves only the exact provider ID", () => {
    const customPolicy = {
      enabled: true,
      disabledTools: ["list_agents"],
    } satisfies ProviderPaseoToolsPolicy;

    expect(
      resolvePaseoToolPolicy("custom-claude", {
        claude: { paseoTools: { enabled: false } },
        "custom-claude": { paseoTools: customPolicy },
      }),
    ).toBe(customPolicy);
    expect(resolvePaseoToolPolicy("other-custom", { claude: { paseoTools: customPolicy } })).toBe(
      undefined,
    );
    expect(isPaseoToolEnabled(undefined, "list_agents")).toBe(true);
  });

  test("applies the provider gate and sparse disabled tools without filtering speak", () => {
    expect(isPaseoToolEnabled({ enabled: false }, "list_agents")).toBe(false);
    expect(isPaseoToolEnabled({ enabled: false }, "speak")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "list_automations")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "save_automation")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "list_slack_channels")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "read_slack_messages")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "plan_create_update")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "plan_build")).toBe(true);
    expect(isPaseoToolEnabled({ enabled: false }, "ask_user")).toBe(true);
    expect(
      isPaseoToolEnabled({ enabled: false, disabledTools: ["plan_create_update"] }, "plan_build"),
    ).toBe(true);
    expect(
      isPaseoToolEnabled(
        { enabled: false, disabledTools: ["plan_create_update"] },
        "plan_create_update",
      ),
    ).toBe(false);
    expect(
      isPaseoToolEnabled(
        { enabled: false, disabledTools: ["list_automations"] },
        "list_automations",
      ),
    ).toBe(false);
    expect(
      isPaseoToolEnabled({ enabled: true, disabledTools: ["list_agents"] }, "list_agents"),
    ).toBe(false);
    expect(
      isPaseoToolEnabled({ enabled: true, disabledTools: ["list_agents"] }, "create_agent"),
    ).toBe(true);
  });
});
