import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { SidebarCalloutDescriptionText } from "@/components/sidebar-callout";
import { useSidebarCallouts } from "@/contexts/sidebar-callout-context";
import { useStableEvent } from "@/hooks/use-stable-event";
import { otaUpdateCalloutDismissalKey } from "@/updates/ota-update-state";
import { useOtaUpdates } from "@/updates/use-ota-updates";

export function OtaUpdateCalloutSource() {
  const { t } = useTranslation();
  const callouts = useSidebarCallouts();
  const { isEnabled, isUpdatePending, downloadedUpdateId, isRestarting, restartToUpdate } =
    useOtaUpdates();

  const restart = useStableEvent(() => {
    void restartToUpdate();
  });

  useEffect(() => {
    if (!isEnabled || !isUpdatePending) {
      return undefined;
    }

    return callouts.show({
      id: "ota-update",
      dismissalKey: otaUpdateCalloutDismissalKey(downloadedUpdateId),
      priority: 200,
      title: t("ota.updates.callout.title"),
      description: (
        <SidebarCalloutDescriptionText>
          {t("ota.updates.callout.description")}
        </SidebarCalloutDescriptionText>
      ),
      actions: [
        {
          label: t("ota.updates.callout.restart"),
          onPress: restart,
          variant: "primary",
          disabled: isRestarting,
          loading: isRestarting,
        },
      ],
      testID: "ota-update-callout",
    });
  }, [callouts, downloadedUpdateId, isEnabled, isRestarting, isUpdatePending, restart, t]);

  return null;
}
