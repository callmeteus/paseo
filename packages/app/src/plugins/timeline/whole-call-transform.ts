import { useMemo, useSyncExternalStore } from "react";
import {
  getToolCallFullDetailsVersion,
  readToolCallFullDetail,
  requestToolCallFullDetail,
  subscribeToolCallFullDetails,
} from "@/tool-calls/use-tool-call-full-detail";
import type { TimelineItemTransform } from "./model";

/**
 * Plugin transformers read tool call outputs (a task list plugin parses the tool's result), but
 * timeline pages send tool calls as previews with their outputs cut. A transformer that claims a
 * previewed call gets the whole call instead: the call is fetched once, the default row shows
 * until it arrives, and the projection reruns with it. Calls no plugin claims cost nothing.
 */
export function wrapTransformForWholeToolCalls(
  transform: TimelineItemTransform,
  host: { serverId: string; agentId: string },
): TimelineItemTransform {
  return (input) => {
    const { item } = input;
    if (item.type !== "tool_call" || item.detailPreview !== true) return transform(input);
    // Run on the preview only to learn whether a plugin claims this call.
    if (transform(input) === undefined) return undefined;
    const key = {
      serverId: host.serverId,
      agentId: host.agentId,
      callId: item.callId,
      ...(input.turnId ? { turnId: input.turnId } : {}),
    };
    const whole = readToolCallFullDetail(key);
    if (whole?.status === "ready") {
      const { detailPreview: _preview, ...rest } = item;
      return transform({
        ...input,
        item: {
          ...rest,
          detail: whole.detail,
          ...(whole.metadata ? { metadata: whole.metadata } : {}),
        },
      });
    }
    // The call is gone from the daemon: keep the default row rather than a card built from cut data.
    if (whole?.status === "missing") return undefined;
    requestToolCallFullDetail(key);
    return undefined;
  };
}

/** The installed transform, giving claiming plugins whole tool calls; see wrapTransformForWholeToolCalls. */
export function useWholeToolCallTransform(
  transform: TimelineItemTransform | undefined,
  serverId: string | undefined,
  agentId: string,
): TimelineItemTransform | undefined {
  // A new version is a newly cached call; a new transform identity makes the stream reproject.
  const version = useSyncExternalStore(
    subscribeToolCallFullDetails,
    getToolCallFullDetailsVersion,
    getToolCallFullDetailsVersion,
  );
  return useMemo(() => {
    if (!transform || !serverId) return transform;
    void version;
    return wrapTransformForWholeToolCalls(transform, { serverId, agentId });
  }, [transform, serverId, agentId, version]);
}
