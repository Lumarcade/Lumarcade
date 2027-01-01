import { Alert, Button, Group, Image, Modal, Progress, Select, Stack, Text } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconBlur, IconSwipe } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchCleanupPool } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { useMarkPhotosDeletedMutation } from "../../api_client/photos/hooks";
import { useVaultStatusQuery } from "../../api_client/vault/hooks";
import { isPrivateDoor, privateAlbumUrl } from "../../util/privateDoor";
import { MoveToVaultModal } from "../vault/MoveToVaultModal";
import { HubTile } from "./HubTile";

type Card = { image_hash: string; video: boolean };
type Action = "trash" | "keep" | "private";

export function SwipeCleanupEntry({
  blurry = false,
  variant = "button",
}: {
  blurry?: boolean;
  variant?: "button" | "tile";
} = {}) {
  const { t } = useTranslation();
  const [opened, { open, close }] = useDisclosure(false);
  if (isPrivateDoor()) return null;
  const label = blurry ? t("windowsCleanup.blurry") : t("windowsCleanup.title");
  return (
    <>
      {variant === "tile" ? (
        <HubTile
          icon={blurry ? IconBlur : IconSwipe}
          label={label}
          description={blurry ? t("hub.blurryCleanupDesc") : t("hub.swipeCleanupDesc")}
          accent={blurry ? "warning" : "primary"}
          onClick={open}
          testId={blurry ? "hub-cleanup-blurry" : "hub-cleanup-swipe"}
        />
      ) : (
        <Button variant="light" onClick={open}>
          {label}
        </Button>
      )}
      {opened && <SwipeCleanup initialPool={blurry ? "blurry" : "recent"} onClose={close} />}
    </>
  );
}

function useCleanupBatch(initialPool: string) {
  const [pool, setPool] = useState(initialPool);
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string>();
  const [cards, setCards] = useState<Card[]>([]);
  const [index, setIndex] = useState(0);
  const [last, setLast] = useState<Action | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void fetchCleanupPool(pool, cursor).then(
      data => {
        if (active) {
          setNext(data.next_cursor ?? undefined);
          setCards(data.items);
          setIndex(0);
          setLast(null);
          setBusy(false);
        }
      },
      () => {
        if (active) {
          setError(true);
          setNext(undefined);
          setCards([]);
          setIndex(0);
          setLast(null);
          setBusy(false);
        }
      }
    );
    return () => {
      active = false;
    };
  }, [pool, cursor]);

  function loadBatch(value: string, after?: string) {
    setBusy(true);
    setError(false);
    setNext(undefined);
    setCursor(after);
    setPool(value);
  }

  return { pool, next, cards, index, setIndex, last, setLast, busy, setBusy, error, setError, loadBatch };
}

