import { Button, Checkbox, Group, NumberInput, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { recoveryApi } from "../../api_client/admin/hooks/useDatabaseBackups";
import { parseInstant } from "../../util/dateUtils";

type Policy = { enabled: boolean; keep: number; target: string };
type State = { last?: string; backup?: string; sync?: string; restore?: string };

type Source = "local" | "remote";

export function pointTime(name: string) {
  const stamp = name.slice(name.indexOf("-") + 1);
  return parseInstant(
    stamp.slice(0, 4) +
      "-" +
      stamp.slice(4, 6) +
      "-" +
      stamp.slice(6, 11) +
      ":" +
      stamp.slice(11, 13) +
      ":" +
      stamp.slice(13, 15) +
      "Z"
  )
    .toJSDate()
    .toLocaleString();
}

export function RecoveryPanel() {
  const { t } = useTranslation();
  const [policy, setPolicy] = useState<Policy>();
  const [state, setState] = useState<State>({});
  const [local, setLocal] = useState<string[]>([]);
  const [remote, setRemote] = useState<string[]>([]);
  const [source, setSource] = useState<Source>("local");
  const [point, setPoint] = useState("");
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const result = await recoveryApi.read();
        if (!active) return;
        setPolicy(old => old ?? { enabled: result.enabled, keep: result.keep, target: result.target });
        setLocal(result.points);
        setState(result.state);
        if (waiting && result.state.restore === "restored") window.location.reload();
        if (result.state.restore === "failed") setWaiting(false);
      } catch {
        if (!active) return;
        if (waiting) {
          const ready = await recoveryApi.ready();
          if (active && ready.state === "ready") window.location.reload();
        } else setMessage("error");
      } finally {
        if (active) timer = setTimeout(() => void refresh(), waiting ? 2000 : 6000);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [waiting, busy]);

  async function submit(action: "save" | "backup" | "list" | "restore") {
    setBusy(true);
    setMessage("");
    setReview(false);
    try {
      if (action === "list") {
        setPoint("");
        setRemote([]);
        setSource("remote");
        const result = await recoveryApi.list();
        setRemote(result.points);
      } else if (action === "restore") {
        await recoveryApi.restore(source, point);
        setWaiting(true);
        setPoint("");
      } else {
        const result = await recoveryApi.update(action === "save" ? { action, ...policy } : { action });
        setState(result.state);
        if (action === "save") {
          setMessage("saved");
          setSource("local");
          setPoint("");
        }
      }
    } catch {
      setMessage("error");
    } finally {
      setBusy(false);
    }
  }

  const options = source === "local" ? local : remote;
  const locked = busy || waiting || state.restore === "checking" || state.restore === "restarting";
  const labels: Record<string, string> = {
    idle: t("recovery.idle"),
    saved: t("recovery.saved"),
    error: t("recovery.error"),
    queued: t("recovery.queued"),
    running: t("recovery.running"),
    verified: t("recovery.verified"),
    offline: t("recovery.offline"),
    failed: t("recovery.failed"),
    checking: t("recovery.checking"),
    restarting: t("recovery.restarting"),
    restored: t("recovery.restored"),
  };
  const label = (key?: string) => labels[key ?? "idle"] ?? t("recovery.error");
  return (
    <Stack gap="sm">
      <Text fw={600}>{t("recovery.title")}</Text>
      {message && <Text role="status">{label(message)}</Text>}
      {policy && (
        <>
          <Checkbox
            label={t("recovery.daily")}
            checked={policy.enabled}
            onChange={event => setPolicy({ ...policy, enabled: event.currentTarget.checked })}
          />
          <NumberInput
            label={t("recovery.keep")}
            min={1}
            max={90}
            allowDecimal={false}
            value={policy.keep}
            onChange={value => setPolicy({ ...policy, keep: Number(value) })}
          />
          <TextInput
            label={t("recovery.target")}
            description={t("recovery.hint")}
            value={policy.target}
            onChange={event => setPolicy({ ...policy, target: event.currentTarget.value })}
          />
          <Group>
            <Button disabled={locked || !policy.keep} onClick={() => void submit("save")}>
              {t("recovery.save")}
            </Button>
            <Button
              variant="light"
              disabled={locked || ["running", "queued"].includes(state.backup ?? "")}
              onClick={() => void submit("backup")}
            >
              {t("recovery.run")}
            </Button>
          </Group>
          <Text size="sm">
            {t("recovery.last")} · {state.last ? parseInstant(state.last).toJSDate().toLocaleString() : label()}
          </Text>
          <Text size="sm">
            {t("recovery.backup")} · {label(state.backup)}
          </Text>
          <Text size="sm">
            {t("recovery.sync")} · {label(state.sync)}
          </Text>
          <Text fw={600}>{t("recovery.wizard")}</Text>
          <Text size="sm">{t("recovery.scope")}</Text>
          <Group>
            <Button
              variant={source === "local" ? "filled" : "light"}
              disabled={locked}
              onClick={() => {
                setSource("local");
                setPoint("");
                setReview(false);
              }}
            >
              {t("recovery.local")}
            </Button>
            <Button
              variant={source === "remote" ? "filled" : "light"}
              disabled={locked}
              onClick={() => void submit("list")}
            >
              {t("recovery.remote")}
            </Button>
          </Group>
          {options.length ? (
            <label>
              {t("recovery.select")}{" "}
              <select
                disabled={locked}
                value={point}
                onChange={event => {
                  setPoint(event.target.value);
                  setReview(false);
                }}
              >
                <option value="">{t("recovery.select")}</option>
                {options.map(name => (
                  <option key={name} value={name}>
                    {name.startsWith("rescue-") ? t("recovery.rescue") : t("recovery.title")} · {pointTime(name)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <Text size="sm">{t("recovery.empty")}</Text>
          )}
          {point &&
            options.includes(point) &&
            (review ? (
              <>
                <Text c="orange">{t("recovery.warning")}</Text>
                <Group>
                  <Button variant="default" onClick={() => setReview(false)}>
                    {t("recovery.cancel")}
                  </Button>
                  <Button color="red" disabled={locked} onClick={() => void submit("restore")}>
                    {t("recovery.confirm")}
                  </Button>
                </Group>
              </>
            ) : (
              <Button disabled={locked} variant="light" onClick={() => setReview(true)}>
                {t("recovery.review")}
              </Button>
            ))}
          {(waiting || state.restore) && <Text role="status">{label(waiting ? "restarting" : state.restore)}</Text>}
        </>
      )}
    </Stack>
  );
}
