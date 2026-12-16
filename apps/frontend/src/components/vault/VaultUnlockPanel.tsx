import { Alert, Button, Divider, Group, SegmentedControl, Stack, Switch, Text, TextInput } from "@mantine/core";
import { IconKey as Key, IconLockOpen as Unlock } from "@tabler/icons-react";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useSetVaultPassphraseMutation,
  useUnlockVaultMutation,
  useUpdateVaultGestureMutation,
  useVaultStatusQuery,
} from "../../api_client/vault/hooks";
import { PasswordInput } from "../form/PasswordInput";
import classes from "./VaultEntryPanel.module.css";
import { VaultGesturePad } from "./VaultGesturePad";

type UnlockMethod = "passphrase" | "gesture";

/** Setting the space's passphrase for the first time, or unlocking it. */
export function VaultUnlockPanel({
  hasPassphrase,
  gestureEnabled = false,
  defaultUnlockMethod = "passphrase",
  onUnlocked,
}: Readonly<{
  hasPassphrase: boolean;
  gestureEnabled?: boolean;
  defaultUnlockMethod?: UnlockMethod;
  onUnlocked: (grant: string) => void;
}>) {
  const { t } = useTranslation();
  const [passphrase, setPassphrase] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [method, setMethod] = useState<UnlockMethod>(() =>
    gestureEnabled && defaultUnlockMethod === "gesture" ? "gesture" : "passphrase"
  );

  useEffect(() => {
    if (!gestureEnabled) {
      setMethod("passphrase");
    } else if (defaultUnlockMethod === "gesture") {
      setMethod("gesture");
    }
  }, [gestureEnabled, defaultUnlockMethod]);

  const unlock = useUnlockVaultMutation();
  const savePassphrase = useSetVaultPassphraseMutation({ reportsErrors: true });

  const submit = () => {
    setProblem(null);
    if (!hasPassphrase) {
      if (passphrase.length < 8) {
        setProblem(t("vault.passphraseTooShort"));
        return;
      }
      if (passphrase !== confirmation) {
        setProblem(t("vault.passphraseMismatch"));
        return;
      }
      savePassphrase.mutate(
        { passphrase },
        {
          onSuccess: () => onUnlocked(""),
          onError: () => setProblem(t("vault.setupFailed")),
        }
      );
      return;
    }
    unlock.mutate(
      { passphrase },
      {
        onSuccess: data => {
          setPassphrase("");
          onUnlocked(data.token);
        },
        onError: () => setProblem(t("vault.wrongPassphrase")),
      }
    );
  };

  const handleGestureComplete = (pattern: number[]) => {
    setProblem(null);
    unlock.mutate(
      { gesture: pattern },
      {
        onSuccess: data => onUnlocked(data.token),
        onError: () => setProblem(t("vault.wrongGesture")),
      }
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") submit();
  };

  const showGesture = hasPassphrase && gestureEnabled && method === "gesture";

  return (
    <Stack gap="sm">
      {!hasPassphrase ? (
        <Text size="sm" c="dimmed" ta="center">
          {t("vault.setupExplanation")}
        </Text>
      ) : gestureEnabled ? (
        <SegmentedControl
          fullWidth
          value={method}
          onChange={value => {
            setProblem(null);
            setMethod(value === "gesture" ? "gesture" : "passphrase");
          }}
          data={[
            { value: "gesture", label: t("vault.unlockByGesture") },
            { value: "passphrase", label: t("vault.unlockByPassphrase") },
          ]}
        />
      ) : null}

      {showGesture ? (
        <VaultGesturePad
          disabled={unlock.isPending}
          onComplete={handleGestureComplete}
          onTooShort={() => setProblem(t("vault.gestureTooShort"))}
        />
      ) : (
        <>
          <PasswordInput
            size="md"
            radius="md"
            label={hasPassphrase ? t("vault.passphrase") : t("vault.newPassphrase")}
            value={passphrase}
            onChange={event => setPassphrase(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            autoComplete={hasPassphrase ? "current-password" : "new-password"}
          />
          {!hasPassphrase && (
            <PasswordInput
              size="md"
              radius="md"
              label={t("vault.repeatPassphrase")}
              value={confirmation}
              onChange={event => setConfirmation(event.currentTarget.value)}
              onKeyDown={handleKeyDown}
              autoComplete="new-password"
            />
          )}
        </>
      )}

      {problem && (
        <Alert color="red" variant="light" radius="md" title={t("vault.problem")}>
          {problem}
        </Alert>
      )}
      {!showGesture && (
        <Button
          size="md"
          radius="xl"
          fullWidth
          leftSection={hasPassphrase ? <Unlock size={18} /> : <Key size={18} />}
          onClick={submit}
          loading={unlock.isPending || savePassphrase.isPending}
        >
          {hasPassphrase ? t("vault.unlock") : t("vault.savePassphrase")}
        </Button>
      )}
      <Text size="xs" c="dimmed" className={classes.footerNote}>
        {t("vault.notEncryption")}
      </Text>
    </Stack>
  );
}

/** The current passphrase and gesture settings, changed from inside an unlocked space. */
export function VaultChangePassphrase({ grant = "", onChanged }: Readonly<{ grant?: string; onChanged: () => void }>) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [recordingGesture, setRecordingGesture] = useState(false);
  const [firstPattern, setFirstPattern] = useState<number[] | null>(null);
  const [gestureFeedback, setGestureFeedback] = useState<string | null>(null);
  const savePassphrase = useSetVaultPassphraseMutation({ reportsErrors: true });
  const status = useVaultStatusQuery(grant, grant !== "");
  const updateGesture = useUpdateVaultGestureMutation(grant, { reportsErrors: true });

  const hasGesture = status.data?.has_gesture ?? false;
  const gestureEnabled = status.data?.gesture_enabled ?? false;
  const defaultMethod = status.data?.default_unlock_method ?? "passphrase";

  const handleDrawForSetup = (pattern: number[]) => {
    setGestureFeedback(null);
    if (firstPattern === null) {
      setFirstPattern(pattern);
      return;
    }
    const matches =
      firstPattern.length === pattern.length && firstPattern.every((value, idx) => value === pattern[idx]);
    if (!matches) {
      setFirstPattern(null);
      setGestureFeedback(t("vault.gestureMismatch"));
      return;
    }
    updateGesture.mutate(
      { gesture: pattern, enabled: true },
      {
        onSuccess: () => {
          setFirstPattern(null);
          setRecordingGesture(false);
          setGestureFeedback(t("vault.gestureSaved"));
        },
        onError: () => {
          setFirstPattern(null);
        },
      }
    );
  };

  return (
    <Stack gap="sm">
      <TextInput
        label={t("vault.currentPassphrase")}
        value={current}
        onChange={event => setCurrent(event.currentTarget.value)}
        type="password"
      />
      <PasswordInput
        label={t("vault.newPassphrase")}
        value={next}
        onChange={event => setNext(event.currentTarget.value)}
        autoComplete="new-password"
      />
      <Button
        variant="light"
        loading={savePassphrase.isPending}
        onClick={() =>
          savePassphrase.mutate(
            { passphrase: next, current_passphrase: current },
            {
              onSuccess: () => {
                setCurrent("");
                setNext("");
                onChanged();
              },
            }
          )
        }
      >
        {t("vault.changePassphrase")}
      </Button>

      {grant !== "" && (
        <>
          <Divider my="xs" label={t("vault.gestureSettingsTitle")} labelPosition="center" />
          <Switch
            label={t("vault.gestureEnableSwitch")}
            checked={gestureEnabled}
            disabled={updateGesture.isPending}
            onChange={event => {
              const checked = event.currentTarget.checked;
              setGestureFeedback(null);
              if (checked && !hasGesture) {
                setFirstPattern(null);
                setRecordingGesture(true);
                return;
              }
              updateGesture.mutate({ enabled: checked });
            }}
          />

          {gestureEnabled && (
            <Stack gap={4}>
              <Text size="xs" c="dimmed">
                {t("vault.defaultUnlockMethod")}
              </Text>
              <SegmentedControl
                size="xs"
                value={defaultMethod}
                onChange={value =>
                  updateGesture.mutate({
                    default_unlock_method: value === "gesture" ? "gesture" : "passphrase",
                  })
                }
                data={[
                  { value: "passphrase", label: t("vault.unlockByPassphrase") },
                  { value: "gesture", label: t("vault.unlockByGesture") },
                ]}
              />
            </Stack>
          )}

          <Group gap="xs">
            <Button
              size="xs"
              variant="default"
              onClick={() => {
                setGestureFeedback(null);
                setFirstPattern(null);
                setRecordingGesture(prev => !prev);
              }}
            >
              {recordingGesture ? t("cancel") : hasGesture ? t("vault.changeGesture") : t("vault.setGesture")}
            </Button>
            {hasGesture && (
              <Button
                size="xs"
                variant="subtle"
                color="red"
                loading={updateGesture.isPending}
                onClick={() => {
                  setGestureFeedback(null);
                  setRecordingGesture(false);
                  setFirstPattern(null);
                  updateGesture.mutate({ clear: true });
                }}
              >
                {t("vault.clearGesture")}
              </Button>
            )}
          </Group>

          {recordingGesture && (
            <VaultGesturePad
              disabled={updateGesture.isPending}
              hint={firstPattern === null ? t("vault.gestureDrawFirst") : t("vault.gestureDrawConfirm")}
              onComplete={handleDrawForSetup}
              onTooShort={() => setGestureFeedback(t("vault.gestureTooShort"))}
            />
          )}

          {gestureFeedback && (
            <Text size="xs" c={gestureFeedback === t("vault.gestureSaved") ? "green" : "red"}>
              {gestureFeedback}
            </Text>
          )}
        </>
      )}
    </Stack>
  );
}
