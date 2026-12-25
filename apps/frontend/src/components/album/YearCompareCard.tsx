import type { YearCompareMode, YearComparePair } from "@librephotos/api-client";
import {
  Alert,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Loader,
  Modal,
  SegmentedControl,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconArrowsLeftRight, IconColumns2, IconPhoto, IconRefresh, IconVideo } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchYearCompare } from "../../api_client/integrity/hooks";
import { mediaUrl } from "../../api_client/media/mediaUrl";
import { isPrivateDoor } from "../../util/privateDoor";
import { Lightbox } from "../lightbox";

const clampSplit = (value: number) => Math.min(95, Math.max(5, value));

export function YearCompareEntry() {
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
          <IconColumns2 size={20} stroke={1.75} />
          <Text fw={600} size="sm">
            {t("windowsYearCompare.title")}
          </Text>
        </Group>
        <Text size="xs" c="dimmed">
          {t("windowsYearCompare.subtitle")}
        </Text>
      </UnstyledButton>
      {opened && <YearCompareModal onClose={close} />}
    </>
  );
}

export function YearCompareModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<YearCompareMode>("auto");
  const [pair, setPair] = useState<YearComparePair | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [split, setSplit] = useState(50);
  const [hasSeen, setHasSeen] = useState(false);
  const [lightboxHash, setLightboxHash] = useState<string | null>(null);
  const seenRef = useRef<string[]>([]);
  const active = useRef<symbol | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const loadPair = useCallback(async (nextMode: YearCompareMode, excludeList: string[]) => {
    if (active.current) return;
    const token = Symbol();
    active.current = token;
    setLoading(true);
    setError(false);
    try {
      const res = await fetchYearCompare(nextMode, excludeList);
      if (active.current !== token) return;
      setPair(res.pair);
      setRemaining(res.remaining);
      if (res.pair && !seenRef.current.includes(res.pair.pair_key)) {
        seenRef.current = [...seenRef.current, res.pair.pair_key];
        setHasSeen(true);
      }
    } catch {
      if (active.current !== token) return;
      setError(true);
      setPair(null);
    } finally {
      if (active.current === token) {
        active.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    seenRef.current = [];
    setHasSeen(false);
    setSplit(50);
    void loadPair(mode, []);
    return () => {
      active.current = null;
    };
  }, [loadPair, mode]);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    setSplit(clampSplit(((clientX - rect.left) / rect.width) * 100));
  };

  const handleModeChange = (value: string) => {
    if (value === "auto" || value === "date" || value === "person" || value === "place") {
      setMode(value);
    }
  };

  const handleNext = () => {
    if (loading || active.current) return;
    setSplit(50);
    void loadPair(mode, seenRef.current);
  };

  const handleDrawAgain = () => {
    if (loading || active.current) return;
    seenRef.current = [];
    setHasSeen(false);
    setSplit(50);
    void loadPair(mode, []);
  };

  const seasonLabels: Record<string, string> = {
    spring: t("windowsYearCompare.season.spring"),
    summer: t("windowsYearCompare.season.summer"),
    autumn: t("windowsYearCompare.season.autumn"),
    winter: t("windowsYearCompare.season.winter"),
  };

  const reasonLabel = pair
    ? pair.reason === "same_season"
      ? (seasonLabels[pair.label] ?? pair.label)
      : pair.label
    : "";

  return (
    <>
      {lightboxHash && pair && (
        <Lightbox
          isPublic={false}
          idx2hash={[
            { id: pair.before.id, image_hash: pair.before.image_hash },
            { id: pair.after.id, image_hash: pair.after.image_hash },
          ]}
          selectedImage={lightboxHash}
          onCloseRequest={() => setLightboxHash(null)}
          onChangedIndex={() => undefined}
        />
      )}
      <Modal opened={!lightboxHash} onClose={onClose} title={t("windowsYearCompare.title")} size="lg" centered>
        <Stack gap="md">
          <SegmentedControl
            fullWidth
            value={mode}
            onChange={handleModeChange}
            data={[
              { value: "auto", label: t("windowsYearCompare.mode.auto") },
              { value: "date", label: t("windowsYearCompare.mode.date") },
              { value: "person", label: t("windowsYearCompare.mode.person") },
              { value: "place", label: t("windowsYearCompare.mode.place") },
            ]}
          />

          {error && <Alert color="red">{t("windowsLibrary.error")}</Alert>}

          {loading ? (
            <Group justify="center" py="xl">
              <Loader size="sm" />
              <Text size="sm" c="dimmed">
                {t("windowsLibrary.loading")}
              </Text>
            </Group>
          ) : !pair ? (
            <Stack align="center" gap="sm" py="lg">
              <Text c="dimmed" ta="center" fw={500}>
                {hasSeen ? t("windowsYearCompare.exhausted") : t("windowsYearCompare.empty")}
              </Text>
              {!hasSeen && (
                <Text size="xs" c="dimmed" ta="center">
                  {t("windowsYearCompare.emptyHint")}
                </Text>
              )}
              <Group gap="xs">
                {hasSeen && (
                  <Button variant="light" leftSection={<IconRefresh size={16} />} onClick={handleDrawAgain}>
                    {t("windowsYearCompare.drawAgain")}
                  </Button>
                )}
                {mode !== "auto" && (
                  <Button variant="subtle" onClick={() => setMode("auto")}>
                    {t("windowsYearCompare.backToAuto")}
                  </Button>
                )}
              </Group>
            </Stack>
          ) : (
            <YearCompareStage
              pair={pair}
              reasonLabel={reasonLabel}
              remaining={remaining}
              split={split}
              stageRef={stageRef}
              draggingRef={draggingRef}
              updateSplitFromClientX={updateSplitFromClientX}
              onSplitChange={setSplit}
              onOpenLightbox={setLightboxHash}
              onNext={handleNext}
            />
          )}
        </Stack>
      </Modal>
    </>
  );
}

