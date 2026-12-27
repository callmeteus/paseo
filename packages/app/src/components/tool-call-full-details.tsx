import type { ToolCallDetail } from "@getpaseo/protocol/agent-types";
import { View, type StyleProp, type ViewStyle } from "react-native";
import {
  useToolCallFullDetail,
  type ToolCallFullDetailKey,
} from "@/tool-calls/use-tool-call-full-detail";
import { McpAppFrame } from "./mcp-app-frame";
import {
  readMcpAppHtml,
  readMcpAppResult,
  readMcpToolName,
  readUnknownDetail,
  shouldRenderMcpApp,
  type ToolCallViewStatus,
} from "./mcp-app-detail";
import { ToolCallDetailsContent } from "./tool-call-details";

interface ToolCallFullDetailsProps {
  fetchKey: ToolCallFullDetailKey;
  toolName: string;
  status: ToolCallViewStatus;
  /** What the page sent: shown at once, and kept if the whole call cannot be fetched. */
  previewDetail: ToolCallDetail | undefined;
  errorText?: string;
  maxHeight?: number;
  fillAvailableHeight?: boolean;
  /** Set by inline desktop details, which render an MCP App; the compact sheet shows its data. */
  mcpAppFrameStyle?: StyleProp<ViewStyle>;
}

/**
 * Details of a tool call whose page row is a preview (`detailPreview`). Mounted only while the
 * call is open, so the whole call is requested only for calls the user looks at.
 */
export function ToolCallFullDetails({
  fetchKey,
  toolName,
  status,
  previewDetail,
  errorText,
  maxHeight,
  fillAvailableHeight,
  mcpAppFrameStyle,
}: ToolCallFullDetailsProps) {
  const full = useToolCallFullDetail(fetchKey);
  const ready = full?.status === "ready" ? full : null;
  const detail = ready ? ready.detail : previewDetail;

  if (ready && mcpAppFrameStyle) {
    const html = readMcpAppHtml(ready.metadata);
    const unknownDetail = readUnknownDetail(ready.detail);
    const result = readMcpAppResult(ready.metadata) ?? unknownDetail.result;
    if (html && shouldRenderMcpApp(html, status, result)) {
      return (
        <View style={mcpAppFrameStyle}>
          <McpAppFrame
            html={html}
            input={unknownDetail.input}
            result={result}
            toolName={readMcpToolName(ready.metadata, toolName)}
          />
        </View>
      );
    }
  }

  return (
    <ToolCallDetailsContent
      toolName={toolName}
      detail={detail}
      errorText={errorText}
      maxHeight={maxHeight}
      fillAvailableHeight={fillAvailableHeight}
      showLoadingSkeleton={full?.status === "loading" && !previewDetail}
    />
  );
}
