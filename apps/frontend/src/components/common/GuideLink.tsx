import { Anchor } from "@mantine/core";
import React from "react";
import { useTranslation } from "react-i18next";

export function GuideLink({ anchor }: Readonly<{ anchor?: string }>) {
  const { t } = useTranslation();
  const href = `https://lumarcade.asia/guide/${anchor ? `#${anchor}` : ""}`;
  return (
    <Anchor href={href} target="_blank" rel="noopener noreferrer" size="sm">
      {t("settings.guidelink")}
    </Anchor>
  );
}
