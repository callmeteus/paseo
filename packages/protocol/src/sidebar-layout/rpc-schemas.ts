import { z } from "zod";

export const SidebarLayoutSchema = z.object({
  updatedAt: z.string(),
  projectOrder: z.array(z.string()),
  pinnedWorkspaceOrder: z.array(z.string()),
  workspaceOrderByProject: z.record(z.string(), z.array(z.string())),
  hostTabOrder: z.array(z.string()),
});
export type SidebarLayout = z.infer<typeof SidebarLayoutSchema>;

export const SidebarLayoutGetRequestSchema = z.object({
  type: z.literal("sidebar.layout.get.request"),
  requestId: z.string(),
});

export const SidebarLayoutGetResponseSchema = z.object({
  type: z.literal("sidebar.layout.get.response"),
  payload: z.object({
    requestId: z.string(),
    layout: SidebarLayoutSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const SidebarLayoutSetRequestSchema = z.object({
  type: z.literal("sidebar.layout.set.request"),
  requestId: z.string(),
  layout: SidebarLayoutSchema,
});

export const SidebarLayoutSetResponseSchema = z.object({
  type: z.literal("sidebar.layout.set.response"),
  payload: z.object({
    requestId: z.string(),
    layout: SidebarLayoutSchema.nullable(),
    error: z.string().nullable(),
  }),
});

export const SidebarLayoutChangedEventSchema = z.object({
  type: z.literal("sidebar.layout.changed"),
  layout: SidebarLayoutSchema,
});

export type SidebarLayoutGetRequest = z.infer<typeof SidebarLayoutGetRequestSchema>;
export type SidebarLayoutGetResponse = z.infer<typeof SidebarLayoutGetResponseSchema>;
export type SidebarLayoutSetRequest = z.infer<typeof SidebarLayoutSetRequestSchema>;
export type SidebarLayoutSetResponse = z.infer<typeof SidebarLayoutSetResponseSchema>;
export type SidebarLayoutChangedEvent = z.infer<typeof SidebarLayoutChangedEventSchema>;
