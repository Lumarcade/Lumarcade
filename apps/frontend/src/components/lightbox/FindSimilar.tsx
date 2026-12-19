import { Alert, Button, Image, Modal, SimpleGrid, Stack, Text, UnstyledButton } from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useSimilarImages } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";

export function FindSimilar({ hash }: { hash: string }) {
  const { t } = useTranslation();
  const [opened, { open, close }] = useDisclosure(false);
  return (
    <>
      <Button variant="light" onClick={open}>
        {t("windowsCleanup.similar")}
      </Button>
      <Modal opened={opened} onClose={close} title={t("windowsCleanup.similar")} size="lg">
        {opened && <SimilarResults hash={hash} close={close} />}
      </Modal>
    </>
  );
}

function SimilarResults({ hash, close }: { hash: string; close: () => void }) {
  const { t } = useTranslation();
  const query = useSimilarImages(hash, true);
  return (
    <Stack>
      {query.isFetching && <Text>{t("windowsLibrary.loading")}</Text>}
      {query.isError && <Alert color="red">{t("windowsLibrary.error")}</Alert>}
      {!query.isFetching && query.data?.status === "no_vector" && <Text>{t("windowsCleanup.noVector")}</Text>}
      {!query.isFetching && query.data?.status === "empty" && <Text>{t("windowsCleanup.noSimilar")}</Text>}
      <SimpleGrid cols={{ base: 2, sm: 3 }}>
        {!query.isFetching &&
          query.data?.items.map(item => (
            <UnstyledButton
              key={item.image_hash}
              renderRoot={props => <Link {...props} to="/photo/$id" params={{ id: item.image_hash }} />}
              onClick={close}
            >
              <Image src={mediaUrl.bigThumbnail(item.image_hash)} alt="" h={120} fit="contain" />
              <Text size="sm">
                {Math.round(item.score * 100)}% {item.date?.slice(0, 10)}
              </Text>
            </UnstyledButton>
          ))}
      </SimpleGrid>
    </Stack>
  );
}
