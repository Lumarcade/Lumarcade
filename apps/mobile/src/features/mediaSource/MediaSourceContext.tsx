import { createContext, useContext, type ReactNode } from "react";
import { bigThumbnailUrl, mediaHeaders, squareThumbnailUrl, videoUrl } from "@librephotos/api-client";
import { vaultMediaHeaders, vaultMediaUrl } from "@/features/vault/privateDoor";

export type MediaSourceMode = "main" | "vault";
export type MediaCachePolicy = "disk" | "none";

export type MediaSourceCapabilities = {
  exif: boolean;
  faces: boolean;
  favorite: boolean;
  moveToVault: boolean;
  albums: boolean;
  share: boolean;
  trash: boolean;
};

export type MediaSourceContextValue = {
  mode: MediaSourceMode;
  cachePolicy: MediaCachePolicy;
  allowLocalDb: boolean;
  headers: Record<string, string>;
  resolveThumbUri: (keyOrPath: string) => string | null;
  resolveMediaUri: (keyOrPath: string, kind?: "image" | "video") => string | null;
  capabilities: MediaSourceCapabilities;
};

export const MAIN_CAPABILITIES: MediaSourceCapabilities = {
  exif: true,
  faces: true,
  favorite: true,
  moveToVault: true,
  albums: true,
  share: true,
  trash: true,
};

export const VAULT_CAPABILITIES: MediaSourceCapabilities = {
  exif: false,
  faces: false,
  favorite: false,
  moveToVault: false,
  albums: true,
  share: false,
  trash: true,
};

export function createMediaSourceConfig(options: {
  mode: MediaSourceMode;
  serverUrl: string;
  accessToken?: string | null;
  vaultGrant?: string | null;
  capabilities?: Partial<MediaSourceCapabilities>;
}): MediaSourceContextValue {
  if (options.mode === "vault") {
    return {
      mode: "vault",
      cachePolicy: "none",
      allowLocalDb: false,
      headers: options.vaultGrant ? vaultMediaHeaders(options.vaultGrant) : {},
      resolveThumbUri: (path: string) => vaultMediaUrl(options.serverUrl, path),
      resolveMediaUri: (path: string) => vaultMediaUrl(options.serverUrl, path),
      capabilities: { ...VAULT_CAPABILITIES, ...options.capabilities },
    };
  }

  return {
    mode: "main",
    cachePolicy: "disk",
    allowLocalDb: true,
    headers: mediaHeaders(options.accessToken ?? null),
    resolveThumbUri: (hash: string) => (hash ? squareThumbnailUrl(options.serverUrl, hash) : null),
    resolveMediaUri: (hash: string, kind: "image" | "video" = "image") => {
      if (!hash) return null;
      return kind === "video" ? videoUrl(options.serverUrl, hash) : bigThumbnailUrl(options.serverUrl, hash);
    },
    capabilities: { ...MAIN_CAPABILITIES, ...options.capabilities },
  };
}

const MediaSourceContext = createContext<MediaSourceContextValue | null>(null);

export function MediaSourceProvider({
  value,
  children,
}: {
  value: MediaSourceContextValue;
  children: ReactNode;
}) {
  return <MediaSourceContext.Provider value={value}>{children}</MediaSourceContext.Provider>;
}

export function useMediaSource(): MediaSourceContextValue | null {
  return useContext(MediaSourceContext);
}

export function useMediaSourceRequired(): MediaSourceContextValue {
  const ctx = useContext(MediaSourceContext);
  if (!ctx) {
    throw new Error("useMediaSourceRequired must be used within a MediaSourceProvider");
  }
  return ctx;
}
