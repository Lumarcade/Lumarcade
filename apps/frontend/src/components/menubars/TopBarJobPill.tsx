import type { JobDetail } from "@librephotos/api-client";
import { Button, Loader, Popover, Progress, Stack, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useJobQueue } from "../../hooks/useJobQueue";
import { CancelJobModal } from "../job/CancelJobModal";
import { jobTypeLabel } from "../job/jobTypeLabel";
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

  if (!workerBusy && !importing) {
    return null;
  }

  const percent = workerBusy ? jobPercent(workerRunningJob) : importPercent(openImports);
  const roundedPercent = percent !== null ? Math.round(percent) : null;
  const label = workerBusy
    ? workerRunningJob
      ? jobTypeLabel(workerRunningJob, t)
      : t("topBarJob.running")
    : t("topBarJob.importing", {
        done: openImports.reduce((acc, item) => acc + (item.progress_current ?? 0), 0),
        total: openImports.reduce((acc, item) => acc + (item.progress_target ?? 0), 0),
      });

  return (
    <>
      <Popover opened={opened} onChange={popover.set} position="bottom-end" width={280} withinPortal>
        <Popover.Target>
          <UnstyledButton
            className={classes.pill}
            data-testid="topbar-job-pill"
            onClick={popover.toggle}
            aria-label={label}
          >
            <Loader size={12} />
            <Text size="xs" fw={500} truncate maw={140}>
              {label}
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
              {label}
            </Text>
            <Progress value={percent ?? 0} size="sm" animated={percent === null} />
            {workerRunningJob && workerRunningJob.progress_target > 0 && (
              <Text size="xs" c="dimmed">
                {workerRunningJob.progress_current} / {workerRunningJob.progress_target}
              </Text>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              {workerRunningJob && !workerRunningJob.finished && !workerRunningJob.cancelled ? (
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
              ) : (
                <span />
              )}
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
