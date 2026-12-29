import { Photoset } from "@librephotos/api-client";
import {
  Anchor,
  Box,
  Breadcrumbs,
  Button,
  Code,
  Group,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  useMantineTheme,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import { IconFolder as Folder, IconArrowLeft } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  useDateAlbumDayPages,
  useFetchDateAlbumsQuery,
  useFetchFolderSubfoldersQuery,
} from "../../../api_client/albums/hooks";
import { FolderActionsMenu } from "../../../components/album/FolderActionsMenu";
import { FolderCoverTile } from "../../../components/album/FolderCoverTile";
import { PendingFolderStrip } from "../../../components/album/PendingFolderStrip";
import { useShowEmptyFolders } from "../../../components/album/useShowEmptyFolders";
import { useAlbumView } from "../../../components/photolist/albumView";
import { PhotoListView } from "../../../components/photolist/PhotoListView";
import { validatePhotoSearch } from "../../../components/photolist/photoSearch";
import { useGroupedPhotos } from "../../../components/photolist/useGroupedPhotos";
import { PAGE_GUTTER_PX } from "../../../uiConstants";
import { buildFolderBreadcrumbs } from "../../../util/folderBreadcrumbs";

export const Route = createFileRoute("/_protected/album/folder/$id")({
  component: FolderDetail,
  // A new page per folder: navigating between folders keeps this route mounted,
  // which carried the selection (and a select-all of the old folder) along.
  remountDeps: ({ params }) => params.id,
  validateSearch: validatePhotoSearch,
});

// The last segment of a path from the server, which on Windows mixes \ and /
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

