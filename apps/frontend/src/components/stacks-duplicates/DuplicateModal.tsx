import type { DuplicatePhoto } from "@librephotos/api-client";
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Collapse,
  Divider,
  Group,
  Modal,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { IconArrowBackUp, IconCheck, IconChevronDown, IconChevronUp, IconTag, IconX } from "@tabler/icons-react";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useDismissDuplicateMutation,
  useDuplicateQuery,
  useResolveDuplicateMutation,
  useRevertDuplicateMutation,
  useUpdateDuplicateMetaMutation,
} from "../../api_client/duplicates";
import { notification } from "../../service/notifications";
import { PageLoader } from "../common/PageLoader";
import { Lightbox } from "../lightbox";
import { DuplicatePhotoCard } from "./DuplicatePhotoCard";
import { formatMatchReasonBadges, pickDefaultDuplicatePhoto } from "./duplicateReasons";
import classes from "./DuplicatesPageContent.module.css";
import { getDuplicateTypeIcon } from "./duplicateTypeDisplay";
import { SmartPick } from "./SmartPick";

const PAGE_SIZE = 24;

function DuplicateMetaEditor({
  duplicateId,
  initialNote,
  initialTags,
}: {
  duplicateId: string;
  initialNote: string | null | undefined;
  initialTags: string[] | undefined;
}) {
  const { t } = useTranslation();
  const [metaOpened, { toggle: toggleMeta }] = useDisclosure(false);
  const [noteDraft, setNoteDraft] = useState(initialNote ?? "");
  const [tagsDraft, setTagsDraft] = useState<string[]>(initialTags ?? []);
  const [tagInput, setTagInput] = useState("");
  const { mutate: updateMeta, isPending: isSavingMeta } = useUpdateDuplicateMetaMutation();

  React.useEffect(() => {
    setNoteDraft(initialNote ?? "");
    setTagsDraft(initialTags ?? []);
    setTagInput("");
  }, [duplicateId, initialNote, initialTags]);

  const addDraftTag = () => {
    const cleaned = tagInput.trim();
    if (!cleaned) return;
    if (tagsDraft.includes(cleaned) || tagsDraft.length >= 20) {
      setTagInput("");
      return;
    }
    setTagsDraft(prev => [...prev, cleaned]);
    setTagInput("");
  };

  const handleSaveMeta = () => {
    updateMeta(
      { id: duplicateId, patch: { note: noteDraft.trim() || null, user_tags: tagsDraft } },
      { onSuccess: () => notification.success(t("duplicates.metaSaved")) }
    );
  };

  return (
    <Box>
      <Button
        size="xs"
        variant="subtle"
        leftSection={<IconTag size={14} />}
        rightSection={metaOpened ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
        onClick={toggleMeta}
      >
        {t("duplicates.metaToggle")}
      </Button>
      <Collapse expanded={metaOpened}>
        <Stack gap="xs" mt="xs" p="xs" bd="1px solid var(--mantine-color-default-border)" style={{ borderRadius: 8 }}>
          <Textarea
            size="xs"
            label={t("duplicates.noteLabel")}
            placeholder={t("duplicates.notePlaceholder")}
            value={noteDraft}
            onChange={e => setNoteDraft(e.currentTarget.value)}
            autosize
            minRows={2}
            maxRows={4}
            maxLength={2000}
          />
          <Group gap="xs" align="flex-end">
            <TextInput
              size="xs"
              flex={1}
              label={t("duplicates.tagsLabel")}
              placeholder={t("duplicates.tagPlaceholder")}
              value={tagInput}
              onChange={e => setTagInput(e.currentTarget.value)}
              onKeyDown={e => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addDraftTag();
                }
              }}
              maxLength={32}
            />
            <Button size="xs" variant="default" onClick={addDraftTag}>
              {t("duplicates.addTag")}
            </Button>
          </Group>
          {tagsDraft.length > 0 && (
            <Group gap="xs" wrap="wrap">
              {tagsDraft.map(tag => (
                <Badge
                  key={tag}
                  size="sm"
                  variant="outline"
                  color="gray"
                  rightSection={
                    <ActionIcon
                      size="xs"
                      variant="transparent"
                      color="gray"
                      aria-label={t("duplicates.removeTag", { tag })}
                      onClick={() => setTagsDraft(prev => prev.filter(item => item !== tag))}
                    >
                      <IconX size={10} />
                    </ActionIcon>
                  }
                >
                  #{tag}
                </Badge>
              ))}
            </Group>
          )}
          <Group justify="flex-end">
            <Button size="xs" variant="light" onClick={handleSaveMeta} loading={isSavingMeta}>
              {t("duplicates.saveMeta")}
            </Button>
          </Group>
        </Stack>
      </Collapse>
    </Box>
  );
}

