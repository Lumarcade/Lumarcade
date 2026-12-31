import { render } from "@testing-library/react-native";
import { Text } from "react-native";
import {
  createMediaSourceConfig,
  MAIN_CAPABILITIES,
  MediaSourceProvider,
  useMediaSource,
  VAULT_CAPABILITIES,
} from "./MediaSourceContext";

function Consumer() {
  const ctx = useMediaSource();
  if (!ctx) return <Text testID="mode">none</Text>;
  return (
    <Text testID="summary">
      {`${ctx.mode}|${ctx.cachePolicy}|${ctx.allowLocalDb}|${ctx.capabilities.exif}|${ctx.capabilities.moveToVault}`}
    </Text>
  );
}

describe("MediaSourceContext", () => {
  it("builds main mode config with disk cache, local DB, and full capabilities", () => {
    const cfg = createMediaSourceConfig({
      mode: "main",
      serverUrl: "http://192.168.1.10:8000",
      accessToken: "jwt-123",
    });
    expect(cfg.mode).toBe("main");
    expect(cfg.cachePolicy).toBe("disk");
    expect(cfg.allowLocalDb).toBe(true);
    expect(cfg.headers).toEqual({ Authorization: "Bearer jwt-123" });
    expect(cfg.resolveThumbUri("abc")).toBe("http://192.168.1.10:8000/media/square_thumbnails/abc");
    expect(cfg.resolveMediaUri("abc", "image")).toBe("http://192.168.1.10:8000/media/thumbnails_big/abc");
    expect(cfg.resolveMediaUri("abc", "video")).toBe("http://192.168.1.10:8000/media/photos/abc.mp4");
    expect(cfg.capabilities).toEqual(MAIN_CAPABILITIES);
  });

  it("forces cachePolicy='none' and allowLocalDb=false in vault mode", () => {
    const cfg = createMediaSourceConfig({
      mode: "vault",
      serverUrl: "http://192.168.1.10:8000",
      vaultGrant: "grant-xyz",
      capabilities: { trash: false },
    });
    expect(cfg.mode).toBe("vault");
    expect(cfg.cachePolicy).toBe("none");
    expect(cfg.allowLocalDb).toBe(false);
    expect(cfg.headers).toEqual({
      "X-Vault-Token": "grant-xyz",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    });
    expect(cfg.resolveThumbUri("/api/vault/media/1/thumb")).toBe(
      "http://192.168.1.10:8001/api/vault/media/1/thumb"
    );
    expect(cfg.resolveMediaUri("/api/vault/media/1/file")).toBe(
      "http://192.168.1.10:8001/api/vault/media/1/file"
    );
    expect(cfg.capabilities).toEqual({ ...VAULT_CAPABILITIES, trash: false });
  });

  it("provides config via MediaSourceProvider", () => {
    const cfg = createMediaSourceConfig({
      mode: "vault",
      serverUrl: "http://192.168.1.10:8000",
      vaultGrant: "g1",
    });
    const { getByTestId } = render(
      <MediaSourceProvider value={cfg}>
        <Consumer />
      </MediaSourceProvider>
    );
    expect(getByTestId("summary")).toHaveTextContent("vault|none|false|false|false");
  });
});
