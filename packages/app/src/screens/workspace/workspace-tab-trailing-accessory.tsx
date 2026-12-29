import { Fragment, useMemo, type ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import ArrowLeftToLine from "lucide-react-native/icons/arrow-left-to-line";
import ArrowRightToLine from "lucide-react-native/icons/arrow-right-to-line";
import Copy from "lucide-react-native/icons/copy";
import CopyX from "lucide-react-native/icons/copy-x";
import Download from "lucide-react-native/icons/download";
import Ellipsis from "lucide-react-native/icons/ellipsis";
import FolderInput from "lucide-react-native/icons/folder-input";
import FolderPlus from "lucide-react-native/icons/folder-plus";
import Pencil from "lucide-react-native/icons/pencil";
import RotateCw from "lucide-react-native/icons/rotate-cw";
import Split from "lucide-react-native/icons/split";
import Trash2 from "lucide-react-native/icons/trash-2";
import X from "lucide-react-native/icons/x";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { FilePanelOpenWithMenu } from "@/file-panels";
import type { WorkspaceTabMenuEntry } from "@/screens/workspace/workspace-tab-menu";
import { OpenInFileManagerMenuItem } from "@/workspace/open-in-file-manager/menu-item";
import { DownloadFileMenuItem } from "@/workspace/download-file/menu-item";
import { parentDirectory } from "@/add-project-flow/options";
import type { Theme } from "@/styles/theme";

const ThemedEllipsis = withUnistyles(Ellipsis);
const ThemedCopy = withUnistyles(Copy);
const ThemedRotateCw = withUnistyles(RotateCw);
const ThemedArrowLeftToLine = withUnistyles(ArrowLeftToLine);
const ThemedArrowRightToLine = withUnistyles(ArrowRightToLine);
const ThemedCopyX = withUnistyles(CopyX);
const ThemedPencil = withUnistyles(Pencil);
const ThemedFolderInput = withUnistyles(FolderInput);
const ThemedFolderPlus = withUnistyles(FolderPlus);
const ThemedDownload = withUnistyles(Download);
const ThemedSplit = withUnistyles(Split);
const ThemedTrash2 = withUnistyles(Trash2);
const ThemedX = withUnistyles(X);

const mutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

function mobileTabMenuTriggerStyle({ open, pressed }: { open?: boolean; pressed?: boolean }) {
  return [
    styles.mobileTabMenuTrigger,
    (Boolean(open) || Boolean(pressed)) && styles.mobileTabMenuTriggerActive,
  ];
}

function MobileTabDropdownMenuItem({
  entry,
}: {
  entry: Extract<WorkspaceTabMenuEntry, { kind: "item" }>;
}) {
  const leading = useMemo(() => {
    switch (entry.icon) {
      case "copy":
        return <ThemedCopy size={16} uniProps={mutedColorMapping} />;
      case "rotate-cw":
        return <ThemedRotateCw size={16} uniProps={mutedColorMapping} />;
      case "arrow-left-to-line":
        return <ThemedArrowLeftToLine size={16} uniProps={mutedColorMapping} />;
      case "arrow-right-to-line":
        return <ThemedArrowRightToLine size={16} uniProps={mutedColorMapping} />;
      case "copy-x":
        return <ThemedCopyX size={16} uniProps={mutedColorMapping} />;
      case "pencil":
        return <ThemedPencil size={16} uniProps={mutedColorMapping} />;
      case "folder-input":
        return <ThemedFolderInput size={16} uniProps={mutedColorMapping} />;
      case "folder-plus":
        return <ThemedFolderPlus size={16} uniProps={mutedColorMapping} />;
      case "split":
        return <ThemedSplit size={16} uniProps={mutedColorMapping} />;
      case "download":
        return <ThemedDownload size={16} uniProps={mutedColorMapping} />;
      case "trash-2":
        return <ThemedTrash2 size={16} uniProps={mutedColorMapping} />;
      case "x":
        return <ThemedX size={16} uniProps={mutedColorMapping} />;
      default:
        return undefined;
    }
  }, [entry.icon]);
  const trailing = useMemo(
    () => (entry.hint ? <Text style={styles.menuItemHint}>{entry.hint}</Text> : undefined),
    [entry.hint],
  );
  return (
    <DropdownMenuItem
      testID={entry.testID}
      disabled={entry.disabled}
      destructive={entry.destructive}
      onSelect={entry.onSelect}
      tooltip={entry.tooltip}
      leading={leading}
      trailing={trailing}
    >
      {entry.label}
    </DropdownMenuItem>
  );
}

export function MobileTabTrailingAccessory({
  menuTestIDBase,
  presentationLabel,
  menuEntries,
  openWith,
  serverId,
  workspaceId,
  fileMenu,
}: {
  menuTestIDBase: string;
  presentationLabel: string;
  menuEntries: WorkspaceTabMenuEntry[];
  /** A file tab's "Open with…" row and its page. */
  openWith?: FilePanelOpenWithMenu;
  serverId?: string | null;
  workspaceId?: string | null;
  /** A file tab's reveal, open, download and copy rows. */
  fileMenu?: ReactElement | null;
}): ReactElement {
  const { t } = useTranslation();
  return (
    <DropdownMenu compactMode="sheet">
      <DropdownMenuTrigger
        testID={`${menuTestIDBase}-trigger`}
        accessibilityRole="button"
        accessibilityLabel={t("workspace.tabs.menu.openFor", { label: presentationLabel })}
        hitSlop={8}
        style={mobileTabMenuTriggerStyle}
      >
        <ThemedEllipsis size={14} uniProps={mutedColorMapping} />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="bottom"
        align="end"
        width={220}
        sheetTitle={presentationLabel}
        pages={openWith?.pages}
        testID={menuTestIDBase}
      >
        {menuEntries.map((entry) => {
          if (entry.kind === "separator") return <DropdownMenuSeparator key={entry.key} />;
          if (entry.kind === "file-actions") {
            return <Fragment key={entry.key}>{fileMenu}</Fragment>;
          }
          if (entry.kind === "file-panel-open-with") {
            return <Fragment key={entry.key}>{openWith?.trigger}</Fragment>;
          }
          if (entry.kind === "file-download") {
            return (
              <DownloadFileMenuItem
                key={entry.key}
                surface="dropdown"
                path={entry.path}
                serverId={serverId}
                workspaceId={workspaceId}
                label={entry.label}
                testID={entry.testID}
              />
            );
          }
          if (entry.kind === "file-open-directory") {
            return (
              <OpenInFileManagerMenuItem
                key={entry.key}
                surface="dropdown"
                path={parentDirectory(entry.path) ?? "."}
                serverId={serverId}
                workspaceId={workspaceId}
                label={entry.label}
                testID={entry.testID}
              />
            );
          }
          return <MobileTabDropdownMenuItem key={entry.key} entry={entry} />;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const styles = StyleSheet.create((theme) => ({
  mobileTabMenuTrigger: {
    width: 28,
    height: 28,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  mobileTabMenuTriggerActive: {
    backgroundColor: theme.colors.surface2,
  },
  menuItemHint: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
