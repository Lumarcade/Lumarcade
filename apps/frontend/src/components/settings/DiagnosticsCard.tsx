import { Alert, Button, Group, Stack, Text, Title } from "@mantine/core";
import { useState } from "react";
import { exportDiagnostics, fetchDiagnostics } from "../../api_client/server/hooks";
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

export function DiagnosticsCard() {
  const [report, setReport] = useState<Record<string, boolean>>({});
  const [error, setError] = useState(false);
  const [loadingMode, setLoadingMode] = useState<"full" | "quick" | "export" | null>(null);
  const [lastChecked, setLastChecked] = useState<{ mode: "full" | "quick"; at: string } | null>(null);
  const loading = loadingMode !== null;

  async function run(download: boolean, quick = false) {
    setError(false);
    setLoadingMode(download ? "export" : quick ? "quick" : "full");
    try {
      if (download) {
        const blob = await exportDiagnostics();
        const link = document.createElement("a");
        link.download = "diagnostics.json";
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } else {
        setReport(await fetchDiagnostics(quick));
        setLastChecked({ mode: quick ? "quick" : "full", at: new Date().toLocaleTimeString() });
      }
    } catch {
      setError(true);
    } finally {
      setLoadingMode(null);
    }
  }

  const entries = Object.entries(report);
  const coreHealthy = report["普通图库运行健康"];

  return (
    <SettingsCard>
      <Stack>
        <Title order={3}>一键体检（运行诊断）</Title>
        <Text size="sm" c="dimmed">
          快速检查图库目录、数据库备份、缩略图和私密空间是否正常，有问题会直接给出处理建议。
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
          <Text size="xs" c="dimmed">
            正在扫描媒体与备份文件，文件较多时可能需要数秒…
          </Text>
        )}
        {lastChecked && !loading && (
          <Text size="xs" c="dimmed">
            最近检查：{lastChecked.mode === "quick" ? "快速检查" : "完整检查"} · {lastChecked.at}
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
            一键体检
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
