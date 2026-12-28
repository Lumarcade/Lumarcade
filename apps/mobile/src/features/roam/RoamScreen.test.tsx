import { fireEvent, waitFor } from "@testing-library/react-native";
import { Media, type PigPhoto } from "@librephotos/api-client";
import { createTestDb, type TestDb } from "@librephotos/local-db/testing";
import { makeMockClient, jsonResponse, renderWithDb } from "@/test/test-utils";
import { useAuthStore } from "@/stores/auth";
import SELF_USER from "../../../../../packages/api-client/src/__tests__/fixtures/user.json";
import { RoamScreen } from "./RoamScreen";

const mockFavorite = jest.fn(async () => undefined);
jest.mock("@/mutations/useMutations", () => ({
  useMutations: () => ({
    favorite: mockFavorite,
  }),
}));

function makePhoto(id: string, date: string, location: string): PigPhoto {
  return {
    id,
    image_hash: id,
    aspectRatio: 1.33,
    type: Media.IMAGE,
    is_hdr: false,
    rating: 0,
    shared_to: [],
    isTemp: false,
    has_raw_variant: false,
    date,
    location,
  };
}

describe("RoamScreen", () => {
  let t: TestDb;

  beforeEach(() => {
    t = createTestDb();
    mockFavorite.mockClear();
    useAuthStore.setState({ userId: 1 });
    globalThis.__mockNetworkConnected = true;
  });

  afterEach(() => {
    t.close();
  });

  const client = () =>
    makeMockClient(async (url) => {
      if (url.includes("/user/1/")) return jsonResponse({ ...SELF_USER, favorite_min_rating: 4 });
      return jsonResponse({}, 404);
    });

  it("renders a random photo, advances to next/prev, and toggles favorite", async () => {
    const { getByTestId } = await renderWithDb(
      <RoamScreen
        customFetcher={async (exclude) =>
          exclude.length === 0
            ? [
                makePhoto("p1", "2024-03-10T09:00:00Z", "Suzhou"),
                makePhoto("p2", "2025-07-20T18:00:00Z", "Hangzhou"),
              ]
            : []
        }
      />,
      t.db,
      client()
    );

    await waitFor(() => expect(getByTestId("roam-image-p1")).toBeTruthy());
    expect(getByTestId("roam-meta")).toHaveTextContent(/2024-03-10/);
    expect(getByTestId("roam-meta")).toHaveTextContent(/Suzhou/);

    fireEvent.press(getByTestId("roam-next"));
    await waitFor(() => expect(getByTestId("roam-image-p2")).toBeTruthy());
    expect(getByTestId("roam-meta")).toHaveTextContent(/Hangzhou/);

    fireEvent.press(getByTestId("roam-prev"));
    await waitFor(() => expect(getByTestId("roam-image-p1")).toBeTruthy());

    fireEvent.press(getByTestId("roam-favorite"));
    await waitFor(() => expect(mockFavorite).toHaveBeenCalledWith(["p1"], true));
  });

  it("shows empty state when no photos are returned", async () => {
    const { getByTestId } = await renderWithDb(<RoamScreen customFetcher={async () => []} />, t.db, client());
    await waitFor(() => expect(getByTestId("roam-empty")).toBeTruthy());
  });
});
