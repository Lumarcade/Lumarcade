import { IconFilterOff } from "@tabler/icons-react";
import type { TFunction } from "i18next";
import type { EmptyStateConfig } from "./PhotoListView";

export function filteredEmptyState(t: TFunction, reset: () => void): EmptyStateConfig {
  return {
    filtered: true,
    icon: <IconFilterOff size={40} />,
    title: t("timelinefilter.empty.title"),
    description: t("timelinefilter.empty.hint"),
    actionLabel: t("timelinefilter.empty.action"),
    onAction: reset,
  };
}