type YearCompareStageProps = {
  pair: YearComparePair;
  reasonLabel: string;
  remaining: number;
  split: number;
  stageRef: React.RefObject<HTMLDivElement | null>;
  draggingRef: React.MutableRefObject<boolean>;
  updateSplitFromClientX: (clientX: number) => void;
  onSplitChange: (value: number) => void;
  onOpenLightbox: (hash: string) => void;
  onNext: () => void;
};

function YearCompareStage({
  pair,
  reasonLabel,
  remaining,
  split,
  stageRef,
  draggingRef,
  updateSplitFromClientX,
  onSplitChange,
  onOpenLightbox,
  onNext,
}: YearCompareStageProps) {
  const { t } = useTranslation();
  return (
    <>
      <Group justify="space-between" align="center" wrap="wrap" gap="xs">
        <Group gap="xs">
          <Badge variant="light">{t(`windowsYearCompare.reason.${pair.reason}`, { label: reasonLabel })}</Badge>
          <Badge variant="outline">{t("windowsYearCompare.yearGap", { count: pair.year_gap })}</Badge>
        </Group>
        <Badge variant="light" color="gray">
          {t("windowsYearCompare.remaining", { count: remaining })}
        </Badge>
      </Group>

      <Box
        ref={stageRef}
        data-testid="year-compare-stage"
        onPointerDown={event => {
          draggingRef.current = true;
          updateSplitFromClientX(event.clientX);
        }}
        onPointerMove={event => {
          if (draggingRef.current) {
            updateSplitFromClientX(event.clientX);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
        }}
        style={{
          position: "relative",
          width: "100%",
          height: 360,
          borderRadius: 12,
          overflow: "hidden",
          background: "var(--mantine-color-dark-8)",
          userSelect: "none",
          touchAction: "none",
          cursor: "ew-resize",
        }}
      >
        <Image
          src={mediaUrl.bigThumbnail(pair.after.image_hash)}
          alt={String(pair.after.year)}
          w="100%"
          h="100%"
          fit="cover"
          style={{ position: "absolute", inset: 0 }}
        />

        <Box
          data-testid="year-compare-before-layer"
          style={{
            position: "absolute",
            inset: 0,
            clipPath: `inset(0 ${100 - split}% 0 0)`,
          }}
        >
          <Image
            src={mediaUrl.bigThumbnail(pair.before.image_hash)}
            alt={String(pair.before.year)}
            w="100%"
            h="100%"
            fit="cover"
          />
        </Box>

        <Box
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${split}%`,
            width: 2,
            background: "rgba(255, 255, 255, 0.92)",
            transform: "translateX(-1px)",
            pointerEvents: "none",
          }}
        >
          <Box
            style={{
              position: "absolute",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              width: 30,
              height: 30,
              borderRadius: "999px",
              background: "rgba(20, 20, 24, 0.85)",
              color: "#fff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1.5px solid rgba(255, 255, 255, 0.9)",
            }}
          >
            <IconArrowsLeftRight size={15} />
          </Box>
        </Box>

        <Badge pos="absolute" top={10} left={10} variant="filled" color="dark">
          {pair.before.year}
        </Badge>
        <Badge pos="absolute" top={10} right={10} variant="filled" color="dark">
          {pair.after.year}
        </Badge>
        {(pair.before.video || pair.after.video) && (
          <Badge
            pos="absolute"
            bottom={10}
            right={10}
            leftSection={<IconVideo size={12} />}
            variant="filled"
            color="dark"
          >
            {t("windowsYearCompare.videoBadge")}
          </Badge>
        )}
      </Box>

      <input
        type="range"
        min={5}
        max={95}
        value={Math.round(split)}
        onChange={event => onSplitChange(clampSplit(Number(event.currentTarget.value)))}
        aria-label={t("windowsYearCompare.sliderLabel")}
        style={{ width: "100%" }}
      />

      <Group justify="space-between" wrap="wrap" gap="xs">
        <Stack gap={2}>
          <Text size="xs" c="dimmed">
            {t("windowsYearCompare.beforeLabel", { date: pair.before.taken.slice(0, 10) })}
            {pair.before.place ? ` · ${pair.before.place}` : ""}
          </Text>
          <Text size="xs" c="dimmed">
            {t("windowsYearCompare.afterLabel", { date: pair.after.taken.slice(0, 10) })}
            {pair.after.place ? ` · ${pair.after.place}` : ""}
          </Text>
        </Stack>
        <Group gap="xs" wrap="wrap">
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPhoto size={14} />}
            onClick={() => onOpenLightbox(pair.before.image_hash)}
          >
            {t("windowsYearCompare.viewBefore", { year: pair.before.year })}
          </Button>
          <Button
            size="xs"
            variant="light"
            leftSection={<IconPhoto size={14} />}
            onClick={() => onOpenLightbox(pair.after.image_hash)}
          >
            {t("windowsYearCompare.viewAfter", { year: pair.after.year })}
          </Button>
          <Button size="xs" leftSection={<IconRefresh size={14} />} onClick={onNext}>
            {t("windowsYearCompare.next")}
          </Button>
        </Group>
      </Group>
    </>
  );
}
