import { Alert, Button, Group, Progress, Stack, Text, Title } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  cancelDeepDiagnostics,
  exportDiagnostics,
  fetchDeepDiagnosticsStatus,
  fetchDiagnostics,
  fetchDiagnosticsState,
  startDeepDiagnostics,
  type DeepDiagnosticsJob,
} from "../../api_client/server/hooks";
import { parseInstant } from "../../util/dateUtils";
import { SettingsCard } from "./SettingsCard";

type DiagnosticGuidance = {
  optional?: boolean;
  invert?: boolean;
  impact: string;
  nextStep: string;
};

const GUIDANCE: Record<string, DiagnosticGuidance> = {
  备份目录可写: {
    impact: "影响升级前自动备份与手动备份写入，可能阻止安全升级。",
    nextStep: "检查数据目录下的 db/backups 文件夹权限及磁盘空间，恢复可写后重新点击「检查状态」。",
  },
  更新前备份可用: {
    optional: true,
    impact: "未找到通过 SQLite 结构检查且含迁移记录的备份（全新安装或尚未触发迁移升级时属正常）。",
    nextStep: "在升级版本前建议保留至少一份可用备份。",
  },
  网格缩略图目录可用: {
    impact: "影响时间线网格缩略图读取与新扫描缩略图写入。",
    nextStep: "确认媒体目录权限与 square_thumbnails_250 目录存在，再运行扫描补齐。",
  },
  网格缩略图完整: {
    impact: "部分照片在时间线网格中可能出现空白或加载失败。",
    nextStep: "在「图库」中执行一次扫描以补齐缺失的 250px 网格缩略图，完成后点击「检查状态」复查。",
  },
  存在待完成任务: {
    invert: true,
    optional: true,
    impact: "后台仍有任务正在运行。",
    nextStep: "可在「任务」页面查看进度，等待任务完成。",
  },
  存在失败任务: {
    invert: true,
    impact: "部分后台处理（扫描、人脸或导出等）未成功完成。",
    nextStep: "前往「任务」页面查看失败原因并按提示重试。",
  },
  数据库迁移完成: {
    impact: "数据库结构尚未与当前程序版本对齐，可能导致部分接口报错。",
    nextStep: "重启程序让自动迁移完成，若仍失败请用升级前备份恢复后检查日志。",
  },
  媒体目录可用: {
    impact: "影响缩略图与生成媒体的读写。",
    nextStep: "确认媒体根目录路径存在且当前运行账户具备读写权限。",
  },
  "磁盘剩余超过 1 GiB": {
    impact: "剩余空间不足，可能影响缩略图生成、上传与数据库备份。",
    nextStep: "清理所在磁盘空间至 1 GiB 以上后重新检查。",
  },
  私密端口监听: {
    optional: true,
    impact: "独立私密相册端口未监听（未开启独立端口时属正常）。",
    nextStep: "如需独立入口，请确认启动参数未关闭 --private-port；不影响普通图库使用。",
  },
  "AI 默认端口监听": {
    optional: true,
    impact: "未检测到本机 ComfyUI 服务（仅影响「AI 局部时序修复」，不影响普通图库）。",
    nextStep: "如需使用 AI 修复，请参考 docs/AI修复-ComfyUI安装说明.md 启动 ComfyUI 后再检查。",
  },
};

const PHASE_LABELS: Record<DeepDiagnosticsJob["phase"], string> = {
  queued: "准备深检任务",
  thumbnails: "核验网格缩略图",
  backups: "核验数据库备份",
  finalize: "汇总健康状态",
  done: "完成",
};

