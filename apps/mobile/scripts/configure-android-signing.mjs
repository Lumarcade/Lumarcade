import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";

const mobileRoot = path.resolve(import.meta.dirname, "..");
const androidRoot = path.join(mobileRoot, "android");
const appDir = path.join(androidRoot, "app");
const gradlePropsPath = path.join(androidRoot, "gradle.properties");
const buildGradlePath = path.join(appDir, "build.gradle");
const keystoreFilename = "lumarcade-release.keystore";
const keystorePath = path.join(appDir, keystoreFilename);

const appVersion = (process.env.APP_VERSION || "").trim();
if (appVersion && fs.existsSync(buildGradlePath)) {
  let gradle = fs.readFileSync(buildGradlePath, "utf8");
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${appVersion}"`);
  fs.writeFileSync(buildGradlePath, gradle, "utf8");
  console.log(`Updated Android versionName to ${appVersion}`);
}

const keystoreBase64 = (process.env.ANDROID_KEYSTORE_BASE64 || "").trim();
const storePassword = process.env.ANDROID_KEYSTORE_PASSWORD || "";
const keyAlias = (process.env.ANDROID_KEY_ALIAS || "").trim();
const keyPassword = process.env.ANDROID_KEY_PASSWORD || "";

if (!keystoreBase64 || !storePassword || !keyAlias || !keyPassword) {
  console.warn(
    "::warning::ANDROID_KEYSTORE_* secrets are not fully configured. Falling back to debug signing; future upgrades with a release keystore will require reinstalling."
  );
  process.exit(0);
}

fs.writeFileSync(keystorePath, Buffer.from(keystoreBase64, "base64"));

const propsBlock = [
  "",
  "LUMARCADE_UPLOAD_STORE_FILE=" + keystoreFilename,
  "LUMARCADE_UPLOAD_KEY_ALIAS=" + keyAlias,
  "LUMARCADE_UPLOAD_STORE_PASSWORD=" + storePassword,
  "LUMARCADE_UPLOAD_KEY_PASSWORD=" + keyPassword,
  "",
].join("\n");
fs.appendFileSync(gradlePropsPath, propsBlock, "utf8");

let buildGradle = fs.readFileSync(buildGradlePath, "utf8");
if (!buildGradle.includes("LUMARCADE_UPLOAD_STORE_FILE")) {
  const releaseConfig = `
        release {
            if (project.hasProperty('LUMARCADE_UPLOAD_STORE_FILE')) {
                storeFile file(LUMARCADE_UPLOAD_STORE_FILE)
                storePassword LUMARCADE_UPLOAD_STORE_PASSWORD
                keyAlias LUMARCADE_UPLOAD_KEY_ALIAS
                keyPassword LUMARCADE_UPLOAD_KEY_PASSWORD
            }
        }`;
  buildGradle = buildGradle.replace(/signingConfigs\s*\{/, (m) => `${m}${releaseConfig}`);
  buildGradle = buildGradle.replace(
    /buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?signingConfig\s+signingConfigs\.debug/,
    (block) => block.replace("signingConfig signingConfigs.debug", "signingConfig signingConfigs.release")
  );
  fs.writeFileSync(buildGradlePath, buildGradle, "utf8");
}

console.log("Configured fixed Android release keystore signing.");
