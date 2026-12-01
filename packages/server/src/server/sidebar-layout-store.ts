import { promises as fs } from "node:fs";
import path from "node:path";
import type { Logger } from "pino";
import { SidebarLayoutSchema, type SidebarLayout } from "@getpaseo/protocol/messages";
import { writeJsonFileAtomic } from "./atomic-file.js";

type SidebarLayoutListener = (layout: SidebarLayout) => void;

function updatedAtMs(updatedAt: string): number {
  const ms = Date.parse(updatedAt);
  return Number.isFinite(ms) ? ms : 0;
}

function isIncomingNewer(incoming: SidebarLayout, current: SidebarLayout | null): boolean {
  if (!current) return true;
  return updatedAtMs(incoming.updatedAt) >= updatedAtMs(current.updatedAt);
}

/**
 * Host-wide sidebar and grouped host-tab order. Clients last-write-wins by
 * `updatedAt` so desktop, web, and other devices of this daemon share one layout.
 */
export class SidebarLayoutStore {
  private readonly filePath: string;
  private readonly listeners = new Set<SidebarLayoutListener>();
  private loaded: SidebarLayout | null | undefined;
  private tail = Promise.resolve();

  constructor(
    private readonly options: {
      paseoHome: string;
      logger: Logger;
    },
  ) {
    this.filePath = path.join(options.paseoHome, "sidebar-layout.json");
  }

  subscribe(listener: SidebarLayoutListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get(): Promise<SidebarLayout | null> {
    return this.serialized(() => this.getUnlocked());
  }

  set(incoming: SidebarLayout): Promise<SidebarLayout> {
    return this.serialized(async () => {
      const current = await this.getUnlocked();
      if (!isIncomingNewer(incoming, current)) {
        return current ?? incoming;
      }
      const parsed = SidebarLayoutSchema.parse(incoming);
      await writeJsonFileAtomic(this.filePath, parsed);
      this.loaded = parsed;
      this.notify(parsed);
      return parsed;
    });
  }

  private notify(layout: SidebarLayout): void {
    for (const listener of this.listeners) {
      listener(layout);
    }
  }

  private serialized<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async getUnlocked(): Promise<SidebarLayout | null> {
    if (this.loaded !== undefined) return this.loaded;
    try {
      const parsed = SidebarLayoutSchema.safeParse(
        JSON.parse(await fs.readFile(this.filePath, "utf8")),
      );
      if (!parsed.success) {
        this.options.logger.warn(
          { filePath: this.filePath, error: parsed.error.message },
          "Ignoring invalid sidebar layout file",
        );
        this.loaded = null;
        return null;
      }
      this.loaded = parsed.data;
      return parsed.data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        this.options.logger.warn(
          { err: error, filePath: this.filePath },
          "Failed to read sidebar layout",
        );
      }
      this.loaded = null;
      return null;
    }
  }
}
