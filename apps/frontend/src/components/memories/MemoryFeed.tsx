import { Button, SimpleGrid, Stack, UnstyledButton } from "@mantine/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEventRecaps } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { useFetchMemoriesQuery } from "../../api_client/memories";
import { useRoamPhotosQuery } from "../../api_client/photos/hooks/useRoamPhotosQuery";
import { parseCalendarDay } from "../../util/dateUtils";
import { BlindBoxModal } from "../album/BlindBoxCard";
import { useStory } from "../album/StoryDrawer";
import { StoryPickerModal } from "../album/StoryPickerModal";
import { YearCompareModal } from "../album/YearCompareCard";
import classes from "./MemoryFeed.module.css";

export function MemoryFeed() {
  const { t } = useTranslation();
  const recaps = useEventRecaps();
  const day = useFetchMemoriesQuery();
  const roam = useRoamPhotosQuery([], false, true, { coverSafe: true });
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
  const emptyHint =
    !day.isLoading && !roam.isLoading && !memories.length
      ? covers.length
        ? t("hub.noDay")
        : t("hub.empty")
      : undefined;
  function face(label: string, index: number, hero = false, subtitle?: string) {
    const hash = covers.length ? covers[index % covers.length] : undefined;
    return (
      <span className={classes.face} data-hero={hero}>
        {hash && <img src={mediaUrl.bigThumbnail(hash)} alt="" loading={hero ? "eager" : "lazy"} />}
        <span className={classes.caption}>
          <span className={classes.title}>{label}</span>
          {subtitle && <span className={classes.subcaption}>{subtitle}</span>}
        </span>
      </span>
    );
  }
  return (
    <Stack gap="md">
      {!!recaps.data?.length && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {recaps.data.map(card => {
            const date = parseCalendarDay(card.date);
            const y = date.year;
            const age = new Date().getFullYear() - y;
            const year = age === 1 ? t("recall.last") : age === 0 ? t("recall.current") : t("recall.year", { year: y });
            const month = date.month;
            const season =
              month < 3 || month === 12
                ? t("recall.winter")
                : month < 6
                  ? t("recall.spring")
                  : month < 9
                    ? t("recall.summer")
                    : t("recall.autumn");
            const title = t(card.town ? "recall.trip" : "recall.memory", { year, season, town: card.town });
            return (
              <Stack key={card.id} gap="xs">
                <Link style={{ textDecoration: "none" }} to="/album/events/$id" params={{ id: String(card.id) }}>
                  <span className={classes.face} data-hero>
                    <img src={mediaUrl.bigThumbnail(card.cover)} alt="" />
                    <span className={classes.caption}>{title}</span>
                  </span>
                </Link>
                <Button variant="light" onClick={() => story.open({ image_hashes: card.hashes })}>
                  {t(card.total > card.hashes.length ? "recall.sample" : "recall.story", { n: card.total })}
                </Button>
              </Stack>
            );
          })}
        </SimpleGrid>
      )}
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <UnstyledButton aria-label={t("hub.today")} component={Link} to="/memories">
          {face(t("hub.today"), 0, true, emptyHint)}
        </UnstyledButton>
        <UnstyledButton aria-label={t("hub.compare")} onClick={() => setPanel("compare")}>
          {face(t("hub.compare"), 1, true)}
        </UnstyledButton>
      </SimpleGrid>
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