// The id is the encoded folder path. A malformed one (a folder name with a bare
// "%" reached through an old link) is taken as it is rather than throwing.
function decodeFolderId(id: string): string {
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

function FolderDetail() {
  const { id } = Route.useParams();
  const view = useAlbumView();
  const options = { order: view.order, mediaType: view.mediaType };
  const folderPath = decodeFolderId(id);
  const { t } = useTranslation();
  const [showEmptyFolders, setShowEmptyFolders] = useShowEmptyFolders();
  // Responsive breakpoints, in the theme's em values so they follow the browser font size
  const theme = useMantineTheme();
  const isMobile = useMediaQuery(`(max-width: ${theme.breakpoints.sm})`);
  const isSmallMobile = useMediaQuery(`(max-width: ${theme.breakpoints.xs})`);

  // Get direct photos from this folder only (excluding subfolders)
  const { data: photosGroupedByDate, isLoading } = useFetchDateAlbumsQuery({
    ...options,
    photosetType: Photoset.NONE,
    folder: folderPath,
    directOnly: true,
  });

  // Get subfolders for navigation (empty folders hidden by default unless toggled on)
  const { data: folderData } = useFetchFolderSubfoldersQuery(folderPath, { includeEmpty: showEmptyFolders });
  const subfolders = folderData?.results || [];
  const breadcrumbs = buildFolderBreadcrumbs(folderPath, folderData?.library_roots);

  const { groups, photosFlat } = useGroupedPhotos(photosGroupedByDate);

  // Pig reports the day groups on screen; their placeholders name the pages still to load.
  const getAlbums = useDateAlbumDayPages({
    ...options,
    photosetType: Photoset.NONE,
    folder: folderPath,
    directOnly: true,
  });

  function getExplorerBanner() {
    // The server knows where the library ends (null at the scan directory) and
    // how its paths are separated; cutting at the last "/" walked out of the
    // library, and on Windows skipped a level. The cut is only a stand-in until
    // it answers, so the button does not change its label on every page load.
    const parentPath = folderData
      ? folderData.parent_path
      : folderPath.substring(0, folderPath.lastIndexOf("/")) || null;
    const canGoBack = Boolean(parentPath) && parentPath !== folderPath;
    const buttonSize = isMobile ? "sm" : "xs";
    const iconSize = isMobile ? 16 : 14;
    const tileSize = isSmallMobile ? 140 : isMobile ? 160 : 180;

    return (
      <Box px={PAGE_GUTTER_PX} pt="sm" pb="xs">
        <Stack gap="sm">
          <Group gap="xs" wrap="wrap" align="center" data-testid="folder-explorer-nav">
            {canGoBack ? (
              <Button
                renderRoot={props => (
                  <Link to="/album/folder/$id" params={{ id: encodeURIComponent(parentPath ?? "") }} {...props} />
                )}
                variant="subtle"
                size={buttonSize}
                leftSection={<IconArrowLeft size={iconSize} />}
                data-testid="folder-back-parent-btn"
              >
                {isSmallMobile ? t("back") : t("back_to_parent")}
              </Button>
            ) : (
              <Button
                // exact: every folder page is "under" /album/folder, which marked this the current page
                renderRoot={props => <Link to="/album/folder" activeOptions={{ exact: true }} {...props} />}
                variant="subtle"
                size={buttonSize}
                leftSection={<IconArrowLeft size={iconSize} />}
                data-testid="folder-back-root-btn"
              >
                {isSmallMobile ? t("folders") : t("back_to_folders")}
              </Button>
            )}

            <Breadcrumbs separator="/" data-testid="folder-breadcrumbs">
              <Anchor
                size="sm"
                renderRoot={props => <Link to="/album/folder" activeOptions={{ exact: true }} {...props} />}
              >
                {t("folders")}
              </Anchor>
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return isLast ? (
                  <Text key={crumb.path} size="sm" fw={600}>
                    {crumb.label}
                  </Text>
                ) : (
                  <Anchor
                    key={crumb.path}
                    size="sm"
                    renderRoot={props => (
                      <Link to="/album/folder/$id" params={{ id: encodeURIComponent(crumb.path) }} {...props} />
                    )}
                  >
                    {crumb.label}
                  </Anchor>
                );
              })}
            </Breadcrumbs>
          </Group>

          <Group gap="xs" align="center">
            <Text size="xs" c="dimmed">
              {t("folderExplorer.currentPathLabel")}
            </Text>
            <Code title={folderPath} data-testid="folder-full-path">
              {folderPath}
            </Code>
          </Group>

          {subfolders.length > 0 && (
            <Stack gap="xs" data-testid="folder-subfolders-grid">
              <Text size="sm" fw={600}>
                {t("folderExplorer.subfoldersTitle", { count: subfolders.length })}
              </Text>
              <SimpleGrid cols={{ base: 2, xs: 3, sm: 4, md: 5, lg: 6 }} spacing="sm">
                {subfolders.map(subfolder => (
                  <Box key={subfolder.path}>
                    <FolderCoverTile folder={subfolder} size={tileSize} />
                  </Box>
                ))}
              </SimpleGrid>
            </Stack>
          )}

          <PendingFolderStrip folderPath={folderPath} />
        </Stack>
      </Box>
    );
  }

  const title = folderName(folderPath) || t("folder");
  const hasSubfoldersOnly = subfolders.length > 0 && photosFlat.length === 0;
  return (
    <PhotoListView
      title={title}
      banner={getExplorerBanner()}
      headerActions={
        <Switch
          size="xs"
          checked={showEmptyFolders}
          onChange={event => setShowEmptyFolders(event.currentTarget.checked)}
          label={t("folderExplorer.showEmptyFolders")}
          data-testid="toggle-show-empty-folders"
        />
      }
      // An empty folder has no photos to detect faces in.
      headerMenu={
        photosFlat.length > 0 ? (
          <FolderActionsMenu folderPath={folderPath} folderName={title} photoCount={photosFlat.length} />
        ) : undefined
      }
      loading={isLoading}
      pagedAlbumView={view}
      photoset={groups}
      updateGroups={getAlbums}
      idx2hash={photosFlat}
      photosetQuery={{ folder: folderPath, ...(view.mediaType === "all" ? {} : { media: view.mediaType }) }}
      emptyStateConfig={
        photosFlat.length === 0
          ? {
              icon: <Folder size={36} />,
              title: hasSubfoldersOnly
                ? t("folderExplorer.onlySubfoldersTitle")
                : t("folderExplorer.noDirectMediaTitle"),
              description: hasSubfoldersOnly
                ? t("folderExplorer.onlySubfoldersDesc")
                : t("folderExplorer.noDirectMediaDesc"),
            }
          : undefined
      }
      selectable
    />
  );
}
