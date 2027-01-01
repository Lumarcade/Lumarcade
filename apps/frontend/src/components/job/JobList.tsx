import type { IdleRecognitionStage, IdleRecognitionStatus, Job } from "@librephotos/api-client";
import {
  Anchor,
  Button,
  Center,
  Flex,
  Group,
  Loader,
  Pagination,
  Stack,
  Table,
  Text,
  Title,
  useMantineTheme,
  VisuallyHidden,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useIdleRecognitionStatusQuery, useJobsQuery } from "../../api_client/jobs/hooks";
import { parseInstant } from "../../util/dateUtils";
import { ErrorState } from "../common/ErrorState";
import { useListFailure } from "../common/useListFailure";
import { SettingsCard } from "../settings/SettingsCard";
import { SectionLink } from "../settings/SettingsSection";
import { useStepBackFromMissingPage } from "../stacks-duplicates/useStepBackFromMissingPage";
import { CancelJobButton } from "./CancelJobButton";
import { JobActionsMenu } from "./JobActionsMenu";
import classes from "./JobList.module.css";
import { JobListProgress } from "./JobListProgress";
import { JobProgress } from "./JobProgress";
import { jobOutcome } from "./jobStatus";
import { JobStatusChip } from "./JobStatusChip";
import { jobTypeLabel } from "./jobTypeLabel";
import { PauseResumeJobButton } from "./PauseResumeJobButton";
import { RemoveFinishedJobsButton } from "./RemoveFinishedJobsButton";

type IJobList = Readonly<{
  /**
   * Which surface this list is rendered on: the admin area's global list, or a
   * single user's own jobs at /jobs (issue #1909).
   *
   * These travel as one prop rather than separate flags because they are not
   * independent — asking the backend to narrow the list is what makes dropping
   * whose job it is correct. Set apart, they could be combined into a
   * list that hides whose jobs it is showing.
   */
  variant?: "admin" | "mine";
}>;

/** A job's detail page on each surface: the admin area's, or the user's own at /jobs. */
const DETAIL_ROUTE = { admin: "/admin/job/$id", mine: "/jobs/$id" } as const;

/** Every row has the same four cells on every screen: job, progress, status and its menu. */
const COLUMNS = 4;

/** A click on the row itself, not on a control inside it that does its own thing. */
function isPlainRowClick(target: EventTarget) {
  return !(target instanceof Element && target.closest('a, button, [role="button"]'));
}

/** "1 hour ago", and on the admin list whose job it is; the duration has the progress column. */
function jobMeta(job: Job, withUser: boolean): string {
  const when = parseInstant(job.started_at ?? job.queued_at).toRelative();
  return [when, withUser ? job.started_by.username : null].filter(Boolean).join(" · ");
}

function idleStageLabel(stage: IdleRecognitionStage | null | undefined, t: (key: string) => string): string {
  switch (stage) {
    case "aigc":
      return t("idleRecognition.stageAigc");
    case "nsfw":
      return t("idleRecognition.stageNsfw");
    case "video_frames":
      return t("idleRecognition.stageVideoFrames");
    case null:
    case undefined:
      return t("idleRecognition.stageDefault");
  }
}

function idleChipJob(status: IdleRecognitionStatus) {
  return {
    finished: false,
    failed: false,
    cancelled: false,
    paused: false,
    started_at: status.updated_at ?? null,
    result: null,
    error: null,
    progress_current: status.processed,
    progress_target: status.total,
  };
}

