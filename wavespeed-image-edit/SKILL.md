---
name: wavespeed-image-edit
description: >-
  调用 WaveSpeed AI API（默认使用 bytedance/seedream-v5.5/edit）进行单图/多图参考编辑与高清生图，
  支持自动上传本地图片、异步任务轮询下载以及可选的局部重绘回拼调色。
  当用户提到 WaveSpeed 生图、Seedream 5.5 改图/修图、多图参考优化光线/画风/服饰细节、
  或通过 wavespeed API 生成/编辑图片时启用。
---

# WaveSpeed AI 生图与多图编辑（默认 Seedream 5.5）

本技能封装了 WaveSpeed AI v3 REST API 的完整调用链路：自动上传本地参考图 → 提交生图/编辑任务（默认**文生图自动用 `bytedance/seedream-v5.5`**，**有参考图自动用 `bytedance/seedream-v5.5/edit`**）→ 轮询异步结果 → 下载成图；并提供可选的局部编辑回拼脚本，用于将裁剪后重绘的区域无缝回拼并统一光色到原图。

> 路径说明：下文 `./scripts/...` 与 `./key-setup.html` 均相对于本 `SKILL.md` 所在技能目录（例如 `~/.workbuddy/skills/wavespeed-image-edit/` 或 `~/.gemini/config/skills/wavespeed-image-edit/`）。

## 第一步：检查 API Key 配置

API Key 存放在固定配置文件 `~/.config/wavespeed`（权限 `600`），脚本也支持环境变量 `WAVESPEED_API_KEY` 覆盖。

执行前先检查配置是否就绪（**不要打印或回显 Key 的实际值**）：

```bash
node <skill_dir>/scripts/wavespeed-edit.mjs --check-key
```

- 返回 `KEY_SET:yes`：直接进入第二步调用。
- 返回 `KEY_SET:no`：不要让用户折腾命令行，直接启动本技能自带的极简配置网页，自动打开浏览器让用户粘贴并保存 Key（保存后服务自动写入 `~/.config/wavespeed` 并设为 `600` 权限后退出）：

```bash
node <skill_dir>/scripts/key-setup.mjs
```

也可直接双击技能目录下的 [key-setup.html](./key-setup.html)（无服务模式下可一键复制终端命令或下载 `wavespeed` 配置文件），或手动写入：

```bash
cat > ~/.config/wavespeed << 'EOF'
WAVESPEED_API_KEY=wsk_live_你的Key
EOF
chmod 600 ~/.config/wavespeed
```

> 说明：`~/.config/wavespeed` 同时兼容 `WAVESPEED_API_KEY=...`、`export WAVESPEED_API_KEY="..."` 或仅填一行裸 Key。

## 第二步：调用生图脚本

核心脚本：[scripts/wavespeed-edit.mjs](./scripts/wavespeed-edit.mjs)（零第三方依赖，仅用 Node.js 18+ 内置 `fetch`）。

### 常用命令

**1. 文生图（不传 `--image`，默认自动走 `bytedance/seedream-v5.5`）**

```bash
node <skill_dir>/scripts/wavespeed-edit.mjs \
  --prompt "阳光下的橘猫猫娘，竖图 3:4，细节丰富" \
  --aspect-ratio 3:4 \
  --resolution 2k \
  --format png \
  --out /path/to/output.png
```

**2. 单图/多图参考编辑（传入 `--image`，默认走 `bytedance/seedream-v5.5/edit`）**

```bash
node <skill_dir>/scripts/wavespeed-edit.mjs \
  --image /path/to/image1.jpg \
  --image /path/to/image2.jpg \
  --prompt "参考图2的光线与细节优化图1，严格保持图1构图与动作不变" \
  --aspect-ratio 3:4 \
  --resolution 2k \
  --format png \
  --out /path/to/output.png
```

### 参数说明

