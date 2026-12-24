import { Media, type BlindBoxItem } from "@librephotos/api-client";
import { Alert, Badge, Button, Group, Image, Loader, Modal, Stack, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconFolderPlus,
  IconGift,
  IconHeart,
  IconHeartFilled,
  IconRefresh,
  IconTrash,
  IconVideo,
} from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchBlindBox } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { useMarkPhotosDeletedMutation, useSetFavoritePhotosMutation } from "../../api_client/photos/hooks";
import { isPrivateDoor } from "../../util/privateDoor";
import { Lightbox } from "../lightbox";
import { AlbumEditModal } from "../modals/AlbumEdit/AlbumEditModal";
import type { PhotoRef, Selected } from "../photolist/photoListSelection";

export function BlindBoxEntry() {
  const { t } = useTranslation();
  const [opened, { open, close }] = useDisclosure(false);
  if (isPrivateDoor()) return null;
  return (
    <>
      <UnstyledButton
        p="md"
        onClick={open}
        style={{
          borderRadius: "var(--mantine-radius-lg)",
          background: "var(--app-surface-1)",
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <Group gap="xs">
          <IconGift size={20} stroke={1.75} />
          <Text fw={600} size="sm">
            {t("windowsBlindBox.title")}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          {t("windowsBlindBox.subtitle")}
        </Text>
      </UnstyledButton>
      {opened && <BlindBoxModal onClose={close} />}
    </>
  );
}

export function BlindBoxModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [item, setItem] = useState<BlindBoxItem | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [lightboxOpen, { open: openLightbox, close: closeLightbox }] = useDisclosure(false);
  const [albumOpen, { open: openAlbum, close: closeAlbum }] = useDisclosure(false);
  const seenRef = useRef<string[]>([]);
  const [hasSeen, setHasSeen] = useState(false);

  const setFavorite = useSetFavoritePhotosMutation();
  const markDeleted = useMarkPhotosDeletedMutation();

  const drawNext = useCallback(async (excludeList: string[]) => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetchBlindBox(excludeList);
      setItem(res.item);
      setRemaining(res.remaining);
      if (res.item && !seenRef.current.includes(res.item.image_hash)) {
        seenRef.current = [...seenRef.current, res.item.image_hash];
        setHasSeen(true);
      }
    } catch {
      setError(true);
      setItem(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    seenRef.current = [];
    setHasSeen(false);
    void drawNext([]);
  }, [drawNext]);

  const handleToggleFavorite = async () => {
    if (!item || busy) return;
    setBusy(true);
    setError(false);
    try {
      const nextFav = !item.favorite;
      await setFavorite.mutateAsync({ image_hashes: [item.image_hash], favorite: nextFav });
      setItem({ ...item, favorite: nextFav });
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const handleTrash = async () => {
    if (!item || busy) return;
    setBusy(true);
    setError(false);
    try {
      await markDeleted.mutateAsync({ image_hashes: [item.image_hash], deleted: true });
      await drawNext(seenRef.current);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const handleNext = () => {
    if (loading || busy) return;
    void drawNext(seenRef.current);
  };

  const handleDrawAgain = () => {
    if (loading || busy) return;
    seenRef.current = [];
    setHasSeen(false);
    void drawNext([]);
  };

  const selection: Selected<PhotoRef> | null = item
    ? {
        kind: "some",
        items: [{ id: item.id, image_hash: item.image_hash, type: item.video ? Media.VIDEO : Media.IMAGE }],
      }
    : null;

  return (
    <>
      {lightboxOpen && item && (
        <Lightbox
          isPublic={false}
          idx2hash={[{ id: item.id, image_hash: item.image_hash }]}
          selectedImage={item.image_hash}
          onCloseRequest={closeLightbox}
          onChangedIndex={() => undefined}
        />
      )}
      {selection && <AlbumEditModal isOpen={albumOpen} onRequestClose={closeAlbum} selection={selection} />}
      <Modal opened={!lightboxOpen} onClose={onClose} title={t("windowsBlindBox.title")} size="lg" centered>
        <Stack gap="md">
          {error && <Alert color="red">{t("windowsLibrary.error")}</Alert>}
          {loading ? (
            <Group justify="center" py="xl">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t("windowsLibrary.loading")}
              </Text>
            </Group>
          ) : !item ? (
            <Stack align="center" gap="sm" py="lg">
              <Text c="dimmed" ta="center">
                {hasSeen ? t("windowsBlindBox.exhausted") : t("windowsBlindBox.empty")}
              </Text>
              {hasSeen && (
                <Button variant="light" leftSection={<IconRefresh size={16} />} onClick={handleDrawAgain}>
                  {t("windowsBlindBox.drawAgain")}
                </Button>
              )}
            </Stack>
          ) : (
            <>
              <UnstyledButton
                onClick={openLightbox}
                style={{
                  borderRadius: 12,
                  overflow: "hidden",
                  background: "var(--mantine-color-dark-8)",
                  position: "relative",
                  display: "block",
                  width: "100%",
                }}
              >
                <Image
                  src={mediaUrl.bigThumbnail(item.image_hash)}
                  alt={t("windowsBlindBox.title")}
                  h={{ base: 260, sm: 380 }}
                  fit="contain"
                />
                {item.video && (
                  <Badge
                    pos="absolute"
                    top={10}
                    right={10}
                    leftSection={<IconVideo size={12} />}
                    variant="filled"
                    color="dark"
                  >
                    {t("windowsBlindBox.videoBadge")}
                  </Badge>
                )}
              </UnstyledButton>

              <Group justify="space-between" align="center" wrap="wrap" gap="xs">
                <Group gap="xs" wrap="wrap">
                  <Text size="sm" fw={500}>
                    {item.taken ? item.taken.slice(0, 10) : t("windowsBlindBox.unknownDate")}
                  </Text>
                  {item.place && (
                    <Text size="sm" c="dimmed">
                      · {item.place}
                    </Text>
                  )}
                </Group>
                <Group gap="xs">
                  <Text size="xs" c="dimmed">
                    {t("windowsBlindBox.openOriginal")}
                  </Text>
                  <Badge variant="light">{t("windowsBlindBox.remaining", { count: remaining })}</Badge>
                </Group>
              </Group>

              <Group justify="space-between" wrap="wrap" gap="xs">
                <Group gap="xs" wrap="wrap">
                  <Button
                    variant={item.favorite ? "filled" : "light"}
                    color={item.favorite ? "red" : "gray"}
                    leftSection={item.favorite ? <IconHeartFilled size={16} /> : <IconHeart size={16} />}
                    loading={busy}
                    onClick={() => void handleToggleFavorite()}
                  >
                    {item.favorite ? t("windowsBlindBox.unfavorite") : t("windowsBlindBox.favorite")}
                  </Button>
                  <Button
                    variant="light"
                    leftSection={<IconFolderPlus size={16} />}
                    disabled={busy}
                    onClick={openAlbum}
                  >
                    {t("windowsBlindBox.addToAlbum")}
                  </Button>
                  <Button
                    variant="light"
                    color="red"
                    leftSection={<IconTrash size={16} />}
                    loading={busy}
                    onClick={() => void handleTrash()}
                  >
                    {t("windowsBlindBox.moveToTrash")}
                  </Button>
                </Group>
                <Button leftSection={<IconRefresh size={16} />} disabled={busy} onClick={handleNext}>
                  {t("windowsBlindBox.next")}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Modal>
    </>
  );
}
