import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";

const HOST_TAB_ORDER_STORAGE_KEY = "paseo:host-tab-order";

const HostTabOrderSchema = z.strictObject({
  order: z.array(z.string()),
});

interface HostTabOrderStoreState {
  order: string[];
  setOrder: (order: string[]) => void;
}

/** A saved drag order wins; ids missing from it keep their incoming relative order at the end. */
export function orderBySavedHostTabOrder<T>(
  items: readonly T[],
  savedOrder: readonly string[],
  serverId: (item: T) => string,
): T[] {
  if (savedOrder.length === 0) return items.slice();
  const rank = new Map(savedOrder.map((id, index) => [id, index]));
  const last = Number.MAX_SAFE_INTEGER;
  return items.slice().sort((left, right) => {
    const leftRank = rank.get(serverId(left)) ?? last;
    const rightRank = rank.get(serverId(right)) ?? last;
    return leftRank - rightRank;
  });
}

/** The order the user dragged the host tabs into. Empty means local-first registry order. */
export const useHostTabOrderStore = create<HostTabOrderStoreState>()(
  persist(
    (set) => ({
      order: [],
      setOrder: (order) => set({ order }),
    }),
    {
      name: HOST_TAB_ORDER_STORAGE_KEY,
      version: 1,
      storage: createValidatedPersistStorage(AsyncStorage, HostTabOrderSchema),
      partialize: (state) => ({ order: state.order }),
    },
  ),
);
