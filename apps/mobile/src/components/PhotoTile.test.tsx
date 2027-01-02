import { PhotoTile, showsFavorite, tileBadge, type GridItem } from "./PhotoTile";
import { fireEvent, render as rnRender } from "@testing-library/react-native";
import { renderWithDb } from "@/test/test-utils";
import { createTestDb, type TestDb } from "@librephotos/local-db/testing";

function item(over: Partial<GridItem>): GridItem {
  return {
    key: "k1",
    photoId: null,
    imageHash: "h1",
    type: "image",
    aspectRatio: 1.5,
    dominantColor: null,
    thumbhash: null,
    localUri: "ph://k1",
    ...over,
  };
}

describe("tileBadge", () => {
  it("shows the hourglass while the server processes an uploaded photo (#2740)", () => {
    expect(tileBadge({ photoId: null, processing: true })).toBe("processing");
  });

  it("shows the upload arrow for a photo only on this phone", () => {
    expect(tileBadge({ photoId: null, processing: false })).toBe("local");
    expect(tileBadge({ photoId: null })).toBe("local");
  });

  it("shows nothing on a server photo", () => {
    expect(tileBadge({ photoId: "p1", processing: true })).toBeNull();
  });
});

describe("showsFavorite", () => {
  it("trusts the mirror's flag when the tile has one", () => {
    expect(showsFavorite({ isFavorite: true }, null)).toBe(true);
    expect(showsFavorite({ isFavorite: false, rating: 5 }, 4)).toBe(false);
  });

  it("compares an online photo's rating with the user's threshold", () => {
    expect(showsFavorite({ rating: 4 }, 4)).toBe(true);
    expect(showsFavorite({ rating: 3 }, 4)).toBe(false);
    expect(showsFavorite({ rating: 0 }, 0)).toBe(false);
    expect(showsFavorite({ rating: 5 }, null)).toBe(false);
  });
});