export function DiagnosticsCard() {
  const { t } = useTranslation();
  const [fullTime, setFullTime] = useState<string | null>(null);
  const [report, setReport] = useState<Record<string, boolean>>({});
  const [error, setError] = useState(false);
  const [loadingMode, setLoadingMode] = useState<"full" | "quick" | "export" | null>(null);
  const [deepJob, setDeepJob] = useState<DeepDiagnosticsJob | null>(null);
  const [deepNote, setDeepNote] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<{ mode: "full" | "quick"; at: string } | null>(null);
  const activeRunRef = useRef(0);
  const [restoring, setRestoring] = useState(true);
  const loading = restoring || loadingMode !== null;

  function applyJob(job: DeepDiagnosticsJob) {
    setDeepJob(job);
    setLoadingMode(job.status === "running" ? "full" : null);
    if (job.status === "completed" && job.report) {
      const at = job.checked_at
        ? parseInstant(job.checked_at).toJSDate().toLocaleString()
        : new Date().toLocaleString();
      setReport(job.report);
      setFullTime(at);
      setLastChecked({ mode: "full", at });
    } else if (job.status === "cancelled") {
      setDeepNote("已取消深度核验（保留轻量结果）");
    } else if (job.status === "failed") {
      setError(true);
    }
  }

  useEffect(() => {
    const token = activeRunRef.current;
    void fetchDiagnosticsState()
      .then(job => {
        if (job && token === activeRunRef.current) applyJob(job);
      })
      .catch(() => {
        if (token === activeRunRef.current) setError(true);
      })
      .finally(() => {
        if (token === activeRunRef.current) setRestoring(false);
      });
    return () => {
      activeRunRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (deepJob?.status !== "running" || loadingMode !== "full") return;
    const token = activeRunRef.current;
    const poll = async () => {
      try {
        const next = await fetchDeepDiagnosticsStatus(deepJob.job_id);
        if (token === activeRunRef.current) applyJob(next);
      } catch {
        if (token === activeRunRef.current) {
          setLoadingMode(null);
          setError(true);
        }
      }
    };
    const timer = setTimeout(() => void poll(), 400);
    return () => clearTimeout(timer);
  }, [deepJob, loadingMode]);

  async function run(download: boolean, quick = false) {
    activeRunRef.current += 1;
    const runToken = activeRunRef.current;
    setError(false);
    setDeepNote(null);
    setDeepJob(null);
    setLoadingMode(download ? "export" : quick ? "quick" : "full");
    try {
      if (download) {
        const blob = await exportDiagnostics();
        const link = document.createElement("a");
        link.download = "diagnostics.json";
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        setLoadingMode(null);
      } else if (quick) {
        setReport(await fetchDiagnostics(true));
        setLastChecked({ mode: "quick", at: new Date().toLocaleTimeString() });
        setLoadingMode(null);
      } else {
        // Return lightweight health status immediately, then verify thumbnails/backups in background.
        const quickReport = await fetchDiagnostics(true);
        if (runToken !== activeRunRef.current) return;
        setReport(quickReport);
        setLastChecked({ mode: "quick", at: new Date().toLocaleTimeString() });
        const started = await startDeepDiagnostics();
        if (runToken !== activeRunRef.current) return;
        applyJob(started);
      }
    } catch {
      if (runToken === activeRunRef.current) {
        setError(true);
        setLoadingMode(null);
      }
    }
  }

  async function handleCancelDeep() {
    if (!deepJob || deepJob.status !== "running") return;
    const runToken = ++activeRunRef.current;
    try {
      const cancelled = await cancelDeepDiagnostics(deepJob.job_id);
      if (runToken === activeRunRef.current) applyJob(cancelled);
    } catch {
      if (runToken === activeRunRef.current) {
        setError(true);
        setLoadingMode(null);
      }
    }
  }

  const entries = Object.entries(report);
  const coreHealthy = report["普通图库运行健康"];
  const deepProgress =
    deepJob && deepJob.total > 0 ? Math.min(100, Math.round((deepJob.done / deepJob.total) * 100)) : 20;

  return (
    <SettingsCard>
      <Stack>
        <Title order={3}>一键体检（运行诊断）</Title>
        <Text size="sm" c="dimmed">
          先秒级输出轻量状态，再在后台深度核验缩略图与数据库备份，支持进度查看与随时取消。
        </Text>
        {entries.length > 0 && coreHealthy !== undefined && (
          <Alert color={coreHealthy ? "green" : "orange"} variant="light">
            {coreHealthy ? "普通图库运行正常" : "普通图库存在需要处理的项，请按下方提示排查。"}
          </Alert>
        )}
        {entries.map(([name, ok]) => {
          const guide = GUIDANCE[name];
          const isAbnormal = guide?.invert ? ok : !ok;
          const isOptionalNote = Boolean(guide?.optional && isAbnormal);
          const statusColor = isAbnormal ? (isOptionalNote ? "dimmed" : "orange") : "green";
          const statusText = isOptionalNote ? "未启用 / 离线（不影响普通图库）" : ok ? "是" : "否";

          return (
            <Stack key={name} gap={2}>
              <Group justify="space-between">
                <Text>{name}</Text>
                <Text c={statusColor}>{statusText}</Text>
              </Group>
              {isAbnormal && guide && (
                <Text size="xs" c={isOptionalNote ? "dimmed" : "orange"}>
                  受影响功能：{guide.impact} 下一步操作：{guide.nextStep}
                </Text>
              )}
            </Stack>
          );
        })}
        {loadingMode === "full" && (
          <Stack gap={6}>
            <Progress value={deepProgress} animated />
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                后台深度核验中：{deepJob ? PHASE_LABELS[deepJob.phase] : "启动中"}
                {deepJob && deepJob.total > 0 ? `（${deepJob.done} / ${deepJob.total}）` : "…"}
              </Text>
              {deepJob && deepJob.status === "running" && (
                <Button size="compact-xs" variant="subtle" color="gray" onClick={() => void handleCancelDeep()}>
                  取消深检
                </Button>
              )}
            </Group>
          </Stack>
        )}
        {deepNote && (
          <Text size="xs" c="dimmed">
            {deepNote}
          </Text>
        )}
        {lastChecked && !loading && (
          <Text size="xs" c="dimmed">
            最近检查：{lastChecked.mode === "quick" ? "快速检查" : "完整检查"} · {lastChecked.at}
          </Text>
        )}
        {fullTime && !loading && (
          <Text size="xs" c="dimmed">
            {t("diagnosticsReport.reuse", { time: fullTime })}
          </Text>
        )}
        {error && <Text c="red">体检未完成，请确认当前为管理员账号并检查服务是否正常运行。</Text>}
        <Group>
          <Button
            disabled={loading}
            onClick={() => {
              void run(false);
            }}
          >
            {fullTime ? t("diagnosticsReport.again") : "一键体检"}
          </Button>
          <Button disabled={loading} variant="light" onClick={() => void run(false, true)}>
            快速体检
          </Button>
          <Button
            disabled={loading}
            variant="light"
            onClick={() => {
              void run(true);
            }}
          >
            导出脱敏体检单
          </Button>
        </Group>
      </Stack>
    </SettingsCard>
  );
}
