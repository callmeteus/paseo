import type { ProviderOptions, ToolPolicy } from "@getpaseo/protocol/agent-types";
import { z } from "zod";

import { openCodeDeniedPermissions } from "../../denied-tools.js";

const PermissionActionSchema = z.enum(["ask", "allow", "deny"]);
const PermissionRuleSchema = z.union([
  PermissionActionSchema,
  z.record(z.string(), PermissionActionSchema),
]);

// OpenCode Config.permission, maintained against @opencode-ai/sdk 1.14.46.
export const OpenCodeProviderOptionsSchema = z
  .object({
    // Composer control: approves permission prompts without asking.
    auto_accept: z.boolean().optional(),
    permission: z
      .union([
        PermissionActionSchema,
        z
          .object({
            read: PermissionRuleSchema.optional(),
            edit: PermissionRuleSchema.optional(),
            glob: PermissionRuleSchema.optional(),
            grep: PermissionRuleSchema.optional(),
            list: PermissionRuleSchema.optional(),
            bash: PermissionRuleSchema.optional(),
            task: PermissionRuleSchema.optional(),
            external_directory: PermissionRuleSchema.optional(),
            todowrite: PermissionActionSchema.optional(),
            question: PermissionActionSchema.optional(),
            webfetch: PermissionActionSchema.optional(),
            websearch: PermissionActionSchema.optional(),
            codesearch: PermissionActionSchema.optional(),
            repo_clone: PermissionRuleSchema.optional(),
            repo_overview: PermissionRuleSchema.optional(),
            lsp: PermissionRuleSchema.optional(),
            doom_loop: PermissionActionSchema.optional(),
            skill: PermissionRuleSchema.optional(),
          })
          .strict(),
      ])
      .optional(),
  })
  .strict() satisfies z.ZodType<ProviderOptions>;

export type OpenCodeProviderOptions = z.infer<typeof OpenCodeProviderOptionsSchema>;

export interface OpenCodePermissionRule {
  permission: string;
  pattern: string;
  action: "ask" | "allow" | "deny";
}

export function buildOpenCodePermissionRules(
  options: OpenCodeProviderOptions | undefined,
  toolPolicy: ToolPolicy | undefined,
  deniedTools?: readonly string[],
  mcpServers?: readonly string[],
): OpenCodePermissionRule[] | undefined {
  const denied = openCodeDeniedPermissions({
    deniedTools: deniedTools ?? [],
    mcpServers: mcpServers ?? [],
    sanitize: false,
  });
  const deniedNames = new Set(denied.map((rule) => rule.permission));
  const grants = (toolPolicy?.preapproved ?? [])
    .map((grant) => ({
      permission: `${grant.server}_${grant.tool}`,
      pattern: "*",
      action: "allow" as const,
    }))
    .filter((grant) => !deniedNames.has(grant.permission));
  const permission = options?.permission;
  let authored: OpenCodePermissionRule[] = [];
  if (typeof permission === "string") {
    authored = [{ permission: "*", pattern: "*", action: permission }];
  } else if (permission && typeof permission === "object" && !Array.isArray(permission)) {
    authored = Object.entries(permission).flatMap(([name, rule]) => {
      if (typeof rule === "string") {
        return [{ permission: name, pattern: "*", action: rule }];
      }
      if (!rule || typeof rule !== "object" || Array.isArray(rule)) return [];
      return Object.entries(rule).flatMap(([pattern, action]) =>
        typeof action === "string" ? [{ permission: name, pattern, action }] : [],
      );
    });
  }
  const rules = [
    ...grants,
    ...authored.filter((rule) => !deniedNames.has(rule.permission)),
    ...denied,
  ];
  return rules.length > 0 ? rules : undefined;
}
