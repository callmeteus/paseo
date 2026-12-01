import { describe, expect, test } from "vitest";
import {
  SidebarLayoutChangedEventSchema,
  SidebarLayoutGetRequestSchema,
  SidebarLayoutGetResponseSchema,
  SidebarLayoutSchema,
  SidebarLayoutSetRequestSchema,
  SidebarLayoutSetResponseSchema,
} from "./rpc-schemas.js";

const LAYOUT = {
  updatedAt: "2026-12-01T17:00:00.000Z",
  projectOrder: ["project-a"],
  pinnedWorkspaceOrder: ["srv:ws-1"],
  workspaceOrderByProject: { "project-a": ["srv:ws-1", "srv:ws-2"] },
  hostTabOrder: ["srv_local", "srv_remote"],
};

describe("sidebar layout protocol", () => {
  test("accepts a complete layout document", () => {
    expect(SidebarLayoutSchema.parse(LAYOUT)).toEqual(LAYOUT);
  });

  test("accepts get, set, and change messages", () => {
    expect(
      SidebarLayoutGetRequestSchema.parse({
        type: "sidebar.layout.get.request",
        requestId: "req-1",
      }),
    ).toEqual({ type: "sidebar.layout.get.request", requestId: "req-1" });

    expect(
      SidebarLayoutGetResponseSchema.parse({
        type: "sidebar.layout.get.response",
        payload: { requestId: "req-1", layout: LAYOUT, error: null },
      }).payload.layout,
    ).toEqual(LAYOUT);

    expect(
      SidebarLayoutGetResponseSchema.parse({
        type: "sidebar.layout.get.response",
        payload: { requestId: "req-1", layout: null, error: null },
      }).payload.layout,
    ).toBeNull();

    expect(
      SidebarLayoutSetRequestSchema.parse({
        type: "sidebar.layout.set.request",
        requestId: "req-2",
        layout: LAYOUT,
      }).layout,
    ).toEqual(LAYOUT);

    expect(
      SidebarLayoutSetResponseSchema.parse({
        type: "sidebar.layout.set.response",
        payload: { requestId: "req-2", layout: LAYOUT, error: null },
      }).payload.layout,
    ).toEqual(LAYOUT);

    expect(
      SidebarLayoutChangedEventSchema.parse({
        type: "sidebar.layout.changed",
        layout: LAYOUT,
      }).layout,
    ).toEqual(LAYOUT);
  });
});
