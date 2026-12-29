import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  configureAndroidSigning,
  findNamedBlock,
  patchBuildGradleForReleaseSigning,
} from "./configure-android-signing.mjs";

const scriptPath = path.join(import.meta.dirname, "configure-android-signing.mjs");

function createSampleBuildGradle({
  releaseSigningLine = "signingConfig signingConfigs.debug",
  includeReleaseBlock = true,
  includeBuildTypesBlock = true,
} = {}) {
  const releaseBlock = includeReleaseBlock
    ? `
        release {
            // Caution! In production, you need to generate your own keystore file.
            // signingConfig signingConfigs.debug
            ${releaseSigningLine}
            shrinkResources (findProperty('android.enableShrinkResourcesInReleaseBuilds')?.toBoolean() ?: false)
            minifyEnabled enableProguardInReleaseBuilds
            proguardFiles getDefaultProguardFile("proguard-android.txt"), "proguard-rules.pro"
        }`
    : "";

  const buildTypesBlock = includeBuildTypesBlock
    ? `
    buildTypes {
        debug {
            if (true) {
                signingConfig signingConfigs.debug
            }
        }${releaseBlock}
    }`
    : "";

  return `android {
    defaultConfig {
        applicationId "asia.lumarcade.mobile"
        versionCode 1
        versionName "1.0.0"
    }
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }${buildTypesBlock}
}
`;
}

function createTempMobileProject(buildGradleContent) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lumarcade-signing-test-"));
  const androidDir = path.join(root, "android");
  const appDir = path.join(androidDir, "app");
  fs.mkdirSync(appDir, { recursive: true });
  fs.writeFileSync(path.join(androidDir, "gradle.properties"), "org.gradle.jvmargs=-Xmx2048m\n", "utf8");
  fs.writeFileSync(path.join(appDir, "build.gradle"), buildGradleContent, "utf8");
  return root;
}

function extractBuildTypeBody(gradle, typeName) {
  const buildTypes = findNamedBlock(gradle, "buildTypes");
  assert.ok(buildTypes, "buildTypes block should exist");
  const buildTypesBody = gradle.slice(buildTypes.openBrace + 1, buildTypes.closeBrace);
  const block = findNamedBlock(buildTypesBody, typeName, { topLevelOnly: true });
  assert.ok(block, `buildTypes.${typeName} block should exist`);
  return buildTypesBody.slice(block.openBrace + 1, block.closeBrace);
}

