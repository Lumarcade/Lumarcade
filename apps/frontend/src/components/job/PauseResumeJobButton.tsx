import type { Job } from "@librephotos/api-client";
import { Button } from "@mantine/core";
import { IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { usePauseJobMutation, useResumeJobMutation } from "../../api_client/jobs/hooks";
import { toolbarLook } from "../common/toolbarLook";

type Props = Readonly<{
  job: Pick<Job, "id" | "finished" | "cancelled" | "paused" | "can_pause" | "can_resume">;
  size?: "xs" | "compact-xs";
}>;

export function PauseResumeJobButton({ job, size = "xs" }: Props) {
  const { t } = useTranslation();
  const pauseMutation = usePauseJobMutation();
  const resumeMutation = useResumeJobMutation();

  if (job.finished || job.cancelled) {
    return null;
  }

  if (job.paused || job.can_resume) {
    return (
      <Button
        size={size}
        variant={size === "compact-xs" ? "light" : "default"}
        color="orange"
        leftSection={<IconPlayerPlay size={14} />}
        loading={resumeMutation.isPending}
        disabled={resumeMutation.isPending}
        data-testid="resume-job-btn"
        onClick={() => resumeMutation.mutate(job.id)}
      >
        {t("joblist.resume")}
      </Button>
    );
  }

  if (job.can_pause) {
    return (
      <Button
        size={size}
        {...(size === "xs" ? toolbarLook() : { variant: "subtle", color: "orange" })}
        leftSection={<IconPlayerPause size={14} />}
        loading={pauseMutation.isPending}
        disabled={pauseMutation.isPending}
        data-testid="pause-job-btn"
        onClick={() => pauseMutation.mutate(job.id)}
      >
        {t("joblist.pause")}
      </Button>
    );
  }

  return null;
}
