import { Badge, Code, Group, Switch } from "@mantine/core";
import { IconFolder as Folder } from "@tabler/icons-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAllFolderSubfolders } from "../../../api_client/albums/hooks";
import { FOLDER_SORT } from "../../../components/album/albumSortConfigs";
import { AlbumSortMenu } from "../../../components/album/AlbumSortMenu";
import { FolderCoverTile } from "../../../components/album/FolderCoverTile";
import { useAlbumSort } from "../../../components/album/useAlbumSort";
import { useShowEmptyFolders } from "../../../components/album/useShowEmptyFolders";
import { ErrorState } from "../../../components/common/ErrorState";
import { useListFailure } from "../../../components/common/useListFailure";
import { PageHeader } from "../../../components/PageHeader";
import { LibraryEmptyState } from "../../../components/preparation/LibraryEmptyState";
import { TileGrid } from "../../../components/virtual/TileGrid";
import { useAlbumListGridConfig } from "../../../hooks/useAlbumListGridConfig";
import { PAGE_GUTTER_PX } from "../../../uiConstants";
import { samePath } from "../../../util/folderPaths";

export const Route = createFileRoute("/_protected/album/folder/")({
  component: AlbumFolder,
});

function AlbumFolder() {
  const { t } = useTranslation();
  const [showEmptyFolders, setShowEmptyFolders] = useShowEmptyFolders();
  const { subfolders, currentPath, libraryRoots, isLoading, isFetching, query } = useAllFolderSubfolders(undefined, {
    includeEmpty: showEmptyFolders,
  });
  const listFailure = useListFailure(query);
  const sizing = useAlbumListGridConfig();
  const folderSort = useAlbumSort(FOLDER_SORT, subfolders);
  const roots = libraryRoots ?? [];
  const otherRoots = currentPath ? roots.filter(rootPath => !samePath(rootPath, currentPath)) : roots;
  const subtitle = showEmptyFolders
    ? t("folderExplorer.totalFoldersCount", { count: subfolders.length })
    : t("folders_count", { count: subfolders.length });

  return (
    <div>
      <PageHeader
        title={t("folders")}
        loading={isFetching}
        subtitle={subtitle}
        actions={
          <Group gap="sm" wrap="nowrap">
            <Switch
              size="xs"
              checked={showEmptyFolders}
              onChange={event => setShowEmptyFolders(event.currentTarget.checked)}
              label={t("folderExplorer.showEmptyFolders")}
              data-testid="toggle-show-empty-folders"
            />
            {subfolders.length > 0 ? <AlbumSortMenu {...folderSort.menu} /> : null}
          </Group>
        }
      />

      {(currentPath || otherRoots.length > 0) && (
        <Group gap="xs" mb="md" px={PAGE_GUTTER_PX} wrap="wrap" data-testid="folder-roots-bar">
          {currentPath && (
            <Group gap={6}>
              <Badge variant="light" color="gray" size="sm">
                {t("folderExplorer.currentPathLabel")}
              </Badge>
              <Code>{currentPath}</Code>
            </Group>
          )}
          {otherRoots.map(rootPath => (
            <Badge
              key={rootPath}
              variant="outline"
              size="sm"
              renderRoot={props => (
                <Link to="/album/folder/$id" params={{ id: encodeURIComponent(rootPath) }} {...props} />
              )}
              style={{ cursor: "pointer" }}
            >
              {rootPath}
            </Badge>
          ))}
        </Group>
      )}

      {/* Outside the grid: with no folders it renders no cells to put a message in */}
      {listFailure ? (
        <ErrorState failure={listFailure} />
      ) : !isLoading && subfolders.length === 0 ? (
        <LibraryEmptyState
          icon={<Folder size={40} />}
          title={t("emptystate.folders.title")}
          description={t("emptystate.folders.description")}
          actionLabel={t("emptystate.goToLibrary")}
          actionLink="/library"
        />
      ) : (
        <TileGrid
          scrollRestorationId="album-folder"
          items={folderSort.sorted}
          orderKey={folderSort.orderKey}
          getKey={subfolder => subfolder.path}
          sizing={sizing}
          renderItem={(subfolder, size) => <FolderCoverTile folder={subfolder} size={size} />}
        />
      )}
    </div>
  );
}
