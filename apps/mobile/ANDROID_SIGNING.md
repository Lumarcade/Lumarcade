# Lumarcade Android 固定签名配置（3 步）

配置固定签名后，未来覆盖安装新版本 APK 时可保留登录态与本地备份记录，无需卸载重装。

## 第 1 步：生成上传密钥库（Keystore）

在任意安全目录执行（按提示输入口令并牢记）：

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore lumarcade-release.keystore -alias lumarcade -keyalg RSA -keysize 2048 -validity 10000
```

## 第 2 步：转为 Base64 字符串

- **macOS / Linux / Git Bash**：
  ```bash
  base64 -w 0 lumarcade-release.keystore
  ```
- **Windows PowerShell**：
  ```powershell
  [Convert]::ToBase64String([IO.File]::ReadAllBytes("lumarcade-release.keystore"))
  ```

## 第 3 步：在 GitHub 仓库配置 4 个 Secrets

进入仓库 `Settings → Secrets and variables → Actions → New repository secret`，依次添加：

1. `ANDROID_KEYSTORE_BASE64`：第 2 步生成的 Base64 文本
2. `ANDROID_KEYSTORE_PASSWORD`：第 1 步设置的 keystore 密码
3. `ANDROID_KEY_ALIAS`：第 1 步的 `-alias` 值（例如 `lumarcade`）
4. `ANDROID_KEY_PASSWORD`：第 1 步设置的 key 密码（若与 keystore 相同则填同一密码）

> 若暂未配置上述 Secrets，工作流会自动降级为调试签名并输出提示；切勿将 `.keystore` 文件或密码提交到仓库。
