import type { VaultItem } from "@librephotos/api-client";
import { Button, Group, Modal, Progress, SegmentedControl, Stack, Text } from "@mantine/core";
import { IconArrowBackUp, IconCheck, IconLogout, IconPhoto, IconSwipe, IconTrash } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useMoveOutVaultItemsMutation,
  useTrashVaultItemsMutation,
  useVaultDuplicatesQuery,
  useVaultItemsQuery,
} from "../../api_client/vault/hooks";

type Pool = "all" | "photo" | "video" | "duplicates";
type LastAction = { item: VaultItem; action: "trash" | "keep" | "moveOut" } | null;

type Props = Readonly<{
  opened: boolean;
  onClose: () => void;
  grant: string;
}>;

export function VaultSwipeCleanupModal({ opened, onClose, grant }: Props) {
  const { t } = useTranslation();
  const [pool, setPool] = useState<Pool>("all");
  const [index, setIndex] = useState(0);
  const [last, setLast] = useState<LastAction>(null);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const itemsQuery = useVaultItemsQuery(null, opened && pool !== "duplicates" ? grant : "", {
    mediaType: pool === "photo" ? "photo" : pool === "video" ? "video" : "all",
  });
  const dupsQuery = useVaultDuplicatesQuery(grant, opened && pool === "duplicates");
  const trashMutation = useTrashVaultItemsMutation(grant, { reportsErrors: true });
  const moveOutMutation = useMoveOutVaultItemsMutation(grant, { reportsErrors: true });

  const cards = useMemo<VaultItem[]>(() => {
    if (pool === "duplicates") {
      const seen = new Set<number>();
      const list: VaultItem[] = [];
      for (const group of dupsQuery.data?.groups ?? []) {
        for (const item of group.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            list.push(item);
          }
        }
      }
      return list;
    }
    return itemsQuery.data ?? [];
  }, [pool, itemsQuery.data, dupsQuery.data]);

  useEffect(() => {
    if (!opened) {
      setIndex(0);
      setLast(null);
      setDrag({ x: 0, y: 0 });
    }
  }, [opened]);

  const card = cards[index];
  const loading = pool === "duplicates" ? dupsQuery.isPending : itemsQuery.isPending;
  const scanningDuplicates = pool === "duplicates" && Boolean(dupsQuery.data?.scanning);

  const actOnCard = useCallback(
    (action: "trash" | "keep" | "moveOut") => {
      if (!card) return;
      if (action === "trash") {
        trashMutation.mutate({ itemIds: [card.id], trashed: true });
      } else if (action === "moveOut") {
        moveOutMutation.mutate([card.id]);
      }
      setLast({ item: card, action });
      setIndex(prev => prev + 1);
      setDrag({ x: 0, y: 0 });
    },
    [card, trashMutation, moveOutMutation]
  );

  const undoLast = useCallback(() => {
    if (!last) return;
    if (last.action === "trash") {
      trashMutation.mutate({ itemIds: [last.item.id], trashed: false });
    }
    setIndex(prev => Math.max(0, prev - 1));
    setLast(null);
  }, [last, trashMutation]);

  useEffect(() => {
    if (!opened || !card) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        actOnCard("trash");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        actOnCard("keep");
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        actOnCard("moveOut");
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [opened, card, actOnCard]);

  if (!opened) return null;

  const progress = cards.length > 0 ? Math.min(100, Math.round((index / cards.length) * 100)) : 0;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="md"
      centered
      title={
        <Group gap="xs">
          <IconSwipe size={18} />
          <Text fw={600}>{t("vault.swipeTitle")}</Text>
        </Group>
      }
    >
      <Stack gap="sm">
        <SegmentedControl
          size="xs"
          fullWidth
          value={pool}
          onChange={v => {
            setPool(v as Pool);
            setIndex(0);
            setLast(null);
          }}
          data={[
            { value: "all", label: t("vault.swipePoolAll") },
            { value: "photo", label: t("vault.swipePoolPhotos") },
            { value: "video", label: t("vault.swipePoolVideos") },
            { value: "duplicates", label: t("vault.swipePoolDuplicates") },
          ]}
        />

        <Text size="xs" c="dimmed">
          {t("vault.swipeHint")}
        </Text>

        {cards.length > 0 ? <Progress value={progress} size="xs" /> : null}

        {loading ? (
          <Text size="sm" c="dimmed" ta="center" py="xl">
            {t("vault.loading")}
          </Text>
        ) : scanningDuplicates ? (
          <Text size="sm" c="dimmed" ta="center" py="xl">
            {t("vault.duplicatesScanningTitle")}
          </Text>
        ) : cards.length === 0 ? (
          <Text size="sm" c="dimmed" ta="center" py="xl">
            {t("vault.swipeEmpty")}
          </Text>
        ) : !card ? (
          <Text size="sm" c="dimmed" ta="center" py="xl">
            {t("vault.swipeDone")}
          </Text>
        ) : (
          <Stack gap="sm">
            <div
              onPointerDown={e => {
                startRef.current = { x: e.clientX, y: e.clientY };
              }}
              onPointerMove={e => {
                if (!startRef.current) return;
                setDrag({ x: e.clientX - startRef.current.x, y: e.clientY - startRef.current.y });
              }}
              onPointerUp={() => {
                startRef.current = null;
                if (drag.x < -80) actOnCard("trash");
                else if (drag.x > 80) actOnCard("keep");
                else if (drag.y < -80) actOnCard("moveOut");
                else setDrag({ x: 0, y: 0 });
              }}
              style={{
                position: "relative",
                aspectRatio: "4 / 3",
                borderRadius: 10,
                overflow: "hidden",
                background: "#111",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `translate3d(${drag.x}px, ${drag.y}px, 0) rotate(${drag.x / 28}deg)`,
                touchAction: "none",
                cursor: "grab",
              }}
            >
              {card.thumb_url || card.media_type === "photo" ? (
                <img
                  src={card.thumb_url ?? card.file_url}
                  alt={card.name}
                  draggable={false}
                  style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                />
              ) : (
                <IconPhoto size={36} color="#888" />
              )}
            </div>

            <Group justify="space-between">
              <Text size="xs" truncate title={card.name}>
                {card.name}
              </Text>
              <Text size="xs" c="dimmed">
                {t("vault.position", { index: index + 1, total: cards.length })}
              </Text>
            </Group>

            <Group justify="center" gap="xs" wrap="wrap">
              <Button
                color="red"
                variant="light"
                size="xs"
                leftSection={<IconTrash size={14} />}
                onClick={() => actOnCard("trash")}
              >
                {t("vault.swipeTrash")}
              </Button>
              <Button
                variant="default"
                size="xs"
                leftSection={<IconLogout size={14} />}
                onClick={() => actOnCard("moveOut")}
              >
                {t("vault.swipeMoveOut")}
              </Button>
              <Button
                color="green"
                variant="light"
                size="xs"
                leftSection={<IconCheck size={14} />}
                onClick={() => actOnCard("keep")}
              >
                {t("vault.swipeKeep")}
              </Button>
            </Group>
          </Stack>
        )}

        {last ? (
          <Group justify="center">
            <Button variant="subtle" size="compact-xs" leftSection={<IconArrowBackUp size={14} />} onClick={undoLast}>
              {t("vault.swipeUndo")}
            </Button>
          </Group>
        ) : null}
      </Stack>
    </Modal>
  );
}
