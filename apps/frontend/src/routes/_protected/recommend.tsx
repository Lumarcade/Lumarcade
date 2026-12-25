import { Alert } from "@mantine/core";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { MemoryFeed } from "../../components/memories/MemoryFeed";
import { PageBody } from "../../components/PageBody";
import { PageHeader } from "../../components/PageHeader";
import { isPrivateDoor } from "../../util/privateDoor";

export const Route = createFileRoute("/_protected/recommend")({ component: Recommendations });

function Recommendations() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("hub.recommend")} />
      <PageBody>{isPrivateDoor() ? <Alert>{t("hub.private")}</Alert> : <MemoryFeed />}</PageBody>
    </>
  );
}
