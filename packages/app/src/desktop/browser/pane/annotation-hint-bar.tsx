import { useCallback, useMemo } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import ChevronDown from "lucide-react-native/icons/chevron-down";
import X from "lucide-react-native/icons/x";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface QueuedEditView {
  id: string;
  label: string;
  comment: string;
}

export function AnnotationHintBar({
  isSelecting,
  queuedEdits,
  onCancel,
  onSend,
  onRemove,
  onClearAll,
}: {
  isSelecting: boolean;
  queuedEdits: readonly QueuedEditView[];
  onCancel: () => void;
  onSend: () => void;
  onRemove: (id: string) => void;
  onClearAll: () => void;
}) {
  const { t } = useTranslation();

  const chevronStyle = useCallback(
    ({ hovered, pressed, open }: { hovered?: boolean; pressed?: boolean; open?: boolean }) =>
      [
        styles.chevronButton,
        hovered || pressed || open ? styles.chevronButtonHovered : null,
      ] as StyleProp<ViewStyle>,
    [],
  );

  const queuedRows = useMemo(
    () =>
      queuedEdits.map((edit) => ({
        id: edit.id,
        label: edit.label,
        comment: edit.comment,
        onSelect: () => onRemove(edit.id),
      })),
    [onRemove, queuedEdits],
  );

  return (
    <View style={styles.hintBar}>
      {isSelecting ? (
        <Button
          accessibilityLabel={t("workspace.browser.controls.cancelSelector")}
          leftIcon={closeButtonIcon}
          onPress={onCancel}
          size="sm"
          style={styles.cancelButton}
          variant="ghost"
        />
      ) : null}
      <View style={styles.hintTextWrap}>
        <Text numberOfLines={1} style={styles.hintText}>
          <Text style={styles.hintEmphasis}>{t("workspace.browser.hint.click")}</Text>
          {t("workspace.browser.hint.or")}
          <Text style={styles.hintEmphasis}>{t("workspace.browser.hint.drag")}</Text>
          {t("workspace.browser.hint.area")}
        </Text>
      </View>
      {queuedEdits.length > 0 ? (
        <View style={styles.sendGroup}>
          <Button onPress={onSend} size="sm" variant="default">
            {t("workspace.browser.annotate.sendCount", { count: queuedEdits.length })}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              accessibilityLabel={t("workspace.browser.annotate.queueTitle")}
              style={chevronStyle}
            >
              {chevronIcon}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              maxHeight={280}
              minWidth={260}
              scrollable
              side="bottom"
            >
              <DropdownMenuLabel>{t("workspace.browser.annotate.queueTitle")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {queuedRows.map((row) => (
                <DropdownMenuItem
                  closeOnSelect={false}
                  description={row.comment}
                  key={row.id}
                  onSelect={row.onSelect}
                  trailing={removeIcon}
                >
                  {row.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem closeOnSelect={false} destructive onSelect={onClearAll}>
                {t("workspace.browser.annotate.clearAll")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </View>
      ) : null}
    </View>
  );
}

const ThemedCloseIcon = withUnistyles(X);
const ThemedChevronDown = withUnistyles(ChevronDown);
const iconMutedMapping = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});
const closeButtonIcon = <ThemedCloseIcon size={14} uniProps={iconMutedMapping} />;
const removeIcon = <ThemedCloseIcon size={14} uniProps={iconMutedMapping} />;
const chevronIcon = <ThemedChevronDown size={14} uniProps={iconMutedMapping} />;

const styles = StyleSheet.create((theme) => ({
  hintBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: 28,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.accent,
    backgroundColor: theme.colors.surface1,
  },
  cancelButton: {
    width: 24,
    height: 24,
  },
  hintTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  hintText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  hintEmphasis: {
    fontSize: theme.fontSize.sm,
    fontWeight: "600",
    color: theme.colors.foreground,
  },
  sendGroup: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  chevronButton: {
    width: 24,
    height: 24,
    borderRadius: theme.borderRadius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  chevronButtonHovered: {
    backgroundColor: theme.colors.surface2,
  },
}));
