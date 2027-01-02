import { fireEvent } from "@testing-library/react-native";
import { Image } from "expo-image";
import { MediaPagerViewer } from "./MediaPagerViewer";
import { VIEWER_VIDEO_RATE_STORAGE_KEY, VideoSlide } from "./VideoSlide";
import { renderWithProviders, makeMockClient, jsonResponse } from "@/test/test-utils";

const kv = jest.requireMock<{ __store: Map<string, string>; __reset: () => void }>("expo-sqlite/kv-store");

describe("MediaPagerViewer", () => {
  beforeEach(() => {
    kv.__reset();
    jest.clearAllMocks();
  });

  const client = () => makeMockClient(async () => jsonResponse({}, 404));

  it("never prefetches when disablePrefetch is true or cachePolicy is none", () => {
    const items = [
      { key: "a", uri: "http://192.168.1.10:8001/media/a", posterUri: "http://192.168.1.10:8001/thumb/a" },
      { key: "b", uri: "http://192.168.1.10:8001/media/b", posterUri: "http://192.168.1.10:8001/thumb/b" },
    ];
    const { getByTestId } = renderWithProviders(
      <MediaPagerViewer
        items={items}
        initialIndex={0}
        cachePolicy="none"
        disablePrefetch
        headers={{ "X-Vault-Token": "grant-1" }}
        getPrefetchUri={(item) => item.uri}
      />,
      client()
    );
    expect(Image.prefetch).not.toHaveBeenCalled();
    expect(getByTestId("viewer-image-a").props.cachePolicy).toBe("none");
    expect(getByTestId("viewer-image-a").props.source).toEqual({
      uri: "http://192.168.1.10:8001/media/a",
      headers: { "X-Vault-Token": "grant-1" },
    });
  });

  it("prefetches neighbours when cachePolicy is disk and prefetch is enabled", () => {
    const items = [
      { key: "a", uri: "http://192.168.1.10:8000/media/a" },
      { key: "b", uri: "http://192.168.1.10:8000/media/b" },
      { key: "c", uri: "http://192.168.1.10:8000/media/c" },
    ];
    renderWithProviders(
      <MediaPagerViewer
        items={items}
        initialIndex={0}
        cachePolicy="disk"
        headers={{ Authorization: "Bearer t1" }}
        getPrefetchUri={(item) => item.uri}
      />,
      client()
    );
    expect(Image.prefetch).toHaveBeenCalledWith(
      ["http://192.168.1.10:8000/media/b", "http://192.168.1.10:8000/media/c"],
      { cachePolicy: "disk", headers: { Authorization: "Bearer t1" } }
    );
  });

  it("VideoSlide cycles playback speed (0.5/1/1.5/2x), persists it, and toggles mute", () => {
    const { getByTestId } = renderWithProviders(
      <VideoSlide
        testID="test-video"
        uri="http://192.168.1.10:8000/media/video/v1"
        posterUri="http://192.168.1.10:8000/media/thumbnails_big/v1"
        headers={{ Authorization: "Bearer t1" }}
        width={360}
        height={640}
        active
      />,
      client()
    );

    const speed = getByTestId("video-slide-speed");
    expect(speed).toHaveTextContent("1x");
    fireEvent.press(speed);
    expect(speed).toHaveTextContent("1.5x");
    expect(kv.__store.get(VIEWER_VIDEO_RATE_STORAGE_KEY)).toBe("1.5");
    fireEvent.press(speed);
    expect(speed).toHaveTextContent("2x");
    fireEvent.press(speed);
    expect(speed).toHaveTextContent("0.5x");

    const mute = getByTestId("video-slide-mute");
    expect(mute.props.accessibilityLabel).toBe("Mute");
    fireEvent.press(mute);
    expect(mute.props.accessibilityLabel).toBe("Unmute");
  });

  it("only mounts ZoomableImage for active slide and immediate neighbors (|index - activeIndex| <= 1)", () => {
    const items = ["a", "b", "c", "d", "e"].map((key) => ({
      key,
      uri: `http://192.168.1.10:8001/media/${key}`,
    }));
    const { getByTestId, queryByTestId } = renderWithProviders(
      <MediaPagerViewer
        items={items}
        initialIndex={2}
        activeIndex={2}
        cachePolicy="none"
        disablePrefetch
        headers={{ "X-Vault-Token": "grant-1" }}
      />,
      client()
    );

    expect(queryByTestId("viewer-image-a")).toBeNull();
    expect(getByTestId("viewer-placeholder-a")).toBeTruthy();
    expect(getByTestId("viewer-image-b")).toBeTruthy();
    expect(getByTestId("viewer-image-c")).toBeTruthy();
    expect(getByTestId("viewer-image-d")).toBeTruthy();
    expect(queryByTestId("viewer-image-e")).toBeNull();
    expect(getByTestId("viewer-placeholder-e")).toBeTruthy();
  });
});
