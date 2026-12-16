import { ActionIcon, Alert, Button, Code, Group, Loader, Stack, Text, Tooltip } from "@mantine/core";
import { IconCopy as CopyIcon } from "@tabler/icons-react";
import React from "react";
import { useTranslation } from "react-i18next";
import type { DiagnosticFact } from "./videoFailure";
import { factToText } from "./videoFailure";

type VideoErrorViewProps = Readonly<{
  posterUrl?: string;
  height: string;
  color: string;
  title: string;
  body: string;
  probing: boolean;
  copied: boolean;
  facts: DiagnosticFact[];
  onRetry: () => void;
  onCopy: () => void;
}>;

export function VideoErrorView({
  posterUrl,
  height,
  color,
  title,
  body,
  probing,
  copied,
  facts,
  onRetry,
  onCopy,
}: VideoErrorViewProps) {
  const { t } = useTranslation();
  return (
    <div
      style={{
        width: "100%",
        height,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundImage: posterUrl ? `url(${posterUrl})` : undefined,
        backgroundSize: "contain",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
        borderRadius: "8px",
      }}
    >
      <Alert
        color={color}
        title={title}
        style={{ maxWidth: 560, backdropFilter: "blur(8px)", background: "var(--app-scrim-black-75)" }}
        styles={{
          message: { color: "var(--mantine-color-white)" },
          title: { color: `var(--mantine-color-${color}-4)` },
        }}
      >
        {probing ? (
          <Group gap="xs">
            <Loader size="xs" color="red" />
            <Text size="sm">{t("lightbox.videoerror.checking")}</Text>
          </Group>
        ) : (
          <>
            <Text size="sm">{body}</Text>
            {facts.length > 0 && (
              <Stack gap={4} mt="sm">
                <Text size="xs" fw={600}>
                  {t("lightbox.videoerror.diagnosticstitle")}
                </Text>
                {facts.map(fact => (
                  <Text key={factToText(fact)} size="xs">
                    {fact.label} {fact.code ? <Code>{fact.code}</Code> : null}
                    {fact.suffix ? ` - ${fact.suffix}` : null}
                  </Text>
                ))}
              </Stack>
            )}
          </>
        )}
        <Group gap="xs" mt="sm">
          <Button variant="light" color={color} size="xs" onClick={onRetry}>
            {t("lightbox.videoerror.retry")}
          </Button>
          {!probing && (
            <Tooltip
              label={copied ? t("lightbox.videoerror.copied") : t("lightbox.videoerror.copy")}
              opened={copied ? true : undefined}
            >
              <ActionIcon
                variant="light"
                color={color}
                size="sm"
                aria-label={t("lightbox.videoerror.copy")}
                onClick={onCopy}
              >
                <CopyIcon size={16} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </Alert>
    </div>
  );
}
