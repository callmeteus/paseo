import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Text, View, type ViewStyle } from "react-native";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { EditingTextInput as TextInput } from "@/components/ui/text-input";
import { getOverlayRoot } from "@/lib/overlay-root";
import { truncateText, type BrowserElementAnnotation } from "./annotation-attachment";
import type { BrowserElementSelection } from "./element-selector.electron";

export function BrowserElementAnnotationCard({
  anchor,
  selection,
  batchEdits,
  onBatchEditsChange,
  onSubmit,
  onCancel,
}: {
  anchor: HTMLElement | null;
  selection: BrowserElementSelection;
  batchEdits: boolean;
  onBatchEditsChange: (value: boolean) => void;
  onSubmit: (annotation: BrowserElementAnnotation) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const bounds = useElementBounds(anchor);
  const [comment, setComment] = useState("");
  const commentRef = useRef(comment);
  commentRef.current = comment;

  const handleSubmit = useCallback(() => {
    onSubmit({ comment: commentRef.current });
  }, [onSubmit]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
        return;
      }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.stopPropagation();
        handleSubmit();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [handleSubmit, onCancel]);

  const elementText = truncateText(selection.text.trim().replace(/\s+/g, " "), 60);
  let elementLabel = selection.tag;
  if (selection.area) {
    elementLabel = `${t("composer.attachments.area")} · ${selection.boundingRect.width}×${selection.boundingRect.height}`;
  } else if (elementText) {
    elementLabel = `${selection.tag} · ${elementText}`;
  }

  if (!bounds) {
    return null;
  }

  return createPortal(
    <View style={[styles.annotationOverlay, bounds]} pointerEvents="box-none">
      <View style={styles.annotationCard}>
        <View style={styles.annotationHeader}>
          <Text numberOfLines={1} style={styles.annotationTitle}>
            {t("workspace.browser.annotate.title")}
          </Text>
          <Button
            accessibilityLabel={t("workspace.browser.annotate.cancel")}
            leftIcon={closeButtonIcon}
            onPress={onCancel}
            size="sm"
            style={styles.annotationCloseButton}
            variant="ghost"
          />
        </View>
        <Text numberOfLines={1} style={styles.annotationElement}>
          {elementLabel}
        </Text>
        <ThemedAnnotationInput
          accessibilityLabel={t("workspace.browser.annotate.placeholder")}
          autoFocus
          multiline
          onChangeText={setComment}
          placeholder={t("workspace.browser.annotate.placeholder")}
          style={styles.annotationInput}
          uniProps={annotationInputMapping}
          initialValue={comment}
        />
        <View style={styles.batchRow}>
          <Text style={styles.batchLabel}>{t("workspace.browser.annotate.batchEdits")}</Text>
          <Switch
            accessibilityLabel={t("workspace.browser.annotate.batchEdits")}
            onValueChange={onBatchEditsChange}
            value={batchEdits}
          />
        </View>
        <View style={styles.annotationActions}>
          <Button variant="ghost" onPress={onCancel}>
            {t("workspace.browser.annotate.cancel")}
          </Button>
          <Button variant="default" onPress={handleSubmit}>
            {t("workspace.browser.annotate.submit")}
          </Button>
        </View>
      </View>
    </View>,
    getOverlayRoot(),
  );
}

function useElementBounds(element: HTMLElement | null): ViewStyle | null {
  const [bounds, setBounds] = useState<ViewStyle | null>(null);

  useLayoutEffect(() => {
    if (!element) {
      setBounds(null);
      return;
    }
    const update = () => {
      const rect = element.getBoundingClientRect();
      setBounds({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [element]);

  return bounds;
}

const ThemedCloseIcon = withUnistyles(X);
const ThemedAnnotationInput = withUnistyles(TextInput);
const iconForegroundMutedMapping = (theme: { colors: { foregroundMuted: string } }) => ({
  color: theme.colors.foregroundMuted,
});
const annotationInputMapping = (theme: { colors: { foregroundMuted: string } }) => ({
  placeholderTextColor: theme.colors.foregroundMuted,
});
const closeButtonIcon = <ThemedCloseIcon size={16} uniProps={iconForegroundMutedMapping} />;

const styles = StyleSheet.create((theme) => ({
  annotationOverlay: {
    position: "absolute",
    zIndex: 1,
    padding: theme.spacing[3],
    alignItems: "center",
    justifyContent: "flex-end",
  },
  annotationCard: {
    width: "100%",
    maxWidth: 420,
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  annotationHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  annotationTitle: {
    flex: 1,
    fontSize: theme.fontSize.base,
    fontWeight: "600",
    color: theme.colors.foreground,
  },
  annotationCloseButton: {
    width: 24,
    height: 24,
  },
  annotationElement: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  annotationInput: {
    minHeight: 64,
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[2],
    textAlignVertical: "top",
  },
  batchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: theme.spacing[2],
  },
  batchLabel: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  annotationActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: theme.spacing[2],
  },
}));
