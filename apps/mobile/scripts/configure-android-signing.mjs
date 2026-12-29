import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function isWordChar(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_";
}

function skipStringOrComment(source, index) {
  const ch = source[index];
  const next = source[index + 1];

  if (ch === "/" && next === "/") {
    const nl = source.indexOf("\n", index + 2);
    return nl === -1 ? source.length : nl + 1;
  }

  if (ch === "/" && next === "*") {
    const end = source.indexOf("*/", index + 2);
    return end === -1 ? source.length : end + 2;
  }

  if (ch === "'" || ch === '"') {
    let i = index + 1;
    while (i < source.length) {
      if (source[i] === "\\") {
        i += 2;
        continue;
      }
      if (source[i] === ch) {
        return i + 1;
      }
      i += 1;
    }
    return source.length;
  }

  return index;
}

function stripGradleComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      const nl = source.indexOf("\n", i + 2);
      if (nl === -1) break;
      out += "\n";
      i = nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const end = skipStringOrComment(source, i);
      out += source.slice(i, end);
      i = end;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

export function findNamedBlock(source, blockName, { topLevelOnly = false } = {}) {
  let depth = 0;
  let i = 0;

  while (i < source.length) {
    const skipped = skipStringOrComment(source, i);
    if (skipped !== i) {
      i = skipped;
      continue;
    }

    const ch = source[i];
    if (ch === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === "}") {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }

    if (
      (!topLevelOnly || depth === 0) &&
      source.startsWith(blockName, i) &&
      (i === 0 || !isWordChar(source[i - 1])) &&
      !isWordChar(source[i + blockName.length] || "")
    ) {
      let j = i + blockName.length;
      while (j < source.length && /\s/.test(source[j])) {
        j += 1;
      }
      if (source[j] === "{") {
        const start = i;
        const openBrace = j;
        const targetDepth = depth;
        depth += 1;
        j += 1;

        while (j < source.length) {
          const innerSkipped = skipStringOrComment(source, j);
          if (innerSkipped !== j) {
            j = innerSkipped;
            continue;
          }
          if (source[j] === "{") {
            depth += 1;
          } else if (source[j] === "}") {
            depth -= 1;
            if (depth === targetDepth) {
              return { start, openBrace, closeBrace: j, end: j + 1 };
            }
          }
          j += 1;
        }
        return null;
      }
    }

    i += 1;
  }

  return null;
}

export function patchBuildGradleForReleaseSigning(buildGradle) {
  let updatedGradle = buildGradle;

  if (!updatedGradle.includes("LUMARCADE_UPLOAD_STORE_FILE")) {
    const signingConfigsBlock = findNamedBlock(updatedGradle, "signingConfigs");
    if (!signingConfigsBlock) {
      throw new Error("Could not find signingConfigs block in android/app/build.gradle");
    }

    const releaseConfig = `
        release {
            if (project.hasProperty('LUMARCADE_UPLOAD_STORE_FILE')) {
                storeFile file(LUMARCADE_UPLOAD_STORE_FILE)
                storePassword LUMARCADE_UPLOAD_STORE_PASSWORD
                keyAlias LUMARCADE_UPLOAD_KEY_ALIAS
                keyPassword LUMARCADE_UPLOAD_KEY_PASSWORD
            }
        }`;

    updatedGradle =
      updatedGradle.slice(0, signingConfigsBlock.openBrace + 1) +
      releaseConfig +
      updatedGradle.slice(signingConfigsBlock.openBrace + 1);
  }

  const buildTypesBlock = findNamedBlock(updatedGradle, "buildTypes");
  if (!buildTypesBlock) {
    throw new Error("Could not find buildTypes block in android/app/build.gradle");
  }

  const buildTypesBody = updatedGradle.slice(buildTypesBlock.openBrace + 1, buildTypesBlock.closeBrace);
  const releaseBlock = findNamedBlock(buildTypesBody, "release", { topLevelOnly: true });
  if (!releaseBlock) {
    throw new Error("Could not find buildTypes.release block in android/app/build.gradle");
  }

  const relBodyStart = buildTypesBlock.openBrace + 1 + releaseBlock.openBrace + 1;
  const relBodyEnd = buildTypesBlock.openBrace + 1 + releaseBlock.closeBrace;
  const releaseBody = updatedGradle.slice(relBodyStart, relBodyEnd);
  const cleanReleaseBody = stripGradleComments(releaseBody);

  const alreadyUsesReleaseSigning =
    /\bsigningConfig\s+signingConfigs\.release\b/.test(cleanReleaseBody) &&
    !/\bsigningConfig\s+signingConfigs\.debug\b/.test(cleanReleaseBody);

  if (!alreadyUsesReleaseSigning) {
    const updatedReleaseBody = releaseBody.replace(
      /^([ \t]*)signingConfig[ \t]+signingConfigs\.debug\b/m,
      "$1signingConfig signingConfigs.release"
    );

    if (updatedReleaseBody === releaseBody) {
      throw new Error("Could not find 'signingConfig signingConfigs.debug' inside buildTypes.release block");
    }

    updatedGradle =
      updatedGradle.slice(0, relBodyStart) +
      updatedReleaseBody +
      updatedGradle.slice(relBodyEnd);
  }

  const verifyBuildTypes = findNamedBlock(updatedGradle, "buildTypes");
  const verifyBuildTypesBody = verifyBuildTypes
    ? updatedGradle.slice(verifyBuildTypes.openBrace + 1, verifyBuildTypes.closeBrace)
    : "";
  const verifyRelease = findNamedBlock(verifyBuildTypesBody, "release", { topLevelOnly: true });
  const verifyReleaseBody = verifyRelease
    ? stripGradleComments(verifyBuildTypesBody.slice(verifyRelease.openBrace + 1, verifyRelease.closeBrace))
    : "";

  if (
    !/\bsigningConfig\s+signingConfigs\.release\b/.test(verifyReleaseBody) ||
    /\bsigningConfig\s+signingConfigs\.debug\b/.test(verifyReleaseBody)
  ) {
    throw new Error("Post-patch verification failed: buildTypes.release does not use signingConfigs.release");
  }

  return updatedGradle;
}

