import { fireEvent } from "@testing-library/react-native";
import { Image } from "expo-image";
import type { VaultItem } from "@librephotos/api-client";
import { createMediaSourceConfig } from "@/features/mediaSource/MediaSourceContext";
import { VaultMediaViewer } from "@/features/vault/VaultMediaViewer";
import { jsonResponse, makeMockClient, renderWithProviders } from "@/test/test-utils";

const MAIN_ORIGIN = "http://192.168.1.50:8000";
const DOOR_ORIGIN = "http://192.168.1.50:8001";
const GRANT = "vault-viewer-grant";

const PHOTO_ITEM: VaultItem = {
  id: 101,
  album_id: null,
  name: "private_photo.jpg",
  media_type: "photo",
  size: 2048,
  created_at: "2026-12-02T09:00:00Z",
  trashed_at: null,
  has_library_photo: false,
  has_thumb: true,
  thumb_url: "/api/vault/items/101/thumb/?sig=th101",
  file_url: "/api/vault/items/101/file/?sig=f101",
};

const VIDEO_ITEM: VaultItem = {
  id: 102,
  album_id: null,
  name: "private_clip.mp4",
  media_type: "video",
  size: 8192,
  created_at: "2026-12-02T10:00:00Z",
  trashed_at: null,
  has_library_photo: false,
  has_thumb: true,
  thumb_url: "/api/vault/items/102/thumb/?sig=th102",
  file_url: "/api/vault/items/102/file/?sig=f102",
};

describe("VaultMediaViewer", () => {
  const client = () => makeMockClient(async () => jsonResponse({}, 404));
  const mediaSource = createMediaSourceConfig({
    mode: "vault",
    serverUrl: MAIN_ORIGIN,
    vaultGrant: GRANT,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders photo slide with cachePolicy=none, no prefetch, X-Vault-Token, and normal vault actions without DbProvider", () => {
    const onClose = jest.fn();
    const onLock = jest.fn();
    const onActivity = jest.fn();
    const onTrash = jest.fn();
    const onRestore = jest.fn();
    const onMoveOut = jest.fn();
    const onPurge = jest.fn();

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultMediaViewer
        items={[PHOTO_ITEM, VIDEO_ITEM]}
        initialIndex={0}
        inTrash={false}
        mediaSource={mediaSource}
        onClose={onClose}
        onLock={onLock}
        onActivity={onActivity}
        onTrash={onTrash}
        onRestore={onRestore}
        onMoveOut={onMoveOut}
        onPurge={onPurge}
      />,
      client()
    );

    expect(Image.prefetch).not.toHaveBeenCalled();

    const img = getByTestId("viewer-image-101");
    expect(img.props.cachePolicy).toBe("none");
    expect(img.props.source).toEqual({
      uri: `${DOOR_ORIGIN}/api/vault/items/101/file/?sig=f101`,
      headers: {
        "X-Vault-Token": GRANT,
        "Cache-Control": "no-store",
        Pragma: "no-cache",
      },
    });

    // Normal mode actions
    expect(queryByTestId("vault-viewer-restore")).toBeNull();
    expect(queryByTestId("vault-viewer-purge")).toBeNull();
    fireEvent.press(getByTestId("vault-viewer-move-out"));
    expect(onMoveOut).toHaveBeenCalledWith(PHOTO_ITEM);
    fireEvent.press(getByTestId("vault-viewer-trash"));
    expect(onTrash).toHaveBeenCalledWith(PHOTO_ITEM);

    fireEvent.press(getByTestId("vault-viewer-lock"));
    expect(onLock).toHaveBeenCalledTimes(1);
    fireEvent.press(getByTestId("vault-viewer-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders video slide with playback speed/mute controls and trash actions when inTrash is true", () => {
    const onRestore = jest.fn();
    const onPurge = jest.fn();

    const { getByTestId, queryByTestId } = renderWithProviders(
      <VaultMediaViewer
        items={[VIDEO_ITEM]}
        initialIndex={0}
        inTrash={true}
        mediaSource={mediaSource}
        onClose={jest.fn()}
        onLock={jest.fn()}
        onActivity={jest.fn()}
        onTrash={jest.fn()}
        onRestore={onRestore}
        onMoveOut={jest.fn()}
        onPurge={onPurge}
      />,
      client()
    );

    expect(Image.prefetch).not.toHaveBeenCalled();
    expect(getByTestId("viewer-video-102")).toBeTruthy();
    expect(getByTestId("video-slide-speed")).toBeTruthy();
    expect(getByTestId("video-slide-mute")).toBeTruthy();

    expect(queryByTestId("vault-viewer-move-out")).toBeNull();
    expect(queryByTestId("vault-viewer-trash")).toBeNull();

    fireEvent.press(getByTestId("vault-viewer-restore"));
    expect(onRestore).toHaveBeenCalledWith(VIDEO_ITEM);
    fireEvent.press(getByTestId("vault-viewer-purge"));
    expect(onPurge).toHaveBeenCalledWith(VIDEO_ITEM);
  });
});
