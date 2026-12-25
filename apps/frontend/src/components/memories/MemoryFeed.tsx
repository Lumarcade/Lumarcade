import { SimpleGrid, Stack, Text, UnstyledButton } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { useFetchMemoriesQuery } from "../../api_client/memories";
import { useRoamPhotosQuery } from "../../api_client/photos/hooks/useRoamPhotosQuery";
import { BlindBoxModal } from "../album/BlindBoxCard";
import { useStory } from "../album/StoryDrawer";
import { StoryPickerModal } from "../album/StoryPickerModal";
import { YearCompareModal } from "../album/YearCompareCard";
import classes from "./MemoryFeed.module.css";

export function MemoryFeed() {
  const { t } = useTranslation();
  const day = useFetchMemoriesQuery();
  const roam = useRoamPhotosQuery([], false);
  const story = useStory();
  const [panel, setPanel] = useState<"compare" | "blind" | "story" | null>(null);
  const close = () => setPanel(null);
  const memories = day.data?.results ?? [];
  const covers = [
    ...new Set(
      [...memories.map(item => item.cover.image_hash), ...(roam.data ?? []).map(item => item.image_hash)].filter(
        Boolean
      )
    ),
  ];
  function face(label: string, index: number, hero = false) {
    const hash = covers.length ? covers[index % covers.length] : undefined;
    return (
      <span className={classes.face} data-hero={hero}>
        {hash && <img src={mediaUrl.bigThumbnail(hash)} alt="" loading={hero ? "eager" : "lazy"} />}
        <span className={classes.caption}>{label}</span>
      </span>
    );
  }
  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <UnstyledButton aria-label={t("hub.today")} component={Link} to="/memories">
          {face(t("hub.today"), 0, true)}
        </UnstyledButton>
        <UnstyledButton aria-label={t("hub.compare")} onClick={() => setPanel("compare")}>
          {face(t("hub.compare"), 1, true)}
        </UnstyledButton>
      </SimpleGrid>
      {!day.isLoading && !roam.isLoading && !memories.length && (
        <Text c="dimmed" size="sm">
          {covers.length ? t("hub.noDay") : t("hub.empty")}
        </Text>
      )}
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        <UnstyledButton aria-label={t("hub.blind")} onClick={() => setPanel("blind")}>
          {face(t("hub.blind"), 2)}
        </UnstyledButton>
        <UnstyledButton aria-label={t("hub.roam")} component={Link} to="/roam">
          {face(t("hub.roam"), 3)}
        </UnstyledButton>
        <UnstyledButton aria-label={t("hub.story")} onClick={() => setPanel("story")}>
          {face(t("hub.story"), 4)}
        </UnstyledButton>
      </SimpleGrid>
      {panel === "compare" && <YearCompareModal onClose={close} />}
      {panel === "blind" && <BlindBoxModal onClose={close} />}
      {panel === "story" && (
        <StoryPickerModal
          onClose={close}
          onPick={id => {
            close();
            story.open({ album_id: id });
          }}
        />
      )}
      {story.panel}
    </Stack>
  );
}
