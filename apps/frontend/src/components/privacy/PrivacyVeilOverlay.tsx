import { Button, SegmentedControl, Text, Textarea, Title } from "@mantine/core";
import { IconClock, IconEye, IconNotes } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOptionalPrivacyVeil, usePrivacyVeil, type DisguiseMode } from "./PrivacyVeilContext";
import classes from "./PrivacyVeilOverlay.module.css";

export function PrivacyVeilOverlay() {
  const veil = useOptionalPrivacyVeil();
  return veil ? <DesktopPrivacyVeilOverlay /> : null;
}

function DesktopPrivacyVeilOverlay() {
  const { t, i18n } = useTranslation();
  const { veiled, config, setConfig, deactivateVeil } = usePrivacyVeil();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!veiled || config.disguise !== "clock") return undefined;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, [veiled, config.disguise]);

  if (!veiled) return null;

  const rawLocale = (i18n.resolvedLanguage || "zh-CN").replace(/_/g, "-");
  let timeText: string;
  let dateText: string;
  try {
    timeText = now.toLocaleTimeString(rawLocale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    dateText = now.toLocaleDateString(rawLocale, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  } catch {
    timeText = now.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    dateText = now.toLocaleDateString("zh-CN", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  return (
    <div className={classes.overlay} data-testid="privacy-veil-overlay" role="dialog" aria-modal="true">
      <div className={classes.topRow}>
        <SegmentedControl
          size="xs"
          value={config.disguise}
          onChange={val => setConfig({ disguise: val as DisguiseMode })}
          data={[
            {
              value: "clock",
              label: (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <IconClock size={14} />
                  {t("privacyVeil.clockMode")}
                </span>
              ),
            },
            {
              value: "notes",
              label: (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <IconNotes size={14} />
                  {t("privacyVeil.notesMode")}
                </span>
              ),
            },
          ]}
        />
        <Button
          size="xs"
          variant="subtle"
          color="gray"
          leftSection={<IconEye size={15} />}
          data-testid="privacy-veil-restore-btn"
          onClick={deactivateVeil}
        >
          {t("privacyVeil.restore")}
        </Button>
      </div>

      {config.disguise === "clock" ? (
        <div className={classes.centerClock}>
          <div className={classes.clockTime}>{timeText}</div>
          <div className={classes.clockDate}>{dateText}</div>
        </div>
      ) : (
        <div className={classes.notesWrap}>
          <Title order={4}>{t("privacyVeil.notesTitle")}</Title>
          <Textarea
            minRows={10}
            autosize
            placeholder={t("privacyVeil.notesPlaceholder")}
            value={config.notesText}
            onChange={event => setConfig({ notesText: event.currentTarget.value })}
          />
        </div>
      )}

      <Text className={classes.footerHint}>{t("privacyVeil.hint")}</Text>
    </div>
  );
}
