import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import Download from "lucide-react-native/icons/download";
import { withUnistyles } from "react-native-unistyles";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { useFileDownload } from "@/hooks/use-file-download";
import { useWorkspaceFields } from "@/stores/session-store-hooks";
import type { Theme } from "@/styles/theme";

interface DownloadFileMenuItemProps {
  path: string;
  serverId?: string | null;
  workspaceId?: string | null;
  testID: string;
  surface?: "context" | "dropdown";
  label?: string;
}

const ThemedDownload = withUnistyles(Download);

const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

const leadingIcon = <ThemedDownload size={14} uniProps={foregroundMutedColorMapping} />;

export function DownloadFileMenuItem({
  path,
  serverId,
  workspaceId,
  testID,
  surface = "dropdown",
  label,
}: DownloadFileMenuItemProps) {
  if (!serverId) {
    return null;
  }
  return (
    <DownloadFileMenuItemInner
      path={path}
      serverId={serverId}
      workspaceId={workspaceId}
      testID={testID}
      surface={surface}
      label={label}
    />
  );
}

function DownloadFileMenuItemInner({
  path,
  serverId,
  workspaceId,
  testID,
  surface,
  label,
}: DownloadFileMenuItemProps & { serverId: string }) {
  const { t } = useTranslation();
  const workspaceDirectory =
    useWorkspaceFields(
      serverId,
      workspaceId ?? null,
      (workspace) => workspace.workspaceDirectory,
    ) ?? "";
  const target = useMemo(
    () => resolveFilePreviewReadTarget({ path, workspaceRoot: workspaceDirectory }),
    [path, workspaceDirectory],
  );
  const downloadFile = useFileDownload({
    serverId,
    workspaceId,
    workspaceRoot: target?.cwd ?? workspaceDirectory,
  });
  const download = useCallback(() => {
    if (!target) {
      return;
    }
    downloadFile({
      fileName: target.path.split(/[\\/]/).pop() ?? target.path,
      path: target.path,
    });
  }, [downloadFile, target]);

  if (!target) {
    return null;
  }

  const resolvedLabel = label ?? t("workspace.fileActions.download");
  if (surface === "context") {
    return (
      <ContextMenuItem testID={testID} leading={leadingIcon} onSelect={download}>
        {resolvedLabel}
      </ContextMenuItem>
    );
  }
  return (
    <DropdownMenuItem testID={testID} leading={leadingIcon} onSelect={download}>
      {resolvedLabel}
    </DropdownMenuItem>
  );
}
