import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Drawer,
  Group,
  Image,
  Loader,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { IconBook } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createStory } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import type { PhotoSelection } from "../../api_client/photos/photoSelection";
import { isPrivateDoor } from "../../util/privateDoor";
import { DisabledReason } from "../common/DisabledReason";
import { Panel } from "../common/surfaces/Panel";
import { download, markdown, renderStory, type Story } from "./storyExport";

type Source = PhotoSelection | { album_id: number };
export function useStory() {
  const { t } = useTranslation();
  const sequence = useRef(0);
  const [panel, setPanel] = useState<React.ReactNode>(null);
  function open(source: Source, count?: number) {
    if (isPrivateDoor()) return;
    const id = ++sequence.current;
    function close() {
      sequence.current++;
      setPanel(null);
    }
    function show(content: React.ReactNode) {
      if (id === sequence.current)
        setPanel(
          <Drawer
            opened
            onClose={close}
            position="right"
            size="min(100vw, 720px)"
            title={t("story.entry")}
            zIndex={400}
          >
            {content}
          </Drawer>
        );
    }
    if (count !== undefined && count > 60) {
      show(<Alert>{t("story.limit")}</Alert>);
      return;
    }
    show(<Loader />);
    void createStory(source)
      .then(data => show(<Editor initial={{ days: data.days, title: data.title || t("story.fallback"), intro: "" }} />))
      .catch((error: unknown) =>
        show(
          <Alert>
            {t(error instanceof Object && "status" in error && error.status === 413 ? "story.limit" : "story.fail")}
          </Alert>
        )
      );
  }
  return { panel, open, label: t("story.entry") };
}

export function StoryButton({ source, count }: { source: PhotoSelection; count: number }) {
  const { t } = useTranslation();
  const { panel, open, label } = useStory();
  if (isPrivateDoor()) return null;
  return (
    <>
      <DisabledReason label={label} reason={count < 2 && t("story.minimum")}>
        <ActionIcon variant="subtle" aria-label={label} onClick={() => open(source, count)}>
          <IconBook size={20} />
        </ActionIcon>
      </DisabledReason>
      {panel}
    </>
  );
}

function Editor({ initial }: { initial: Story }) {
  const { t } = useTranslation();
  const [story, setStory] = useState(initial);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const { days } = story;
  const dates = days.flatMap(day => (day.date ? [day.date] : []));
  const places = [...new Set(days.flatMap(day => day.items.map(item => item.place)).filter(Boolean))];
  const unknown = t("story.unknown");
  async function share(mode: "copy" | "save" | "png") {
    setBusy(true);
    setMessage("");
    try {
      if (mode === "png") download(await renderStory(story, unknown, t("story.missing")), "story.png");
      else {
        const text = markdown(story, unknown);
        if (mode === "copy") {
          await navigator.clipboard.writeText(text);
          setMessage(t("story.done"));
        } else download(new Blob([text], { type: "text/markdown;charset=utf-8" }), "story.md");
      }
    } catch (error) {
      setMessage(t(error instanceof RangeError ? "story.tall" : "story.error"));
    } finally {
      setBusy(false);
    }
  }
  function edit(d: number, i: number, change: number | string | null) {
    const revised = days.map((day, index) => {
      if (index !== d) return day;
      const items = [...day.items];
      const item = items[i];
      if (!item) return day;
      if (change === null) items.splice(i, 1);
      else if (typeof change === "string") items[i] = { ...item, caption: change };
      else {
        items.splice(i, 1);
        items.splice(i + change, 0, item);
      }
      return { ...day, items };
    });
    setStory({ ...story, days: revised.filter(day => day.items.length) });
    setMessage("");
  }
  if (!days.length) return <Alert>{t("story.empty")}</Alert>;
  return (
    <Stack>
      <TextInput
        label={t("story.title")}
        value={story.title}
        onChange={e => setStory({ ...story, title: e.currentTarget.value })}
      />
      <Textarea
        autosize
        label={t("story.intro")}
        value={story.intro}
        onChange={e => setStory({ ...story, intro: e.currentTarget.value })}
      />
      <Group gap="xs">
        <Text>{[...new Set([...dates.slice(0, 1), ...dates.slice(-1)])].join(" – ")}</Text>
        <Text>{t("story.days", { n: dates.length })}</Text>
        {places.map(place => (
          <Badge key={place} variant="light">
            {place}
          </Badge>
        ))}
      </Group>
      <Text size="sm" c="dimmed">
        {t("story.hint")}
      </Text>
      <Group gap="xs">
        {(["copy", "save", "png"] as const).map(mode => (
          <Button
            key={mode}
            loading={busy}
            variant={mode === "png" ? "filled" : "light"}
            onClick={() => void share(mode)}
          >
            {t(`story.${mode}` as const)}
          </Button>
        ))}
      </Group>
      {message && <Alert>{message}</Alert>}
      {days.map((day, d) => (
        <Stack key={day.date ?? unknown} gap="xs">
          <Text fw={700} size="lg">
            {day.date || unknown}
          </Text>
          {day.items.map((item, i) => (
            <Panel key={item.image_hash} p="sm">
              <Group wrap="nowrap" align="start" gap="sm">
                <Image
                  src={mediaUrl.bigThumbnail(item.image_hash)}
                  alt={item.filename}
                  loading="lazy"
                  w={80}
                  h={96}
                  radius="sm"
                />
                <Stack style={{ flex: 1, minWidth: 0 }} gap="xs">
                  <Group gap="xs">
                    <Text size="sm">{item.time}</Text>
                    {item.place && <Badge variant="light">{item.place}</Badge>}
                  </Group>
                  <Textarea
                    aria-label={t("story.caption")}
                    placeholder={t("story.caption")}
                    autosize
                    value={item.caption}
                    onChange={e => edit(d, i, e.currentTarget.value)}
                  />
                </Stack>
              </Group>
              <Group gap={2} mt="xs" justify="end">
                <Button size="compact-xs" variant="subtle" disabled={!i} onClick={() => edit(d, i, -1)}>
                  {t("story.up")}
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  disabled={i === day.items.length - 1}
                  onClick={() => edit(d, i, 1)}
                >
                  {t("story.down")}
                </Button>
                <Button size="compact-xs" color="red" variant="subtle" onClick={() => edit(d, i, null)}>
                  {t("story.remove")}
                </Button>
              </Group>
            </Panel>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}
