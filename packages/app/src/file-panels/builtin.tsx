import { useWorkspace, useFileUrl } from "@getpaseo/plugin/client";
import type { BuiltinFilePanelProps } from "./panels";
import { useCallback, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ScrollView, Text, View } from "react-native";
import { MarkdownPreviewFind } from "./markdown-preview/preview-find";
import { isWeb } from "@/constants/platform";
import { usePaneFocus } from "@/panels/pane-context";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { StyleSheet } from "react-native-unistyles";
import { ZoomableImage } from "@/components/zoomable-viewport/image";
import { AssistantSelectionCopySurface } from "@/assistant-selection-copy/surface";
import { useAddSelectionToChat } from "@/composer/use-add-selection-to-chat";
import { useAddSelectionToSideChat } from "@/side-chat/use-add-selection";
import { useSessionStore } from "@/stores/session-store";
import { FileHtmlPreview } from "./html-preview";
import { FilePanelLoading } from "./loading";
import { FileMarkdownPreview } from "./markdown-preview";
import { TextFilePanel, type TextFilePreviewProps } from "./source/panel";
import { DocumentFrame } from "./document-frame";
import { VideoPreview } from "./video-preview";
import { DelimitedTextPreview } from "./table/delimited-preview";
import { WorkbookPreviewPanel } from "./table/workbook-panel";
import type { RenderingFilePanel, SourceFilePanel } from "./catalog";
import { useTranslation } from "react-i18next";
import { formatFileSize } from "@/utils/format-file-size";

/** Larger videos are not read into memory for a preview. */
const MAX_VIDEO_PREVIEW_BYTES = 512 * 1024 * 1024;

/** Source: the text file panel with no Preview, for text files no other built-in panel claims. */
function SourcePanel(props: BuiltinFilePanelProps) {
  return <TextFilePanel {...props} />;
}

/** Markdown: the text file panel with the rendered document as its Preview. */
function MarkdownPanel(props: BuiltinFilePanelProps) {
  return <TextFilePanel {...props} preview={MarkdownPreview} />;
}

/** HTML: the text file panel with the sandboxed page as its Preview. */
function HtmlPanel(props: BuiltinFilePanelProps) {
  return <TextFilePanel {...props} preview={HtmlPreview} />;
}

/** CSV/TSV: the text file panel with the parsed grid as its Preview. */
function TablePanel(props: BuiltinFilePanelProps) {
  return <TextFilePanel {...props} preview={DelimitedTextPreview} />;
}

/** XLSX/XLS: the workbook's sheets as a grid. Binary, so there is no Source beside it. */
function SpreadsheetPanel({ file }: BuiltinFilePanelProps) {
  return <WorkbookPreviewPanel file={file} />;
}

/** PDF: the file's local URL rendered by the platform's document viewer. */
function PdfPanel({ file }: BuiltinFilePanelProps) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  return <DocumentFrame url={url.url} testID="pdf-file-preview" />;
}

/**
 * Video: the file's local URL in a player. The whole file is read into memory first, so very large
 * videos stay download-only.
 */
function VideoPanel({ file }: BuiltinFilePanelProps) {
  if (file.size > MAX_VIDEO_PREVIEW_BYTES) return <VideoTooLarge size={file.size} />;
  return <VideoFilePreview file={file} />;
}

function VideoFilePreview({ file }: Pick<BuiltinFilePanelProps, "file">) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  return <VideoPreview url={url.url} testID="video-file-preview" />;
}

function VideoTooLarge({ size }: { size: number }) {
  const { t } = useTranslation();
  return (
    <View style={styles.centerState} testID="video-file-too-large">
      <Text style={styles.mutedText}>{t("panels.file.tooLargeToDisplay")}</Text>
      <Text style={styles.mutedText}>{formatFileSize(size)}</Text>
    </View>
  );
}