export function SwipeCleanup({ onClose, initialPool = "recent" }: { onClose: () => void; initialPool?: string }) {
  const { t } = useTranslation();
  const { pool, next, cards, index, setIndex, last, setLast, busy, setBusy, error, setError, loadBatch } =
    useCleanupBatch(initialPool);
  const [move, setMove] = useState(false);
  const [setup, setSetup] = useState(false);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const start = useRef<{ x: number; y: number } | null>(null);
  const deleted = useMarkPhotosDeletedMutation();
  const vault = useVaultStatusQuery("", true);
  const card = cards[index];

  useEffect(() => {
    for (const next of cards.slice(index + 1, index + 3)) {
      const img = new window.Image();
      img.src = mediaUrl.bigThumbnail(next.image_hash);
    }
  }, [cards, index]);

  const advance = (action: Action) => {
    setLast(action);
    setIndex(value => value + 1);
  };

  const act = async (action: Action) => {
    if (!card || busy || move) return;
    setError(false);
    if (action === "private") {
      if (vault.isPending || vault.isError) {
        setError(true);
        return;
      }
      if (!vault.data?.has_passphrase) {
        setSetup(true);
        return;
      }
      setMove(true);
      return;
    }
    if (action === "trash") {
      setBusy(true);
      try {
        await deleted.mutateAsync({ image_hashes: [card.image_hash], deleted: true });
      } catch {
        setError(true);
        return;
      } finally {
        setBusy(false);
      }
    }
    advance(action);
  };

  const undo = async () => {
    const previous = cards[index - 1];
    if (!last || last === "private" || busy || !previous) return;
    if (last === "trash") {
      setBusy(true);
      try {
        await deleted.mutateAsync({ image_hashes: [previous.image_hash], deleted: false });
      } catch {
        setError(true);
        return;
      } finally {
        setBusy(false);
      }
    }
    setIndex(value => value - 1);
    setLast(null);
  };

  const direction = (x: number, y: number): Action | null => {
    if (y < -60 && Math.abs(y) > Math.abs(x)) return "private";
    if (Math.abs(x) > 60 && Math.abs(x) > Math.abs(y)) return x < 0 ? "trash" : "keep";
    return null;
  };
  const preview = direction(drag.x, drag.y);
  const color = preview === "trash" ? "red" : preview === "keep" ? "green" : "var(--app-label-purple)";
  const privateUrl = privateAlbumUrl();

  return (
    <Modal
      opened
      onClose={() => {
        if (!busy && !move) onClose();
      }}
      withCloseButton={!busy && !move}
      title={t("windowsCleanup.title")}
      fullScreen
      closeOnEscape={!busy && !move}
      closeOnClickOutside={!busy && !move}
    >
      <Stack
        tabIndex={0}
        data-autofocus
        maw={600}
        mx="auto"
        onKeyDown={event => {
          if (event.target instanceof HTMLInputElement || move || event.repeat) return;
          const action =
            event.key === "ArrowLeft"
              ? "trash"
              : event.key === "ArrowRight"
                ? "keep"
                : event.key === "ArrowUp"
                  ? "private"
                  : null;
          if (action) {
            event.preventDefault();
            void act(action);
          }
        }}
      >
        <Select
          label={t("windowsCleanup.pool")}
          value={pool}
          disabled={busy || move}
          data={[
            { value: "recent", label: t("windowsCleanup.recent") },
            { value: "duplicates", label: t("windowsCleanup.duplicates") },
            { value: "blurry", label: t("windowsCleanup.blurry") },
            { value: "unrated", label: t("windowsCleanup.unrated") },
          ]}
          onChange={value => {
            if (value && value !== pool) {
              setSetup(false);
              loadBatch(value);
            }
          }}
        />
        <Text>
          {index} / {cards.length}
        </Text>
        <Progress value={cards.length ? (index / cards.length) * 100 : 0} />
        {error && <Alert color="red">{t("windowsLibrary.error")}</Alert>}
        {setup && (
          <Alert color="var(--app-label-purple)">
            {t("windowsCleanup.setup")}{" "}
            {privateUrl && (
              <Button component="a" href={privateUrl}>
                {t("windowsCleanup.private")}
              </Button>
            )}
          </Alert>
        )}
        {busy && <Text>{t("windowsLibrary.loading")}</Text>}
        {!busy && !card && next && (
          <Button onClick={() => loadBatch(pool, next)}>{t("windowsCleanup.nextBatch")}</Button>
        )}
        {!busy && !card && !next && !error && <Text>{t("windowsCleanup.done")}</Text>}
        {card && (
          <div
            style={{
              position: "relative",
              touchAction: "none",
              borderRadius: 12,
              overflow: "hidden",
              background: "var(--mantine-color-dark-8)",
              boxShadow: "0 5px 0 var(--app-surface-1), 0 10px 0 var(--app-surface-2)",
            }}
            onPointerDown={event => {
              if (busy || move || !event.isPrimary) return;
              start.current = { x: event.clientX, y: event.clientY };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              if (start.current) setDrag({ x: event.clientX - start.current.x, y: event.clientY - start.current.y });
            }}
            onPointerCancel={() => {
              start.current = null;
              setDrag({ x: 0, y: 0 });
            }}
            onPointerUp={event => {
              const origin = start.current;
              start.current = null;
              setDrag({ x: 0, y: 0 });
              if (!origin) return;
              const action = direction(event.clientX - origin.x, event.clientY - origin.y);
              if (action) void act(action);
            }}
          >
            <Image
              src={mediaUrl.bigThumbnail(card.image_hash)}
              alt={t("windowsCleanup.card")}
              draggable={false}
              h="55vh"
              fit="contain"
              style={{ transform: `translate(${drag.x * 0.25}px, ${drag.y * 0.25}px)` }}
            />
            {preview && (
              <Text pos="absolute" top={20} left={20} p="md" bg={color} c="white" style={{ opacity: 0.8 }}>
                {t(`windowsCleanup.${preview}`)}
              </Text>
            )}
          </div>
        )}
        <Group grow>
          <Button color="red" disabled={busy || !card || move} onClick={() => void act("trash")}>
            {t("windowsCleanup.trash")}
          </Button>
          <Button color="var(--app-label-purple)" disabled={busy || !card || move} onClick={() => void act("private")}>
            {t("windowsCleanup.private")}
          </Button>
          <Button color="green" disabled={busy || !card || move} onClick={() => void act("keep")}>
            {t("windowsCleanup.keep")}
          </Button>
        </Group>
        <Button variant="default" disabled={!last || last === "private" || busy || move} onClick={() => void undo()}>
          {t("windowsCleanup.undo")}
        </Button>
        {last === "private" && (
          <Text size="sm" c="dimmed">
            {t("windowsCleanup.privateUndoHint")}
          </Text>
        )}
        {move && card && (
          <MoveToVaultModal
            opened
            onClose={() => setMove(false)}
            selection={{ image_hashes: [card.image_hash] }}
            count={1}
            onImported={() => {
              setMove(false);
              advance("private");
            }}
          />
        )}
      </Stack>
    </Modal>
  );
}
