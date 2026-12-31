/**
 * Unified Stacks & Duplicates page - combines both functionalities with tabs.
 *
 * This page provides a unified interface for:
 * - Duplicates: Finding and removing duplicate photos to save storage space
 * - Stacks: Organizing related photos together (bursts, brackets, manual stacks)
 */
import { countListedStacks } from "@librephotos/api-client";
import { Button, Group, Tabs } from "@mantine/core";
import { IconRobot, IconShieldCheck } from "@tabler/icons-react";
import { createFileRoute, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useDuplicateStatsQuery } from "../../api_client/duplicates";
import { useStackStatsQuery } from "../../api_client/stacks";
import { SwipeCleanupEntry } from "../../components/album/SwipeCleanup";
import { PageTabs } from "../../components/common/PageTabs";
import { PageBody } from "../../components/PageBody";
import { PageHeader } from "../../components/PageHeader";
import { IngestModeCard } from "../../components/settings/IngestModeCard";
import { DuplicatesPageContent } from "../../components/stacks-duplicates/DuplicatesPageContent";
import { IntegrityPageContent } from "../../components/stacks-duplicates/IntegrityPageContent";
import { StacksPageContent } from "../../components/stacks-duplicates/StacksPageContent";

type StacksDuplicatesSearchParams = {
  type?: string;
  status?: string;
};

export const Route = createFileRoute("/_protected/organizing/$tab")({
  component: StacksDuplicatesPage,
  // The pages read their filters from the URL themselves and only take the ones they know
  validateSearch: (search: Record<string, unknown>): StacksDuplicatesSearchParams => ({
    type: typeof search.type === "string" ? search.type : undefined,
    status: typeof search.status === "string" ? search.status : undefined,
  }),
});

function StacksDuplicatesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tab } = Route.useParams();
  const { data: duplicateStats } = useDuplicateStatsQuery();
  const { data: stackStats } = useStackStatsQuery();

  // Validate tab parameter
  if (tab !== "duplicates" && tab !== "stacks" && tab !== "integrity") {
    return <Navigate to="/organizing/$tab" params={{ tab: "duplicates" }} replace />;
  }

  // The groups waiting for review, or all of them once none are
  let duplicateCount: number | undefined;
  if (duplicateStats)
    duplicateCount =
      duplicateStats.pending_duplicates > 0 ? duplicateStats.pending_duplicates : duplicateStats.total_duplicates;

  return (
    <>
      <PageHeader
        title={t("sidemenu.organizing")}
        subtitle={
          tab === "duplicates"
            ? t("duplicates.subtitle")
            : tab === "stacks"
              ? t("stacks.subtitle")
              : t("integrity.subtitle")
        }
      />
      <PageBody gap="lg">
        <SwipeCleanupEntry />
        <Group gap="xs" wrap="wrap">
          <Button component={Link} to="/review/aigc" size="xs" variant="light" leftSection={<IconRobot size={15} />}>
            {t("contentReview.aigc.entry")}
          </Button>
          <Button
            component={Link}
            to="/review/nsfw"
            size="xs"
            variant="light"
            color="gray"
            leftSection={<IconShieldCheck size={15} />}
          >
            {t("contentReview.nsfw.entry")}
          </Button>
        </Group>
        <IngestModeCard compact />
        <PageTabs
          value={tab}
          onChange={value => void navigate({ to: "/organizing/$tab", params: { tab: value } })}
          tabs={[
            { value: "duplicates", label: t("duplicates.title"), count: duplicateCount },
            {
              value: "integrity",
              label: t("integrity.title"),
            },
            {
              value: "stacks",
              label: t("stacks.title"),
              count: stackStats ? countListedStacks(stackStats) : undefined,
            },
          ]}
        >
          <Tabs.Panel value="duplicates">
            <DuplicatesPageContent />
          </Tabs.Panel>

          <Tabs.Panel value="integrity">
            <IntegrityPageContent />
          </Tabs.Panel>

          <Tabs.Panel value="stacks">
            <StacksPageContent />
          </Tabs.Panel>
        </PageTabs>
      </PageBody>
    </>
  );
}
