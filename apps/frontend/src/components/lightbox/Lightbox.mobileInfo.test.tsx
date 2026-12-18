import { MantineProvider } from "@mantine/core";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createLightboxCommands, LightboxCommandsContext } from "./lightboxCommands";
import { LightboxControls } from "./LightboxControls";
import { makePhoto } from "./photoFixture.test-utils";
import { ThumbnailNavigation } from "./ThumbnailNavigation";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../photolist/FileActionItems", () => ({ FileActionItems: () => null }));
vi.mock("../desktopapp/ShowInFolder", () => ({ ShowInFolderItem: () => null }));
vi.mock("./DownloadItems", () => ({ DownloadItems: () => null }));
vi.mock("../../api_client/photos/hooks", () => ({
  useFetchPhotoSharesQuery: () => ({ data: [] }),
  useMarkPhotosDeletedMutation: () => ({ mutateAsync: vi.fn() }),
  useSetFavoritePhotosMutation: () => ({ mutate: vi.fn() }),
  useSetPhotosColorLabelMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useSetPhotosPickMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useSetPhotosRatingMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useSetPhotosHiddenMutation: () => ({ mutate: vi.fn() }),
  useSetPhotosArchivedMutation: () => ({ mutate: vi.fn() }),
  useSetOutOfLibraryMutation: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../api_client/photos/hooks/useFetchPhotoDetailsQuery", () => ({
  useFetchPhotoDetailsQuery: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("../../api_client/user/hooks/useCurrentUserSelfDetailsQuery", () => ({
  useCurrentUserSelfDetailsQuery: () => ({ data: { id: 1, favorite_min_rating: 4, rating_mode: "favorite" } }),
}));
vi.mock("../sharing/PhotoShareLinkModal", () => ({ PhotoShareLinkModal: () => null }));
vi.mock("../demo/useDemoSite", () => ({ useDemoSite: () => null }));
vi.mock("./useCompactViewer", () => ({ useCompactViewer: () => true }));

let container: HTMLDivElement | null = null;

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: query.includes("599px"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
});

afterEach(() => {
  container?.remove();
  container = null;
});

describe("Mobile Lightbox Info button touch isolation (#16)", () => {
  it("opens the info panel without revealing ThumbnailNavigation or switching videos", async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const setLightBoxSidebarShow = vi.fn();
    const onMoveNextRequest = vi.fn();
    const onMovePrevRequest = vi.fn();
    const commands = createLightboxCommands();

    await act(async () => {
      root.render(
        <MantineProvider>
          <LightboxCommandsContext.Provider value={commands}>
            <div style={{ position: "relative", width: 390, height: 844 }}>
              <LightboxControls
                photoDetail={makePhoto({ id: "v1", image_hash: "v1", video: true })}
                isPhotoDetailsLoading={false}
                lightboxSidebarShow={false}
                setLightBoxSidebarShow={setLightBoxSidebarShow}
                isPublic={false}
                enableZoom={false}
                type="video"
                isZoomed={false}
                toggleZoom={vi.fn()}
                onCloseRequest={vi.fn()}
                onRotate={vi.fn()}
                playing
                setPlaying={vi.fn()}
                isFullscreen={false}
                toggleFullscreen={vi.fn()}
                isSlideshowActive={false}
                toggleSlideshow={vi.fn()}
                slideshowInterval={5}
                setSlideshowInterval={vi.fn()}
                slideshowProgress={0}
                hasOcrText={false}
                showOcrText={false}
                toggleOcrText={vi.fn()}
                onOpenWallDisplay={vi.fn()}
                title={<span>Video</span>}
              />
              <ThumbnailNavigation
                mainSrc="v1"
                prevSrc="v0"
                prevSrcHash="v0"
                mainSrcHash="v1"
                nextSrc="v2"
                nextSrcHash="v2"
                stripItems={[
                  { id: "v0", image_hash: "v0", type: "video" },
                  { id: "v1", image_hash: "v1", type: "video" },
                  { id: "v2", image_hash: "v2", type: "video" },
                ]}
                onMovePrevRequest={onMovePrevRequest}
                onMoveNextRequest={onMoveNextRequest}
              />
            </div>
          </LightboxCommandsContext.Provider>
        </MantineProvider>
      );
    });

    const bottomBar = container.querySelector('[data-bottom-bar="true"]') as HTMLElement;
    expect(bottomBar).not.toBeNull();
    const infoBtn = bottomBar.querySelector('button[aria-label*="info" i], button[aria-label*="信息"]') as HTMLButtonElement;
    expect(infoBtn).not.toBeNull();

    await act(async () => {
      infoBtn.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      infoBtn.click();
    });

    const strip = container.querySelector('[data-testid="lightbox-thumb-strip"]');
    expect(strip?.getAttribute("data-revealed")).toBeNull();
    expect(setLightBoxSidebarShow).toHaveBeenCalledWith(true);
    expect(onMoveNextRequest).not.toHaveBeenCalled();
    expect(onMovePrevRequest).not.toHaveBeenCalled();
  });
});