/** Shows Loading until the rendered Markdown has laid out once; later edits keep the content. */
function MarkdownPreview({ text, params, workspaceId, host }: TextFilePreviewProps) {
  const client = useSessionStore((state) => state.sessions[host.id]?.client ?? null);
  const workspaceRoot = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const [rendered, setRendered] = useState(false);
  const handleLayout = useCallback(() => setRendered(true), []);
  const { addSelection, canAddSelection } = useAddSelectionToChat({
    serverId: host.id,
    workspaceId,
  });
  const sideSelection = useAddSelectionToSideChat({
    serverId: host.id,
    workspaceId,
  });
  const contentRef = useRef<View | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);
  const { isInteractive } = usePaneFocus();
  const panelActive = useRetainedPanelActive();
  const handleContentKeyDown = useCallback(
    (event: ReactKeyboardEvent) => {
      if (!isWeb || !isInteractive || !panelActive) return;
      const target = event.target as Element | null;
      if (target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        const node = contentRef.current as unknown as HTMLElement | null;
        if (node && typeof window !== "undefined" && window.getSelection) {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(node);
          selection?.removeAllRanges();
          selection?.addRange(range);
        }
      }
    },
    [isInteractive, panelActive],
  );
  const previewRootRef = useRef<HTMLElement | null>(null);
  const previewScrollRef = useRef<HTMLElement | null>(null);
  const setScrollRef = useCallback((event: { currentTarget: unknown }) => {
    if (isWeb) previewScrollRef.current = event.currentTarget as HTMLElement;
  }, []);
  const setContentRef = useCallback((node: View | null) => {
    contentRef.current = node;
    if (isWeb) previewRootRef.current = node as unknown as HTMLElement;
  }, []);
  return (
    <View style={styles.container}>
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        showsVerticalScrollIndicator
        onLayout={setScrollRef}
      >
        <View
          ref={setContentRef}
          onLayout={handleLayout}
          {...(isWeb ? { onKeyDown: handleContentKeyDown } : {})}
        >
          <AssistantSelectionCopySurface
            onAddSelectionToChat={canAddSelection ? addSelection : undefined}
            onAddSelectionToSideChat={
              sideSelection.canAddSelection ? sideSelection.addSelection : undefined
            }
          >
            <FileMarkdownPreview
              source={text}
              filePath={params.path}
              workspaceRoot={workspaceRoot ?? ""}
              client={client}
              serverId={host.id}
            />
          </AssistantSelectionCopySurface>
        </View>
      </ScrollView>
      <MarkdownPreviewFind root={previewRootRef} scrollContainer={previewScrollRef} />
      {rendered ? null : <FilePanelLoading />}
    </View>
  );
}

/** The page owns its scrolling, so there is no ScrollView around it. */
function HtmlPreview({ text }: TextFilePreviewProps) {
  return (
    <View style={styles.container}>
      <FileHtmlPreview html={text} testID="file-html-preview" />
    </View>
  );
}

function ImagePanel({ file }: BuiltinFilePanelProps) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <FilePanelLoading />;
  if (url.status === "error") return <FilePanelError message={url.error.message} />;
  return <ZoomableImage uri={url.url} testID="image-file-preview" />;
}

function FilePanelError({ message }: { message: string }) {
  return (
    <View style={styles.centerState}>
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

const components = {
  "builtin:markdown": MarkdownPanel,
  "builtin:html": HtmlPanel,
  "builtin:image": ImagePanel,
  "builtin:table": TablePanel,
  "builtin:spreadsheet": SpreadsheetPanel,
  "builtin:pdf": PdfPanel,
  "builtin:video": VideoPanel,
  "builtin:source": SourcePanel,
};

export function BuiltinFilePanelView({
  panel,
  ...props
}: BuiltinFilePanelProps & { panel: RenderingFilePanel | SourceFilePanel }) {
  const Component = components[panel.id];
  return <Component {...props} />;
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  centerState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: theme.spacing[4],
  },
  mutedText: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
  errorText: {
    color: theme.colors.destructive,
    fontSize: theme.fontSize.base,
    textAlign: "center",
  },
}));