test("patches only buildTypes.release to signingConfigs.release while keeping debug untouched", () => {
  const tmpRoot = createTempMobileProject(createSampleBuildGradle());
  try {
    const result = spawnSync(process.execPath, [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        ANDROID_SIGNING_MOBILE_ROOT: tmpRoot,
        APP_VERSION: "1.9.0.14",
        ANDROID_KEYSTORE_BASE64: Buffer.from("fake-keystore-bytes").toString("base64"),
        ANDROID_KEYSTORE_PASSWORD: "store-password",
        ANDROID_KEY_ALIAS: "lumarcade",
        ANDROID_KEY_PASSWORD: "key-password",
      },
    });

    assert.equal(result.status, 0, `Expected exit 0, got ${result.status}: ${result.stderr}`);

    const updatedGradle = fs.readFileSync(path.join(tmpRoot, "android", "app", "build.gradle"), "utf8");
    assert.match(updatedGradle, /versionName "1\.9\.0\.14"/);
    assert.match(updatedGradle, /signingConfigs\s*\{[\s\S]*?release\s*\{[\s\S]*?LUMARCADE_UPLOAD_STORE_FILE/);

    const debugBody = extractBuildTypeBody(updatedGradle, "debug");
    assert.match(debugBody, /signingConfig\s+signingConfigs\.debug/);
    assert.doesNotMatch(debugBody, /signingConfig\s+signingConfigs\.release/);

    const releaseBody = extractBuildTypeBody(updatedGradle, "release");
    assert.match(releaseBody, /^\s*signingConfig\s+signingConfigs\.release\b/m);
    assert.doesNotMatch(releaseBody, /^\s*signingConfig\s+signingConfigs\.debug\b/m);

    const gradleProps = fs.readFileSync(path.join(tmpRoot, "android", "gradle.properties"), "utf8");
    assert.match(gradleProps, /LUMARCADE_UPLOAD_STORE_FILE=lumarcade-release\.keystore/);
    assert.match(gradleProps, /LUMARCADE_UPLOAD_KEY_ALIAS=lumarcade/);

    const keystoreBytes = fs.readFileSync(path.join(tmpRoot, "android", "app", "lumarcade-release.keystore"), "utf8");
    assert.equal(keystoreBytes, "fake-keystore-bytes");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("is idempotent when run twice", () => {
  const tmpRoot = createTempMobileProject(createSampleBuildGradle());
  const env = {
    APP_VERSION: "1.9.0.14",
    ANDROID_KEYSTORE_BASE64: Buffer.from("fake-keystore-bytes").toString("base64"),
    ANDROID_KEYSTORE_PASSWORD: "store-password",
    ANDROID_KEY_ALIAS: "lumarcade",
    ANDROID_KEY_PASSWORD: "key-password",
  };

  try {
    assert.deepEqual(configureAndroidSigning({ mobileRoot: tmpRoot, env }), { configured: true });
    assert.deepEqual(configureAndroidSigning({ mobileRoot: tmpRoot, env }), { configured: true });

    const gradleProps = fs.readFileSync(path.join(tmpRoot, "android", "gradle.properties"), "utf8");
    assert.equal(gradleProps.match(/LUMARCADE_UPLOAD_STORE_FILE=/g)?.length, 1);

    const updatedGradle = fs.readFileSync(path.join(tmpRoot, "android", "app", "build.gradle"), "utf8");
    assert.match(extractBuildTypeBody(updatedGradle, "debug"), /signingConfig\s+signingConfigs\.debug/);
    assert.match(extractBuildTypeBody(updatedGradle, "release"), /signingConfig\s+signingConfigs\.release/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("throws and exits non-zero when buildTypes.release lacks signingConfig signingConfigs.debug", () => {
  const gradleWithoutReleaseSigning = createSampleBuildGradle({
    releaseSigningLine: "// no signingConfig here",
  });
  assert.throws(
    () => patchBuildGradleForReleaseSigning(gradleWithoutReleaseSigning),
    /Could not find 'signingConfig signingConfigs\.debug' inside buildTypes\.release/
  );

  const tmpRoot = createTempMobileProject(gradleWithoutReleaseSigning);
  try {
    const result = spawnSync(process.execPath, [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        ANDROID_SIGNING_MOBILE_ROOT: tmpRoot,
        ANDROID_KEYSTORE_BASE64: Buffer.from("fake-keystore-bytes").toString("base64"),
        ANDROID_KEYSTORE_PASSWORD: "store-password",
        ANDROID_KEY_ALIAS: "lumarcade",
        ANDROID_KEY_PASSWORD: "key-password",
      },
    });
    assert.notEqual(result.status, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("throws when buildTypes or release block is missing", () => {
  assert.throws(
    () => patchBuildGradleForReleaseSigning(createSampleBuildGradle({ includeReleaseBlock: false })),
    /Could not find buildTypes\.release block/
  );
  assert.throws(
    () => patchBuildGradleForReleaseSigning(createSampleBuildGradle({ includeBuildTypesBlock: false })),
    /Could not find buildTypes block/
  );
});

test("skips signing setup cleanly when secrets are missing", () => {
  const originalGradle = createSampleBuildGradle();
  const tmpRoot = createTempMobileProject(originalGradle);
  try {
    const res = configureAndroidSigning({
      mobileRoot: tmpRoot,
      env: { APP_VERSION: "1.9.0.14" },
    });
    assert.deepEqual(res, { configured: false });
    assert.equal(fs.existsSync(path.join(tmpRoot, "android", "app", "lumarcade-release.keystore")), false);

    const gradleAfter = fs.readFileSync(path.join(tmpRoot, "android", "app", "build.gradle"), "utf8");
    assert.match(extractBuildTypeBody(gradleAfter, "debug"), /signingConfig\s+signingConfigs\.debug/);
    assert.match(extractBuildTypeBody(gradleAfter, "release"), /signingConfig\s+signingConfigs\.debug/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
