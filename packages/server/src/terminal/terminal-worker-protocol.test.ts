import { describe, expect, it } from "vitest";
import {
  classifyTerminalWorkerProtocol,
  TERMINAL_WORKER_PROTOCOL_VERSION,
} from "./terminal-worker-protocol.js";

describe("classifyTerminalWorkerProtocol", () => {
  it("rejects the unreleased cell protocol without a draining adapter", () => {
    expect(classifyTerminalWorkerProtocol(1, 2)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(2, 3)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(3, 4)).toBe("obsolete");
    expect(classifyTerminalWorkerProtocol(4, 5)).toBe("obsolete");
  });
  it.each([
    [7, "current"],
    [6, "previous"],
    [5, "obsolete"],
    [4, "obsolete"],
    [-1, "obsolete"],
    [8, "newer"],
    // A version this daemon cannot read comes from a Paseo it does not know.
    ["7", "newer"],
    [4.5, "newer"],
    [Number.NaN, "newer"],
    [undefined, "newer"],
  ])("a worker reporting %s to a daemon at 7 is %s", (reported, fit) => {
    expect(classifyTerminalWorkerProtocol(reported, 7)).toBe(fit);
  });
});

it("drains v10 workers under v11 and cuts v8, v9, and <= v7", () => {
  expect(TERMINAL_WORKER_PROTOCOL_VERSION).toBe(11);
  expect(classifyTerminalWorkerProtocol(11)).toBe("current");
  expect(classifyTerminalWorkerProtocol(10)).toBe("previous");
  expect(classifyTerminalWorkerProtocol(9)).toBe("obsolete");
  expect(classifyTerminalWorkerProtocol(8)).toBe("obsolete");
  expect(classifyTerminalWorkerProtocol(7)).toBe("obsolete");
  expect(classifyTerminalWorkerProtocol(12)).toBe("newer");
  // COMPAT(terminal-worker-v8-drain): a v10 daemon still drains v8.
  expect(classifyTerminalWorkerProtocol(10, 10)).toBe("current");
  expect(classifyTerminalWorkerProtocol(9, 10)).toBe("previous");
  expect(classifyTerminalWorkerProtocol(8, 10)).toBe("previous");
  expect(classifyTerminalWorkerProtocol(7, 10)).toBe("obsolete");
  // Downgrade safety: older v8, v9, and v10 daemons classify a v11 worker as newer and never connect.
  expect(classifyTerminalWorkerProtocol(11, 8)).toBe("newer");
  expect(classifyTerminalWorkerProtocol(11, 9)).toBe("newer");
  expect(classifyTerminalWorkerProtocol(11, 10)).toBe("newer");
});
