import type { JobDetail } from "@librephotos/api-client";
import { Button, Group, Loader, Popover, Progress, Stack, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconPlayerPause } from "@tabler/icons-react";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useJobQueue } from "../../hooks/useJobQueue";
import { CancelJobModal } from "../job/CancelJobModal";
import { jobTypeLabel } from "../job/jobTypeLabel";
import { PauseResumeJobButton } from "../job/PauseResumeJobButton";
import { useOptionalUploadProcessing } from "../upload";
import { importPercent } from "./ImportJobMenuSection";
import classes from "./TopBarJobPill.module.css";
import { jobPercent } from "./WorkerJobMenuSection";

export function TopBarJobPill() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { busy: workerBusy, job: workerRunningJob } = useJobQueue();
  const openImports = useOptionalUploadProcessing()?.openImports ?? [];
  const importing = openImports.length > 0;
  const [opened, popover] = useDisclosure(false);
  const [cancelOpened, cancelDialog] = useDisclosure(false);
  const [jobToCancel, setJobToCancel] = useState<JobDetail | null>(null);

  const hasWorkerJob = workerBusy || Boolean(workerRunningJob);
  if (!hasWorkerJob && !importing) {
    return null;
  }

  const paused = Boolean(workerRunningJob?.paused);
  const percent = hasWorkerJob ? jobPercent(workerRunningJob) : importPercent(openImports);
  const roundedPercent = percent !== null ? Math.round(percent) : null;
  const baseLabel = hasWorkerJob
    ? workerRunningJob
      ? jobTypeLabel(workerRunningJob, t)
      : t("topBarJob.running")
    : t("topBarJob.importing", {
        done: openImports.reduce((acc, item) => acc + (item.progress_current ?? 0), 0),
        total: openImports.reduce((acc, item) => acc + (item.progress_target ?? 0), 0),
      });
  const pillLabel = paused ? `${baseLabel} · ${t("topBarJob.paused")}` : baseLabel;

  return (
    <>
      <Popover
        opened={opened}
        onChange={popover.set}
        position="bottom-end"
        width={300}
        withinPortal
        transitionProps={{ duration: 0 }}
      >
        <Popover.Target>
          <UnstyledButton
            className={paused ? `${classes.pill} ${classes.pillPaused}` : classes.pill}
            data-testid="topbar-job-pill"
            data-paused={paused ? "true" : "false"}
            onClick={popover.toggle}
            aria-label={pillLabel}
          >
            {paused ? <IconPlayerPause size={12} aria-hidden /> : <Loader size={12} />}
            <Text size="xs" fw={500} truncate maw={160}>
              {pillLabel}
            </Text>
            {roundedPercent !== null && (
              <Text size="xs" fw={600}>
                {roundedPercent}%
              </Text>
            )}
          </UnstyledButton>
        </Popover.Target>

        <Popover.Dropdown>
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {pillLabel}
            </Text>
            <Progress
              value={percent ?? 0}
              size="sm"
              color={paused ? "orange" : undefined}
              animated={!paused && percent === null}
            />
            {workerRunningJob && workerRunningJob.progress_target > 0 && (
              <Text size="xs" c="dimmed">
                {workerRunningJob.progress_current} / {workerRunningJob.progress_target}
              </Text>
            )}
            {paused && (
              <Text size="xs" c="dimmed" data-testid="topbar-job-paused-hint">
                {t("topBarJob.pausedHint")}
              </Text>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
              <Group gap={4} wrap="nowrap">
                {workerRunningJob && <PauseResumeJobButton job={workerRunningJob} size="compact-xs" />}
                {workerRunningJob && !workerRunningJob.finished && !workerRunningJob.cancelled && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="red"
                    onClick={() => {
                      setJobToCancel(workerRunningJob);
                      popover.close();
                      cancelDialog.open();
                    }}
                  >
                    {t("joblist.cancel")}
                  </Button>
                )}
              </Group>
              <Button
                size="compact-xs"
                variant="light"
                onClick={() => {
                  popover.close();
                  void navigate({ to: "/settings", search: { section: "tasks" } });
                }}
              >
                {t("topBarJob.viewTasks")}
              </Button>
            </div>
          </Stack>
        </Popover.Dropdown>
      </Popover>

      {jobToCancel && <CancelJobModal job={jobToCancel} opened={cancelOpened} onClose={cancelDialog.close} />}
    </>
  );
}
