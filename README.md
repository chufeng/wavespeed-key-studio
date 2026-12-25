# WaveSpeed Key Studio

方便填入 **WaveSpeed API Key** 即可直接使用的轻量工具集，零后端部署、无第三方依赖，代码全公开透明，仓库内不包含任何 API Key。

## 包含内容

### 1. 单文件网页版图像生成器（[`index.html`](./index.html)）
双击直接在浏览器打开（或托管到 GitHub Pages），填入自己的 WaveSpeed API Key 即可使用（实测 `api.wavespeed.ai`、S3 上传与 CloudFront 出图 CDN 均支持 `file://` CORS 直连）：

- **主流 26 模型三列面板**（默认 `Seedream 5.5` 热门，留空参考图自动走 `bytedance/seedream-v5.5` 文生图，添加参考图自动切换 `/edit` 多图编辑）
- **全部模型实时目录**：自动拉取 `GET /api/v3/models`，支持搜索、分类筛选，并按每个模型的真实 `api_schema` 动态渲染参数
- **参考图与 `@image` 引用**：支持 URL、拖放/上传本地文件、从历史选取，以及点击 `@image 1` 快捷引用
- **官方提示词增强器**：接入 `wavespeed-ai/prompt-optimizer`（`$0.001`/次，支持 6 种风格、可选带上参考图上下文与撤销）
- **实时余额、历史与进度**：实时同步 `GET /api/v3/balance` 与 `POST /api/v3/predictions`，生成中展示阶段步骤条与预估进度条
- **生成详情与复制下载**：点击卡片 `(i)` 可查看本页提交记录的完整提示词、参数和参考图；兼容 `file://` 下复制链接、支持复制图片与下载原图
- **本地 Key 缓存混淆**：勾选记住 Key 后以随机 nonce 混淆存为 `obf:v1:...`，避免 `localStorage` 直接暴露明文 `wsk_...`

> 说明：WaveSpeed 云端历史接口不返回历史 `prompt`，因此仅在本网页里提交过的生成记录会在浏览器 `localStorage` 中保留提示词与参数；生成的图片 URL 为临时链接，重要图片请及时下载保存。

### 2. Agent Skill（[`wavespeed-image-edit/`](./wavespeed-image-edit/)）
可直接放入 WorkBuddy（`~/.workbuddy/skills/wavespeed-image-edit/`）、Antigravity（`~/.gemini/config/skills/wavespeed-image-edit/`）等支持 `SKILL.md` 的 Agent 工具：

- `SKILL.md`：技能说明（默认 `bytedance/seedream-v5.5` / `/edit` 自动切换）
- `key-setup.html` + `scripts/key-setup.mjs`：极简 API Key 配置网页，零命令行写入 `~/.config/wavespeed`（权限 `600`）
- `scripts/wavespeed-edit.mjs`：零依赖 Node.js 18+ 生图/多图编辑 CLI
- `scripts/stitch-back.py`：可选局部重绘回拼脚本（依赖 Pillow，默认 `match-orig` 保真原图色度）

## 安全说明

- 所有 API Key 仅保存在你自己的本机浏览器（`localStorage` 混淆缓存）或本机 `~/.config/wavespeed`（权限 `600`），直连官方 `https://api.wavespeed.ai`。
- 获取 API Key：<https://wavespeed.ai/docs/get-started-api>
