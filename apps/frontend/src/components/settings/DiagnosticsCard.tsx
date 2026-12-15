import { Button, Group, Stack, Text, Title } from "@mantine/core";
import React, { useState } from "react";
import { exportDiagnostics, fetchDiagnostics } from "../../api_client/server/hooks";
import { SettingsCard } from "./SettingsCard";

export function DiagnosticsCard() {
  const [report, setReport] = useState<Record<string, boolean>>({});
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);

  async function run(download: boolean) {
    setError(false);
    setLoading(true);
    try {
      if (download) {
        const blob = await exportDiagnostics();
        const link = document.createElement("a");
        link.download = "diagnostics.json";
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } else {
        setReport(await fetchDiagnostics());
      }
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <SettingsCard>
      <Stack>
        <Title order={3}>运行诊断</Title>
        {Object.entries(report).map(([name, ok]) => (
          <Group key={name} justify="space-between">
            <Text>{name}</Text>
            <Text c={ok ? "green" : "orange"}>{ok ? "是" : "否"}</Text>
          </Group>
        ))}
        {error && <Text c="red">诊断未完成，请检查管理员权限或服务状态。</Text>}
        <Group>
          <Button
            disabled={loading}
            onClick={() => {
              void run(false);
            }}
          >
            检查状态
          </Button>
          <Button
            disabled={loading}
            variant="light"
            onClick={() => {
              void run(true);
            }}
          >
            导出脱敏报告
          </Button>
        </Group>
      </Stack>
    </SettingsCard>
  );
}
