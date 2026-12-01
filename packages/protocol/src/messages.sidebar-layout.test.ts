import { describe, expect, test } from "vitest";
import {
  ServerInfoStatusPayloadSchema,
  SessionEventSubscriptionSchema,
  SessionInboundMessageSchema,
  SessionOutboundMessageSchema,
} from "./messages.js";

const LAYOUT = {
  updatedAt: "2026-12-01T17:00:00.000Z",
  projectOrder: ["project-a"],
  pinnedWorkspaceOrder: [],
  workspaceOrderByProject: {},
  hostTabOrder: ["srv_local"],
};

describe("sidebar layout session protocol", () => {
  test("accepts get and set requests and their responses", () => {
    expect(
      SessionInboundMessageSchema.parse({
        type: "sidebar.layout.get.request",
        requestId: "request-1",
      }),
    ).toMatchObject({ requestId: "request-1" });

    expect(
      SessionOutboundMessageSchema.parse({
        type: "sidebar.layout.get.response",
        payload: { requestId: "request-1", layout: LAYOUT, error: null },
      }),
    ).toMatchObject({ payload: { layout: LAYOUT } });

    expect(
      SessionInboundMessageSchema.parse({
        type: "sidebar.layout.set.request",
        requestId: "request-2",
        layout: LAYOUT,
      }),
    ).toMatchObject({ layout: LAYOUT });

    expect(
      SessionOutboundMessageSchema.parse({
        type: "sidebar.layout.set.response",
        payload: { requestId: "request-2", layout: LAYOUT, error: null },
      }),
    ).toMatchObject({ payload: { layout: LAYOUT } });
  });

  test("is a subscribable event", () => {
    expect(SessionEventSubscriptionSchema.parse("sidebar.layout.changed")).toBe(
      "sidebar.layout.changed",
    );
    expect(
      SessionOutboundMessageSchema.parse({
        type: "sidebar.layout.changed",
        layout: LAYOUT,
      }),
    ).toMatchObject({ layout: LAYOUT });
  });

  test("keeps the feature optional for older server info payloads", () => {
    expect(
      ServerInfoStatusPayloadSchema.parse({
        status: "server_info",
        serverId: "server-1",
        features: {},
      }).features?.sidebarLayout,
    ).toBeUndefined();
  });
});
