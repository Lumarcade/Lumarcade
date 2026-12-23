import { Alert, Button, Group, Image, Modal, SimpleGrid, Stack, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useDebouncedValue, useDisclosure } from "@mantine/hooks";
import { IconTextRecognition } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOcrDrawer } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { Lightbox } from "../lightbox";

type Kind = "all" | "screenshots" | "documents";
const kinds: Kind[] = ["all", "screenshots", "documents"];

export function OcrDrawer({ opened, onClose }: { opened: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<Kind>("all");
  const [term, setTerm] = useState("");
  const [debouncedTerm] = useDebouncedValue(term, 250);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const query = useOcrDrawer(kind, debouncedTerm, page, opened);
  return (
    <>
      {selected && (
        <Lightbox
          isPublic={false}
          idx2hash={(query.data?.items ?? []).map(item => ({ id: item.image_hash, image_hash: item.image_hash }))}
          selectedImage={selected}
          onCloseRequest={() => setSelected(null)}
          onChangedIndex={() => undefined}
        />
      )}
      <Modal opened={opened && !selected} onClose={onClose} title={t("windowsLibrary.ocrTitle")} size="xl" fullScreen>
        <Stack>
          <TextInput
            label={t("windowsLibrary.search")}
            placeholder={t("windowsLibrary.searchHint")}
            value={term}
            onChange={event => {
              setTerm(event.currentTarget.value);
              setPage(1);
            }}
          />
          <Group gap="xs">
            {kinds.map(value => (
              <Button
                key={value}
                variant={kind === value ? "filled" : "light"}
                onClick={() => {
                  setKind(value);
                  setPage(1);
                }}
              >
                {t(`windowsLibrary.${value}`)}
              </Button>
            ))}
          </Group>
          {query.isError && <Alert color="red">{t("windowsLibrary.error")}</Alert>}
          {query.isFetching && <Text c="dimmed">{t("windowsLibrary.loading")}</Text>}
          {query.data?.items.length === 0 && (
            <Text c="dimmed">{t(term || kind !== "all" ? "windowsLibrary.noMatches" : "windowsLibrary.ocrEmpty")}</Text>
          )}
          <SimpleGrid cols={{ base: 2, sm: 3, md: 4 }}>
            {query.data?.items.map(item => (
              <UnstyledButton key={item.image_hash} onClick={() => setSelected(item.image_hash)}>
                <Image src={mediaUrl.bigThumbnail(item.image_hash)} alt="" loading="lazy" h={140} fit="contain" />
                <Text size="sm" lineClamp={3} style={{ overflowWrap: "anywhere" }}>
                  {item.snippet}
                </Text>
              </UnstyledButton>
            ))}
          </SimpleGrid>
          <Group justify="center">
            <Button disabled={page === 1} onClick={() => setPage(value => value - 1)}>
              {t("windowsLibrary.previous")}
            </Button>
            <Text>{page}</Text>
            <Button disabled={!query.data?.has_more} onClick={() => setPage(value => value + 1)}>
              {t("windowsLibrary.next")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

export function OcrDrawerEntry() {
  const { t } = useTranslation();
  const [opened, { open, close }] = useDisclosure(false);
  return (
    <>
      <UnstyledButton
        p="md"
        onClick={open}
        style={{ borderRadius: "var(--mantine-radius-lg)", background: "var(--app-surface-1)" }}
      >
        <Group gap="xs">
          <IconTextRecognition size={20} stroke={1.75} />
          <Text fw={600} size="sm">
            {t("windowsLibrary.ocrTitle")}
          </Text>
        </Group>
      </UnstyledButton>
      <OcrDrawer opened={opened} onClose={close} />
    </>
  );
}