function IdleRecognitionRow({ status, compact }: Readonly<{ status: IdleRecognitionStatus; compact: boolean }>) {
  const { t } = useTranslation();
  const title = `${t("idleRecognition.title")} · ${idleStageLabel(status.stage, t)}`;
  const detail = t("idleRecognition.progressDetail", {
    processed: status.processed,
    total: status.total,
    remaining: status.remaining,
  });
  if (compact) {
    return (
      <Group
        wrap="nowrap"
        justify="space-between"
        align="flex-start"
        gap="sm"
        className={classes.listRow}
        data-testid="joblist-idle-recognition-row"
      >
        <div className={classes.listText}>
          <Text size="sm" fw={500}>
            {title}
          </Text>
          <Text size="xs" c="dimmed">
            {detail}
          </Text>
          <Group gap="xs" mt={6} wrap="wrap">
            <JobProgress current={status.processed} target={status.total} finished={false} />
            <JobStatusChip job={idleChipJob(status)} />
          </Group>
        </div>
      </Group>
    );
  }
  return (
    <Table.Tr className={classes.row} data-testid="joblist-idle-recognition-row">
      <Table.Td>
        <Text size="sm" fw={500}>
          {title}
        </Text>
        <Text size="xs" c="dimmed">
          {detail}
        </Text>
      </Table.Td>
      <Table.Td className={classes.progressCell}>
        <JobProgress current={status.processed} target={status.total} finished={false} />
      </Table.Td>
      <Table.Td className={classes.chipCell}>
        <JobStatusChip job={idleChipJob(status)} />
      </Table.Td>
      <Table.Td className={classes.actionsCell} />
    </Table.Tr>
  );
}

