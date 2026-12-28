import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  applyAndroidLanCleartextManifest,
  NETWORK_SECURITY_CONFIG_XML,
} from "../../../plugins/withAndroidLanCleartext.js";

jest.mock("expo-file-system", () => ({}));
jest.mock("expo-file-system/legacy", () => ({}));
jest.mock("expo-media-library/legacy", () => ({}));

import type { AndroidManifestLike } from "../../../plugins/withAndroidLanCleartext.js";

function sampleManifest(): AndroidManifestLike {
  return {
    manifest: {
      $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
      application: [{ $: { "android:name": ".MainApplication" } }],
    },
  };
}

describe("the Android LAN cleartext plugin", () => {
  it("enables cleartext traffic and attaches networkSecurityConfig on application", () => {
    const out = applyAndroidLanCleartextManifest(sampleManifest());
    const attrs = out.manifest.application[0].$;
    expect(attrs["android:usesCleartextTraffic"]).toBe("true");
    expect(attrs["android:networkSecurityConfig"]).toBe("@xml/network_security_config");
  });

  it("is idempotent when applied twice", () => {
    const once = applyAndroidLanCleartextManifest(sampleManifest());
    const twice = applyAndroidLanCleartextManifest(once);
    expect(twice.manifest.application[0].$).toEqual(once.manifest.application[0].$);
  });

  it("permits cleartext while keeping system trust anchors for HTTPS", () => {
    expect(NETWORK_SECURITY_CONFIG_XML).toContain('cleartextTrafficPermitted="true"');
    expect(NETWORK_SECURITY_CONFIG_XML).toContain('<certificates src="system" />');
  });

  it("registers Lumarcade branding and cleartext plugin in app.json", () => {
    const Schema = z.object({
      expo: z.object({
        name: z.string(),
        scheme: z.string(),
        android: z.object({
          package: z.string(),
          adaptiveIcon: z.object({ backgroundColor: z.string() }),
        }),
        plugins: z.array(z.unknown()),
      }),
    });
    const config = Schema.parse(JSON.parse(readFileSync(join(__dirname, "../../../app.json"), "utf8")));
    expect(config.expo.name).toBe("Lumarcade");
    expect(config.expo.scheme).toBe("lumarcade");
    expect(config.expo.android.package).toBe("asia.lumarcade.mobile");
    expect(config.expo.android.adaptiveIcon.backgroundColor).toBe("#0a0a0e");
    expect(config.expo.plugins).toContain("./plugins/withAndroidLanCleartext.js");
    const splash = config.expo.plugins.find(
      (entry): entry is [string, { backgroundColor: string }] =>
        Array.isArray(entry) && entry[0] === "expo-splash-screen"
    );
    expect(splash?.[1].backgroundColor).toBe("#0a0a0e");
  });
});