export function DuplicateModal({
  duplicateId,
  opened,
  onClose,
}: {
  duplicateId: string;
  opened: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selectedPhoto, setSelectedPhoto] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [lightboxImageHash, setLightboxImageHash] = useState<string | null>(null);
  const [lightboxOpened, { open: openLightbox, close: closeLightbox }] = useDisclosure(false);

  React.useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setSelectedPhoto(null);
  }, [duplicateId, opened]);

  const { data: duplicate, isLoading } = useDuplicateQuery(duplicateId);
  const { mutate: resolveDuplicate, isPending: isResolving } = useResolveDuplicateMutation();
  const { mutate: dismissDuplicate, isPending: isDismissing } = useDismissDuplicateMutation();
  const { mutate: revertDuplicate, isPending: isReverting } = useRevertDuplicateMutation();

  const isResolved = duplicate?.review_status === "resolved";
  const isDismissed = duplicate?.review_status === "dismissed";
  const isReviewed = isResolved || isDismissed;

  // Create idx2hash array for the Lightbox component
  const idx2hash = React.useMemo(() => {
    if (!duplicate?.photos || duplicate.photos.length === 0) return [];
    return duplicate.photos.map(p => ({ id: p.id, image_hash: p.image_hash }));
  }, [duplicate?.photos]);

  const handleViewFull = (photo: DuplicatePhoto) => {
    setLightboxImageHash(photo.image_hash);
    openLightbox();
  };

  const handleResolve = () => {
    if (selectedPhoto) {
      resolveDuplicate(
        { id: duplicateId, keep_photo_id: selectedPhoto, trash_others: true },
        {
          onSuccess: () => {
            onClose();
            setSelectedPhoto(null);
          },
        }
      );
    }
  };

  const handleDismiss = () => {
    dismissDuplicate(duplicateId, {
      onSuccess: () => {
        onClose();
        setSelectedPhoto(null);
      },
    });
  };

  const handleRevert = () => {
    revertDuplicate(duplicateId, {
      onSuccess: () => {
        onClose();
        setSelectedPhoto(null);
      },
    });
  };

  // Auto-select unified best photo when duplicate loads
  React.useEffect(() => {
    if (duplicate?.photos && duplicate.photos.length > 0 && !selectedPhoto) {
      const best = pickDefaultDuplicatePhoto(duplicate);
      if (best !== undefined) {
        setSelectedPhoto(best.id);
      }
    }
  }, [duplicate, selectedPhoto]);

  const getDuplicateDescription = () => {
    if (!duplicate) return "";
    switch (duplicate.duplicate_type) {
      case "exact_copy":
        return t("duplicates.desc.exact_copy");
      case "visual_duplicate":
        return t("duplicates.desc.visual_duplicate");
      case "quick_match":
        return t("duplicates.desc.quick_match");
      default:
        return "";
    }
  };

  const reasonBadges = formatMatchReasonBadges(duplicate?.match_reasons, t);

  return (
    <>
      {lightboxOpened && lightboxImageHash && (
        <Lightbox
          isPublic={false}
          idx2hash={idx2hash}
          selectedImage={lightboxImageHash}
          onCloseRequest={closeLightbox}
          onChangedIndex={() => {}}
        />
      )}
      <Modal
        opened={opened}
        onClose={onClose}
        title={
          // A span, not a Group (a div): Mantine's title is an <h2>, which takes phrasing
          // content only. The 18px icon matches the theme's title text.
          <Box component="span" className={classes.title}>
            {duplicate && getDuplicateTypeIcon(duplicate.duplicate_type, 18)}
            {/* Plain text, styled by the app's Modal theme */}
            {duplicate ? t(`duplicates.types.${duplicate.duplicate_type}`) : t("duplicates.review")}
            {duplicate && ` (${duplicate.photos.length})`}
          </Box>
        }
        size="90%"
        centered
        styles={{
          content: { maxHeight: "90vh", display: "flex", flexDirection: "column" },
          body: { flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
        }}
      >
        {isLoading ? (
          <PageLoader label={t("duplicates.loading")} />
        ) : duplicate ? (
          <Stack flex={1} mih="0">
            {opened && !isReviewed && duplicate.photos.length > 1 && (
              <SmartPick
                kind="duplicate"
                group={duplicateId}
                photos={duplicate.photos}
                onClose={onClose}
                onPreview={id => {
                  const photo = duplicate.photos.find(item => item.id === id);
                  if (photo) handleViewFull(photo);
                }}
              />
            )}
            <Text size="sm" c="dimmed">
              {getDuplicateDescription()}
              {/* !! so a score of 0 does not render a stray "0" */}
              {!!duplicate.similarity_score && (
                <Text span size="sm" c="brand" ml="xs">
                  {t("duplicates.similarpercent", {
                    percent: Math.round(duplicate.similarity_score * 100),
                  })}
                </Text>
              )}
            </Text>

            {(reasonBadges.length > 0 || (duplicate.user_tags?.length ?? 0) > 0) && (
              <Group gap="xs" wrap="wrap">
                {reasonBadges.map(label => (
                  <Badge key={label} size="sm" variant="light" color="brand">
                    {label}
                  </Badge>
                ))}
                {(duplicate.user_tags ?? []).map(tag => (
                  <Badge key={tag} size="sm" variant="outline" color="gray">
                    #{tag}
                  </Badge>
                ))}
              </Group>
            )}

            <DuplicateMetaEditor
              duplicateId={duplicateId}
              initialNote={duplicate.note}
              initialTags={duplicate.user_tags}
            />

            {!isReviewed && (
              <Text size="sm" c="dimmed">
                {t("duplicates.selectbest")}
              </Text>
            )}

            {isResolved && (
              <Text size="sm" c="dimmed">
                {t("duplicates.resolvedInfo")}{" "}
                <Text span size="sm" c="brand">
                  {t("duplicates.revertInfo")}
                </Text>
              </Text>
            )}

            {/* Dismissing unlinks the photos and the backend only reverts resolved groups, so no revert here */}
            {isDismissed && (
              <Text size="sm" c="dimmed">
                {t("duplicates.dismissedInfo")}
              </Text>
            )}

            <ScrollArea.Autosize mah="55vh" type="auto" offsetScrollbars>
              <SimpleGrid cols={{ base: 1, sm: 2, md: duplicate.photos.length > 2 ? 3 : 2 }} spacing="md" p="xs">
                {duplicate.photos.slice(0, visibleCount).map(photo => (
                  <DuplicatePhotoCard
                    key={photo.id}
                    photo={photo}
                    isSelected={selectedPhoto === photo.id}
                    onSelect={() => setSelectedPhoto(photo.id)}
                    onViewFull={() => handleViewFull(photo)}
                    showSelectButton={!isReviewed}
                  />
                ))}
              </SimpleGrid>
              {duplicate.photos.length > visibleCount && (
                <Group justify="center" mt="md" mb="xs">
                  <Button variant="light" size="xs" onClick={() => setVisibleCount(count => count + PAGE_SIZE)}>
                    {t("duplicates.showMore", {
                      shown: Math.min(visibleCount, duplicate.photos.length),
                      total: duplicate.photos.length,
                    })}
                  </Button>
                </Group>
              )}
            </ScrollArea.Autosize>

            <Divider my="md" />

            {isReviewed ? (
              <Group justify="flex-end">
                <Button variant="default" onClick={onClose}>
                  {t("close")}
                </Button>
                {isResolved && (
                  <Button leftSection={<IconArrowBackUp size={16} />} onClick={handleRevert} loading={isReverting}>
                    {t("duplicates.revert")}
                  </Button>
                )}
              </Group>
            ) : (
              <Group justify="space-between">
                <Button
                  variant="subtle"
                  color="gray"
                  leftSection={<IconX size={16} />}
                  onClick={handleDismiss}
                  loading={isDismissing}
                >
                  {t("duplicates.notduplicates")}
                </Button>

                <Group>
                  <Button variant="default" onClick={onClose}>
                    {t("cancel")}
                  </Button>
                  <Button
                    leftSection={<IconCheck size={16} />}
                    onClick={handleResolve}
                    loading={isResolving}
                    disabled={!selectedPhoto}
                  >
                    {t("duplicates.keepandtrash")}
                  </Button>
                </Group>
              </Group>
            )}
          </Stack>
        ) : (
          <Text c="red">{t("duplicates.error")}</Text>
        )}
      </Modal>
    </>
  );
}
