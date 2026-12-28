import type { ConfigPlugin } from "expo/config-plugins";

export interface AndroidManifestLike {
  manifest: {
    $: Record<string, string>;
    application: Array<{ $: Record<string, string> }>;
  };
}

export declare const NETWORK_SECURITY_CONFIG_XML: string;
export declare function applyAndroidLanCleartextManifest<T extends AndroidManifestLike>(androidManifest: T): T;

declare const withAndroidLanCleartext: ConfigPlugin;
export default withAndroidLanCleartext;
