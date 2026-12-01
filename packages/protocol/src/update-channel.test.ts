import { describe, expect, it } from "vitest";
import {
  DEFAULT_UPDATE_CHANNEL,
  parseUpdateChannel,
  resolveUpdateChannel,
} from "./update-channel.js";

describe("parseUpdateChannel", () => {
  it("accepts the three channels and rejects anything else", () => {
    expect(parseUpdateChannel("stable")).toBe("stable");
    expect(parseUpdateChannel("beta")).toBe("beta");
    expect(parseUpdateChannel("homolog")).toBe("homolog");
    expect(parseUpdateChannel("nightly")).toBeNull();
    expect(parseUpdateChannel("HOMOLOG")).toBeNull();
    expect(parseUpdateChannel(undefined)).toBeNull();
  });
});

describe("resolveUpdateChannel", () => {
  it("prefers env over persisted config", () => {
    expect(resolveUpdateChannel({ env: "homolog", persisted: "beta" })).toBe("homolog");
    expect(resolveUpdateChannel({ env: "stable", persisted: "homolog" })).toBe("stable");
  });

  it("uses persisted config when env is absent or invalid", () => {
    expect(resolveUpdateChannel({ persisted: "homolog" })).toBe("homolog");
    expect(resolveUpdateChannel({ env: "nightly", persisted: "beta" })).toBe("beta");
  });

  it("falls back to stable", () => {
    expect(resolveUpdateChannel({})).toBe(DEFAULT_UPDATE_CHANNEL);
    expect(resolveUpdateChannel({ env: "", persisted: "nope" })).toBe("stable");
  });
});
