import { describe, expect, it } from "vitest";
import { orderBySavedHostTabOrder } from "./host-tab-order-store";

describe("orderBySavedHostTabOrder", () => {
  it("keeps incoming order when nothing has been saved", () => {
    expect(
      orderBySavedHostTabOrder([{ serverId: "b" }, { serverId: "a" }], [], (host) => host.serverId),
    ).toEqual([{ serverId: "b" }, { serverId: "a" }]);
  });

  it("puts saved ids first and leaves unknown ids at the end", () => {
    expect(
      orderBySavedHostTabOrder(
        [{ serverId: "c" }, { serverId: "a" }, { serverId: "b" }],
        ["b", "a"],
        (host) => host.serverId,
      ),
    ).toEqual([{ serverId: "b" }, { serverId: "a" }, { serverId: "c" }]);
  });
});
