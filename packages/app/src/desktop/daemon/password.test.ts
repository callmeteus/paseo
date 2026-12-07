import { describe, expect, it } from "vitest";
import { validateDaemonPasswordDraft } from "./password";

describe("validateDaemonPasswordDraft", () => {
  it("rejects an empty password and a confirmation that does not match", () => {
    expect(validateDaemonPasswordDraft({ password: "", confirmation: "" })).toEqual({
      ok: false,
      reason: "empty",
    });
    expect(validateDaemonPasswordDraft({ password: "secret", confirmation: "other" })).toEqual({
      ok: false,
      reason: "mismatch",
    });
  });

  it("keeps the password verbatim, including surrounding spaces", () => {
    expect(validateDaemonPasswordDraft({ password: " secret ", confirmation: " secret " })).toEqual(
      {
        ok: true,
        password: " secret ",
      },
    );
  });
});