export function configureAndroidSigning({
  mobileRoot = (process.env.ANDROID_SIGNING_MOBILE_ROOT || "").trim() ||
    path.resolve(import.meta.dirname, ".."),
  env = process.env,
} = {}) {
  const androidRoot = path.join(mobileRoot, "android");
  const appDir = path.join(androidRoot, "app");
  const gradlePropsPath = path.join(androidRoot, "gradle.properties");
  const buildGradlePath = path.join(appDir, "build.gradle");
  const keystoreFilename = "lumarcade-release.keystore";
  const keystorePath = path.join(appDir, keystoreFilename);

  const appVersion = (env.APP_VERSION || "").trim();
  if (appVersion && fs.existsSync(buildGradlePath)) {
    let gradle = fs.readFileSync(buildGradlePath, "utf8");
    gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${appVersion}"`);
    fs.writeFileSync(buildGradlePath, gradle, "utf8");
    console.log(`Updated Android versionName to ${appVersion}`);
  }

  const keystoreBase64 = (env.ANDROID_KEYSTORE_BASE64 || "").trim();
  const storePassword = env.ANDROID_KEYSTORE_PASSWORD || "";
  const keyAlias = (env.ANDROID_KEY_ALIAS || "").trim();
  const keyPassword = env.ANDROID_KEY_PASSWORD || "";

  if (!keystoreBase64 || !storePassword || !keyAlias || !keyPassword) {
    console.warn(
      "::warning::ANDROID_KEYSTORE_* secrets are not fully configured. Falling back to debug signing; future upgrades with a release keystore will require reinstalling."
    );
    return { configured: false };
  }

  if (!fs.existsSync(buildGradlePath)) {
    throw new Error(`Android build.gradle not found at ${buildGradlePath}`);
  }

  fs.writeFileSync(keystorePath, Buffer.from(keystoreBase64, "base64"));

  const existingProps = fs.existsSync(gradlePropsPath) ? fs.readFileSync(gradlePropsPath, "utf8") : "";
  if (!existingProps.includes("LUMARCADE_UPLOAD_STORE_FILE=")) {
    const propsBlock = [
      "",
      "LUMARCADE_UPLOAD_STORE_FILE=" + keystoreFilename,
      "LUMARCADE_UPLOAD_KEY_ALIAS=" + keyAlias,
      "LUMARCADE_UPLOAD_STORE_PASSWORD=" + storePassword,
      "LUMARCADE_UPLOAD_KEY_PASSWORD=" + keyPassword,
      "",
    ].join("\n");
    fs.appendFileSync(gradlePropsPath, propsBlock, "utf8");
  }

  const buildGradle = fs.readFileSync(buildGradlePath, "utf8");
  const patchedGradle = patchBuildGradleForReleaseSigning(buildGradle);
  fs.writeFileSync(buildGradlePath, patchedGradle, "utf8");

  console.log("Configured fixed Android release keystore signing.");
  return { configured: true };
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  configureAndroidSigning();
}
