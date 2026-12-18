import { describe, expect, it } from "vitest";
import {
  isElicitationExpiredMessage,
  isMissingPermissionMessage,
  permissionErrorText,
} from "./elicitation-expired";

describe("elicitation expiry", () => {
  it("recognizes an expired MCP card and keeps other failures", () => {
    expect(isElicitationExpiredMessage("MCP elicitation expired")).toBe(true);
    expect(isElicitationExpiredMessage("Request failed: MCP elicitation expired")).toBe(true);
    expect(isElicitationExpiredMessage("MCP elicitation request 'elicit-1' has expired")).toBe(
      true,
    );
    expect(
      isElicitationExpiredMessage("No pending permission request with id 'elicit-7189ae22'"),
    ).toBe(true);
    expect(isElicitationExpiredMessage("Missing required answer: Tempo")).toBe(false);
  });

  it("recognizes a missing ordinary permission request", () => {
    expect(
      isMissingPermissionMessage("No pending permission request with id 'dc8705a4-1111'"),
    ).toBe(true);
    expect(
      isMissingPermissionMessage("No pending permission request with id 'elicit-7189ae22'"),
    ).toBe(false);
    expect(isMissingPermissionMessage("Missing required answer: Tempo")).toBe(false);
  });

  it("prefers the daemon user message", () => {
    const error = new Error("wrapped");
    Object.assign(error, { userMessage: "Request failed: MCP elicitation expired" });
    expect(permissionErrorText(error)).toBe("Request failed: MCP elicitation expired");
    expect(permissionErrorText(new Error("Missing required answer: Tempo"))).toBe(
      "Missing required answer: Tempo",
    );
  });
});