| 参数 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `--model` | 自动（无图 `bytedance/seedream-v5.5` / 有图 `bytedance/seedream-v5.5/edit`） | WaveSpeed v3 模型 ID（也可切换为 `bytedance/seedream-v4.5/edit`、`wavespeed-ai/qwen-image/edit-plus`、`google/nano-banana-pro/edit`、`wavespeed-ai/z-image/turbo` 等） |
| `--image` | 无（可重复最多 10 次） | 本地图片路径（自动经 `/api/v3/media/uploads` 上传）或公网 `http(s)://` 图片 URL |
| `--prompt` / `--prompt-file` | 必填其一 | 编辑或生图提示词；长中文提示词推荐写文件后用 `--prompt-file` 传入 |
| `--aspect-ratio` | 省略（自动） | 输出宽高比，如 `1:1`、`3:4`、`4:3`、`4:5`、`9:16`、`16:9`（适用于 Seedream 5.5 / Nano Banana 等） |
| `--resolution` | `2k` | 分辨率档位：`1k`、`1.5k`、`2k`、`3k` |
| `--size` | 仅部分模型使用 | 像素尺寸 `宽*高`（如 `1024*1024`，适用于 `seedream-v4.5`、`qwen-image`、`z-image/turbo`） |
| `--format` | `png` | 输出格式：`png` / `jpeg` / `webp` |
| `--background` | `auto` | 背景模式：`auto` / `transparent` / `opaque`（Seedream 5.5 支持原生透明底） |
| `--out` | `./wavespeed_output.png` | 成图保存路径（父目录自动创建） |
| `--key-file` | `~/.config/wavespeed` | 自定义 Key 配置文件路径 |
| `--timeout` | `180` | 轮询超时时间（秒） |

### 提示词与多图参考要点

1. **多图顺序**：把**被编辑底图**放在第一个 `--image`（图 1），把**光线/画风/服饰参考图**放在后续 `--image`（图 2、图 3…）。
2. **中英文写法**：Seedream 5.5 原生中文理解极佳，直接用清晰分点中文描述即可：
   - 明确写「严格保持图1原有的构图、镜头角度、人物姿势与动作不变」；
   - 分项列出参考图 2 的光线氛围、脸部与发丝细节、服饰材质与特征元素。
3. **比例匹配**：先用 `file` 或 `sips -g pixelWidth -g pixelHeight` 查看图 1 尺寸，选最接近的 `--aspect-ratio`（如 `796×1024` 用 `3:4`，`796×610` 用 `4:3`）。
4. **验证结果**：下载完成后用 `read_file` 查看成图确认效果，并在回复中向用户提供可点击的文件路径或预览。

## 第三步（可选）：局部重绘回拼到原图

当用户只需重绘画面局部区域（例如裁剪半身/头像进行精细重绘，最后还原完整构图）时，可使用 [scripts/stitch-back.py](./scripts/stitch-back.py)（依赖系统 Python `Pillow`）：

```bash
python3 <skill_dir>/scripts/stitch-back.py \
  --orig /path/to/original_full.jpg \
  --edited /path/to/edited_crop.png \
  --crop-box 0,0,796,610 \
  --color-mode match-orig \
  --out /path/to/full_stitched.png \
  --scale 2
```

脚本会自动完成：
1. 边缘特征配准（修正编辑模型因比例微调产生的数像素偏移）；
2. 色彩统一：默认 `--color-mode match-orig`（保持原图未编辑区域像素与色度 100% 不变，将重绘区域的白平衡与色度反向对齐回原图，避免原图发灰或深色偏紫）；如需整图转向重绘区的色调，可传 `--color-mode relight-orig`；
3. 接缝处平滑羽化融合。

## 错误排查

- **DNS / 网络连接失败（`ENOTFOUND api.wavespeed.ai`）**：沙盒内无外网权限，单独对 `node .../wavespeed-edit.mjs` 命令放行网络执行即可。
- **HTTP 401 / 403**：`~/.config/wavespeed` 中的 Key 无效或额度不足，提示用户检查并更新该文件。
- **Task failed `code: 1200`（`Content flagged as potentially sensitive`）**：触发了模型服务端的敏感内容审核。向用户如实回报该错误码与原因，询问是否调整原图/裁剪构图或切换其他 WaveSpeed 模型。
- **生成结果临时链接失效**：WaveSpeed 返回的 CDN 链接为临时地址，脚本已自动下载到本地 `--out`，始终优先交付本地文件。

## 安全规范

- 严禁在回复、日志或代码仓库中打印或硬编码 `WAVESPEED_API_KEY` 的真实值。
- 配置文件 `~/.config/wavespeed` 保持 `600` 权限。