describe("PhotoTile badges", () => {
  let t: TestDb;
  beforeEach(() => (t = createTestDb()));
  afterEach(() => t.close());

  async function render(over: Partial<GridItem>) {
    return await renderWithDb(<PhotoTile item={item(over)} width={150} height={100} serverAddress="https://lp.test" headers={{}} />, t.db);
  }

  it("swaps the arrow for a labelled hourglass while the server processes", async () => {
    const { getByTestId, queryByTestId } = await render({ processing: true });
    expect(getByTestId("processing-badge-k1").props.accessibilityLabel).toBe(
      "Uploaded, the server is still processing it"
    );
    expect(queryByTestId("local-badge-k1")).toBeNull();
  });

  it("stars a favorite and leaves other photos bare", async () => {
    const fav = await render({ photoId: "p1", isFavorite: true });
    expect(fav.getByTestId("favorite-badge-k1").props.accessibilityLabel).toBe("Favorite");
    fav.unmount();
    const plain = await render({ photoId: "p1" });
    expect(plain.queryByTestId("favorite-badge-k1")).toBeNull();
  });

  it("marks a photo with a RAW file, but not a video", async () => {
    const raw = await render({ photoId: "p1", isRaw: true });
    expect(raw.getByTestId("raw-badge-k1")).toBeTruthy();
    raw.unmount();
    const video = await render({ photoId: "p1", isRaw: true, type: "video" });
    expect(video.queryByTestId("raw-badge-k1")).toBeNull();
  });

  it("shows one play badge, with the length only when it is known", async () => {
    const timed = await render({ photoId: "p1", type: "video", durationMs: 28000 });
    expect(timed.getByTestId("video-badge-k1")).toHaveTextContent("0:28");
    timed.unmount();
    const untimed = await render({ photoId: "p1", type: "video", durationMs: null });
    expect(untimed.getByTestId("video-badge-k1")).not.toHaveTextContent(/\d/);
  });

  it("fills the tile with the photo's blur until the picture has loaded", async () => {
    const blurred = await render({ photoId: "p1", thumbhash: "4QYKhJqGh4eAh4iHiHeAdQj4iA==" });
    expect(blurred.getByTestId("thumb-k1").props).toMatchObject({
      placeholder: { thumbhash: "4QYKhJqGh4eAh4iHiHeAdQj4iA==" },
      placeholderContentFit: "cover",
    });
    blurred.unmount();
    const plain = await render({ photoId: "p1", dominantColor: "#915330" });
    expect(plain.getByTestId("thumb-k1").props.placeholder).toBeUndefined();
    expect(plain.getByTestId("thumb-k1")).toHaveStyle({ backgroundColor: "#915330" });
  });

  it("draws a no-preview tile when the thumbnail fails to load", async () => {
    const { getByTestId, queryByTestId } = await render({ photoId: null, localUri: "file:///gone.jpg" });
    expect(queryByTestId("no-preview-k1")).toBeNull();
    fireEvent(getByTestId("thumb-k1"), "error");
    expect(getByTestId("no-preview-k1").props.accessibilityLabel).toBe("No preview");
    expect(queryByTestId("thumb-k1")).toBeNull();
  });

  it("keeps the blur when the thumbnail cannot be loaded, as offline", async () => {
    const { getByTestId, queryByTestId } = await render({ photoId: "p1", thumbhash: "4QYKhJqGh4eAh4iHiHeAdQj4iA==" });
    fireEvent(getByTestId("thumb-k1"), "error");
    expect(getByTestId("thumb-k1").props.placeholder).toEqual({ thumbhash: "4QYKhJqGh4eAh4iHiHeAdQj4iA==" });
    expect(queryByTestId("no-preview-k1")).toBeNull();
  });

  it("draws a no-preview tile when there is nothing to load", async () => {
    const { getByTestId } = await render({ photoId: "p1", imageHash: null, localUri: null });
    expect(getByTestId("no-preview-k1")).toBeTruthy();
  });

  it("keeps the arrow on a photo that is only on this phone", async () => {
    const { getByTestId, queryByTestId } = await render({});
    expect(getByTestId("local-badge-k1")).toBeTruthy();
    expect(queryByTestId("processing-badge-k1")).toBeNull();
  });

  it("supports directThumbUri and disableLocalDb without DbProvider and forces cachePolicy='none'", () => {
    const { getByTestId } = rnRender(
      <PhotoTile
        item={item({ photoId: "p1", localUri: null })}
        directThumbUri="http://192.168.1.10:8001/api/vault/media/1/thumb"
        width={150}
        height={100}
        serverAddress="http://192.168.1.10:8000"
        headers={{ "X-Vault-Token": "g1" }}
        disableLocalDb
        cachePolicy="disk"
      />
    );
    expect(getByTestId("thumb-k1").props.source).toEqual({
      uri: "http://192.168.1.10:8001/api/vault/media/1/thumb",
      headers: { "X-Vault-Token": "g1" },
    });
    expect(getByTestId("thumb-k1").props.cachePolicy).toBe("none");
  });

  it("omits headers and stabilizes source reference for signed directThumbUri (sig=)", () => {
    const baseItem = item({
      photoId: "p1",
      localUri: null,
      imageHash: null,
      directThumbUri: "http://192.168.1.10:8001/api/vault/items/1/thumb/?sig=th1",
    });
    const { getByTestId, rerender } = rnRender(
      <PhotoTile
        item={baseItem}
        width={150}
        height={100}
        serverAddress="http://192.168.1.10:8001"
        headers={{ "X-Vault-Token": "g1" }}
        disableLocalDb
        cachePolicy="none"
      />
    );
    const firstSource: unknown = getByTestId("thumb-k1").props.source;
    expect(firstSource).toEqual({
      uri: "http://192.168.1.10:8001/api/vault/items/1/thumb/?sig=th1",
    });
    expect(typeof firstSource === "object" && firstSource !== null && "headers" in firstSource).toBe(false);

    // Passing a brand-new headers object keeps the exact same source reference.
    rerender(
      <PhotoTile
        item={baseItem}
        width={150}
        height={100}
        serverAddress="http://192.168.1.10:8001"
        headers={{ "X-Vault-Token": "g1", "X-Other": "2" }}
        disableLocalDb
        cachePolicy="none"
      />
    );
    expect(getByTestId("thumb-k1").props.source).toBe(firstSource);
  });
});
