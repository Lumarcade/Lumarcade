# AI 局部时序修复（ComfyUI）安装说明

「AI 局部时序修复」不是应用内置的功能，它把选中的画面区域交给本机运行的 **ComfyUI** 做时序修复。
应用只负责框选、裁剪、遮罩、上传和回收结果，**ComfyUI、节点和模型要单独安装**。没有安装或没有启动时，
任务会在“正在上传到 ComfyUI”这一步失败，报 `WinError 10061 由于目标计算机积极拒绝，无法连接`。

- 默认地址：`http://127.0.0.1:8188`
- 需要的显存：512 档 ≥ 8 GB；768 档明显更慢
- 磁盘占用：ComfyUI 程序与虚拟环境约 5 GB，模型约 10.5 GB，合计约 15 GB

## 一、安装 ComfyUI

```powershell
# 1. 取 ComfyUI 源码
git clone --depth 1 https://github.com/comfyanonymous/ComfyUI.git D:\ComfyUI
cd D:\ComfyUI

# 2. 建虚拟环境（用本机 Python 3.12）
py -3.12 -m venv venv

# 3. 装 PyTorch。必须用 cu130 版：新版 ComfyUI 在 cu130 以下会关掉优化内核，提示性能很差
.\venv\Scripts\python.exe -m pip install torch torchvision torchaudio --index-url https://download.pytorch.org/whl/cu130

# 4. 装 ComfyUI 依赖
.\venv\Scripts\python.exe -m pip install -r requirements.txt -i https://pypi.org/simple
```

> 国内镜像（清华 `pypi.tuna.tsinghua.edu.cn`）缺少 `comfyui-workflow-templates-media-assets-02`，
> pip 会在依赖回溯上卡很久然后失败，直接用 `pypi.org`。

## 二、安装 VideoHelperSuite 节点

工作流用到 `VHS_LoadVideo`（读视频/图片）和 `VHS_VideoCombine`（合成 mp4），它们不在 ComfyUI 核心里：

```powershell
cd D:\ComfyUI\custom_nodes
git clone --depth 1 https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git
cd D:\ComfyUI
.\venv\Scripts\python.exe -m pip install opencv-python imageio-ffmpeg -i https://pypi.org/simple
```

## 三、下载模型

| 文件 | 放到 | 大小 | sha256 |
|---|---|---|---|
| `ltx-video-2b-v0.9.5.safetensors` | `models\checkpoints` | 5.9 GB | `720d15c9f19f7d0f6b2a92bbbc34410e2cfb2f6856a100b38f734fbf973d4adf` |
| `t5xxl_fp8_e4m3fn.safetensors` | `models\text_encoders` | 4.6 GB | `7d330da4816157540d6bb7838bf63a0f02f573fc48ca4d8de34bb0cbfd514f09` |

```powershell
cd D:\ComfyUI\models\checkpoints
curl.exe -L -C - -o ltx-video-2b-v0.9.5.safetensors https://huggingface.co/Lightricks/LTX-Video/resolve/main/ltx-video-2b-v0.9.5.safetensors

cd D:\ComfyUI\models\text_encoders
curl.exe -L -C - -o t5xxl_fp8_e4m3fn.safetensors https://huggingface.co/comfyanonymous/flux_text_encoders/resolve/main/t5xxl_fp8_e4m3fn.safetensors

# 校验
Get-FileHash ltx-video-2b-v0.9.5.safetensors -Algorithm SHA256
Get-FileHash t5xxl_fp8_e4m3fn.safetensors -Algorithm SHA256
```

`hf-mirror.com` 实测只有十几 KB/s，直接连 `huggingface.co` 反而快得多。

## 四、启动

```powershell
cd D:\ComfyUI
.\venv\Scripts\python.exe -u main.py --listen 127.0.0.1 --port 8188 --preview-method none
```

启动完成的标志是 `http://127.0.0.1:8188/system_stats` 能返回 JSON（里面有 `devices[0].name`）。
首次加载模型要十几秒，之后常驻。

开机自启（本机已配置的方式）：

- `start_comfyui.bat`：带窗口启动，看日志用
- `start_comfyui_hidden.vbs`：隐藏窗口启动，日志写到 `comfyui.log`
- 启动文件夹快捷方式 `Lumarcade ComfyUI.lnk` 指向 `wscript.exe "…\start_comfyui_hidden.vbs"`

不想要自启就删掉启动文件夹里的那个快捷方式。

## 五、在应用里配置

管理员账号登录 → 设置 → **AI 局部时序修复**：

1. 「ComfyUI 服务地址」填 `http://127.0.0.1:8188`
2. 点「测试连接」，应显示版本号和显卡型号
3. 打开「启用 ComfyUI AI 修复」
4. 保持「载入内置 LTX 模板」得到的工作流，或粘贴下面这份

### 工作流模板为什么要改

应用内置的默认模板是按旧版 VideoHelperSuite 写的，新版 VHS 把 `force_size` 移到了隐藏参数，
并新增了必填的 `custom_width` / `custom_height` / `pingpong`。照原模板提交会被 ComfyUI 拒绝：

```
Required input is missing: custom_width, custom_height, pingpong
```

本机 `data\ai_restore_config.json` 里已经写入了修正后的模板（原文件备份为
`ai_restore_config.backup-20261210.json`），要点：

- `VHS_LoadVideo` 用 `custom_width/custom_height` 把输入缩放到所选分辨率（512×512 或 768×768）
- 遮罩 `LoadImage` → `ImageScale` 缩到同一尺寸，保证和画面像素对齐
- `VHS_VideoCombine` 补上 `pingpong: false`
- 其余节点（LTX-Video 2B、T5 编码器、LTXV 条件、`SetLatentNoiseMask`、24 步 euler）与内置模板一致

## 六、验证

```powershell
Invoke-RestMethod http://127.0.0.1:8188/system_stats
```

- 512×512、121 帧、24 步：约 50–70 秒
- 单张图片（1 帧）：约 10 秒
- 768×768、25 帧：约 190 秒（显存吃紧，不建议）

## 七、排错

| 现象 | 原因与处理 |
|---|---|
| `WinError 10061 目标计算机积极拒绝` | ComfyUI 没启动，或端口不是 8188 |
| `Required input is missing: custom_width/pingpong` | 还在用旧工作流模板，见第五节 |
| 任务 600 秒超时 | 用了 768 档，或 `default_frames` 设得太大；降到 512 |
| 显存不足（CUDA out of memory） | 关掉其他占显存的程序；把分辨率降到 512；ComfyUI 加 `--lowvram` |
| `Missing input for pix_fmt/crf` 警告 | VHS 的正常提示，不影响结果 |

日志：ComfyUI 在 `comfyui\comfyui.log`，应用在 `data\logs\librephotos.log`（搜 `ai_restore`）。
