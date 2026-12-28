const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

function applyAndroidLanCleartextManifest(androidManifest) {
  const application = androidManifest?.manifest?.application?.[0];
  if (!application) {
    throw new Error("withAndroidLanCleartext expected manifest.application[0]");
  }
  application.$ = application.$ || {};
  application.$["android:usesCleartextTraffic"] = "true";
  application.$["android:networkSecurityConfig"] = "@xml/network_security_config";
  return androidManifest;
}

function withAndroidLanCleartext(config) {
  config = withAndroidManifest(config, (cfg) => {
    cfg.modResults = applyAndroidLanCleartextManifest(cfg.modResults);
    return cfg;
  });
  config = withDangerousMod(config, [
    "android",
    async (cfg) => {
      const xmlDir = path.join(cfg.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG_XML, "utf8");
      return cfg;
    },
  ]);
  return config;
}

module.exports = withAndroidLanCleartext;
module.exports.applyAndroidLanCleartextManifest = applyAndroidLanCleartextManifest;
module.exports.NETWORK_SECURITY_CONFIG_XML = NETWORK_SECURITY_CONFIG_XML;