export function JobList({ variant = "admin" }: IJobList) {
  const { t } = useTranslation();
  const theme = useMantineTheme();
  const navigate = useNavigate();
  // A phone gets one row per job instead of the table (1.6.0.26): the progress
  // column squeezed "219毫秒" into "219毫 / 秒", and the four columns left the
  // type unreadably narrow.
  const compact = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`);
  const [activePage, setActivePage] = useState(1);
  const [pageSize] = useState(10);
  const [filter, setFilter] = useState<"all" | "open" | "failed">("all");
  const mine = variant === "mine";
  const detailRoute = DETAIL_ROUTE[variant];
  useEffect(() => setActivePage(1), [filter]);

  const jobsQuery = useJobsQuery({
    page: activePage,
    pageSize,
    mine,
    status: filter === "all" ? undefined : filter,
  });
  const { data: jobs, isLoading } = jobsQuery;
  const { data: idleRecognition } = useIdleRecognitionStatusQuery();
  const listFailure = useListFailure(jobsQuery);
  // Remove finished jobs can empty the last page: its next poll answers 404.
  useStepBackFromMissingPage(activePage, setActivePage, jobsQuery.error);

  // The query keeps the previous page while the next one loads, so the page count stays put.
  const jobCount = jobs?.count ?? 0;
  const results = jobs?.results ?? [];
  const idleActive = Boolean(idleRecognition?.active);
  const showIdleRecognition = idleActive && activePage === 1 && filter !== "failed";
  const openCount = results.filter(job => !job.finished).length + (idleActive ? 1 : 0);
  const failedCount = results.filter(
    job => jobOutcome(job) === "failed" || jobOutcome(job) === "partial_failure"
  ).length;
  const shownJobs = results;

  const emptyState = isLoading ? (
    <Loader size="sm" />
  ) : (
    <Text size="sm" c="dimmed">
      {results.length > 0 ? t("joblist.nomatch") : t("joblist.empty")}
    </Text>
  );

  return (
    <SettingsCard>
      {/* On /jobs the page heading already says "My Jobs"; a card title repeating it read as a second page title. */}
      {!mine && (
        <Title order={4} mb={16}>
          {t("joblist.workerlogs")}
          <SectionLink /> {isLoading ? <Loader size="xs" /> : null}
        </Title>
      )}
      {/* Only on My Jobs: the admin list holds everyone's jobs, and removing those in bulk is not this button's job. */}
      {mine && (
        <Flex justify="flex-end" mb={16}>
          <RemoveFinishedJobsButton />
        </Flex>
      )}
      <Group justify="space-between" mb="xs" wrap="wrap">
        <Text size="xs" c="dimmed">
          {t("joblist.summary", { open: openCount, failed: failedCount, done: results.length - openCount })}
        </Text>
        <Group gap={4}>
          {(["all", "open", "failed"] as const).map(value => (
            <Button
              key={value}
              size="compact-xs"
              variant={filter === value ? "light" : "default"}
              onClick={() => setFilter(value)}
            >
              {t(
                value === "all" ? "joblist.filterall" : value === "open" ? "joblist.filteropen" : "joblist.filterfailed"
              )}
            </Button>
          ))}
        </Group>
      </Group>
      {compact ? (
        <Stack gap={0}>
          {showIdleRecognition && idleRecognition && <IdleRecognitionRow status={idleRecognition} compact />}
          {shownJobs.map(job => (
            <Group
              key={job.job_id}
              wrap="nowrap"
              justify="space-between"
              align="flex-start"
              gap="sm"
              className={classes.listRow}
              // A mouse convenience: the job type is the link the keyboard reaches (#2228)
              onClick={e => {
                if (isPlainRowClick(e.target)) {
                  void navigate({ to: detailRoute, params: { id: String(job.id) } });
                }
              }}
            >
              <div className={classes.listText}>
                <Anchor
                  c="inherit"
                  size="sm"
                  fw={500}
                  underline="hover"
                  py={7}
                  // renderRoot, not component={Link}: only this way are `to` and `params` type-checked
                  renderRoot={props => <Link to={detailRoute} params={{ id: String(job.id) }} {...props} />}
                >
                  {jobTypeLabel(job, t)}
                </Anchor>
                <Text size="xs" c="dimmed">
                  {jobMeta(job, !mine)}
                </Text>
                <Group gap="xs" mt={6} wrap="wrap">
                  <JobListProgress job={job} />
                  <JobStatusChip job={job} />
                </Group>
              </div>
              <Group gap={4} wrap="nowrap" onClick={e => e.stopPropagation()}>
                <PauseResumeJobButton job={job} />
                <CancelJobButton job={job} />
                <JobActionsMenu job={job} />
              </Group>
            </Group>
          ))}
          {listFailure && <ErrorState failure={listFailure} compact />}
          {!showIdleRecognition && (isLoading || (shownJobs.length === 0 && !listFailure)) && (
            <Center py="md">{emptyState}</Center>
          )}
        </Stack>
      ) : (
        /* Scrolls sideways on a phone instead of clipping the menu at the card edge */
        <Table.ScrollContainer minWidth={320} type="native">
          <Table highlightOnHover className={classes.table} horizontalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("joblist.jobtype")}</Table.Th>
                <Table.Th>{t("joblist.progress")}</Table.Th>
                <Table.Th>{t("joblist.status")}</Table.Th>
                {/* Cancel (while a job runs) and the ⋮ menu */}
                <Table.Th>
                  <VisuallyHidden>{t("joblist.actions")}</VisuallyHidden>
                </Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {showIdleRecognition && idleRecognition && (
                <IdleRecognitionRow status={idleRecognition} compact={false} />
              )}
              {shownJobs.map(job => (
                <Table.Tr
                  key={job.job_id}
                  className={classes.row}
                  // A mouse convenience: the job type is the link the keyboard reaches (#2228)
                  onClick={e => {
                    if (isPlainRowClick(e.target)) {
                      void navigate({ to: detailRoute, params: { id: String(job.id) } });
                    }
                  }}
                >
                  <Table.Td>
                    <Anchor
                      c="inherit"
                      size="sm"
                      fw={500}
                      underline="hover"
                      py={7}
                      // renderRoot, not component={Link}: only this way are `to` and `params` type-checked
                      renderRoot={props => <Link to={detailRoute} params={{ id: String(job.id) }} {...props} />}
                    >
                      {jobTypeLabel(job, t)}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {jobMeta(job, !mine)}
                    </Text>
                  </Table.Td>
                  <Table.Td className={classes.progressCell}>
                    <JobListProgress job={job} />
                  </Table.Td>
                  <Table.Td className={classes.chipCell}>
                    <JobStatusChip job={job} />
                  </Table.Td>
                  <Table.Td className={classes.actionsCell} onClick={e => e.stopPropagation()}>
                    <Group gap={4} wrap="nowrap" justify="flex-end">
                      <PauseResumeJobButton job={job} />
                      <CancelJobButton job={job} />
                      <JobActionsMenu job={job} />
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
              {listFailure && (
                <Table.Tr>
                  <Table.Td colSpan={COLUMNS}>
                    <ErrorState failure={listFailure} compact />
                  </Table.Td>
                </Table.Tr>
              )}
              {!showIdleRecognition && (isLoading || (shownJobs.length === 0 && !listFailure)) && (
                <Table.Tr>
                  <Table.Td colSpan={COLUMNS}>
                    <Center py="md">{emptyState}</Center>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
      <Flex justify="center" mt={20}>
        <Pagination total={Math.ceil(jobCount / pageSize)} value={activePage} onChange={setActivePage} withEdges />
      </Flex>
    </SettingsCard>
  );
}
