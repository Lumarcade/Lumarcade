import { Button, Modal, Stack, Text } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useFetchUserAlbumsQuery } from "../../api_client/albums/hooks";

export function StoryPickerModal({ onClose, onPick }: { onClose: () => void; onPick: (id: number) => void }) {
  const { t } = useTranslation();
  const albums = useFetchUserAlbumsQuery();
  return (
    <Modal opened onClose={onClose} title={t("hub.story")}>
      <Stack>
        <Text size="sm">{t("hub.pick")}</Text>
        <Button component={Link} to="/">
          {t("hub.all")}
        </Button>
        {albums.data?.map(album => (
          <Button variant="light" key={album.id} disabled={!album.photo_count} onClick={() => onPick(Number(album.id))}>
            {album.title}
          </Button>
        ))}
      </Stack>
    </Modal>
  );
}
