# NekoBrush

基于 **Web + Capacitor** 构建的个人安卓 ComfyUI 客户端，针对单手触控设计为 **4 Tab 交互（生图 / 画廊 / 工具 / 词库）**，零外部 CDN 依赖，可离线加载全部静态资源。

---

## 1. 核心功能

1. **生图（首页）**
   - 顶部状态胶囊实时显示远程电脑在线状态与显存占用，点击可随时重连。
   - **收藏画风组合**：内置 9 套常用画风与 LoRA 组合（含底模 / CLIP / VAE / DMD 参数），支持一键切换、编辑、删除与另存新组合。
   - **角色卡（可选）**：支持导入自己的 `.json` / `.b64` 角色卡文件、手动新建，或图片反推后一键「存为角色卡」，勾选后自动拼入提示词。
   - **双模式提示词**：支持「普通文本」与「MOSS 分框 JSON（`summary` + `items` `abs_centralized` `yxyx` + `suffix`）」。
   - **💬 AI 对话写词 / 改词**：在设置中接入任意 OpenAI 兼容 API 后，可直接用中文多轮对话让 AI 帮忙写提示词、改细节、按方位替换多人物画面，确认预览后一键应用（支持随时 `↶ 撤销`）。
   - **🧹 剔除原角色**：支持单人一键清理原角色外貌；MOSS 多人物分框时自动标出左侧/右侧/居中方位，可逐人选择保留、清空留框、删除或换成指定角色卡。
   - **出图队列弹窗**：随时查看排队进度，支持真中断远程 ComfyUI 正在运行的任务、取消待跑任务及清理已结束记录。
   - **高频快捷栏 & 高级抽屉**：常用画幅比例胶囊、8 步 DMD 开关、生成张数（1/2/4）；高级设置默认折叠，展开可调模型、采样器、单条 LoRA 权重与负向词。
2. **画廊**
   - 本地 IndexedDB 存储原图与缩略图，双列瀑布流展示，支持「全部 / 收藏」筛选、关键词搜索、左右滑大图预览、保存到手机相册与「一键做同款」。
3. **工具 & 设置**
   - **双引擎图片反推**：支持远程电脑本地模型（VLM / WD14）与外部 OpenAI 兼容 API（支持一键拉取 `/v1/models` 模型列表并本地缓存），反推结果可直接填入首页、存入提示词库或存为角色卡。
   - **相册识图复刻（PNG 解析）**：纯前端解析 PNG 元数据（ComfyUI API 图、A1111 `parameters`、NovelAI `Comment`），按远程电脑实际模型列表标注 `远程电脑已有` / `远程电脑缺失`，支持「仅导入提示词」「安全导入全部（防 400）」及「去角色仅导画风构图」。
   - **远程连接与一键配置**：支持局域网与外网穿透双路自动切换，支持导入 `moss_setup.json` 一键配好地址与外部 API。
   - **多主题色轮**：支持多套明暗配色方案随时切换。
4. **词库**
   - 内置通用开源词库（改编自 [Tears357/neko-workbench](https://github.com/Tears357/neko-workbench)），支持快速检索、标签与模板拼接。

---

## 2. 本地浏览器快速预览

本机有 Node.js 或 Python 即可直接在电脑/局域网手机浏览器测试界面与解析功能：

```powershell
cd <项目目录>
npm run dev
# 或使用 Python：
py -m http.server 8790 -d src
```

访问 `http://127.0.0.1:8790`。

---

## 3. 角色卡导入格式说明

在首页或「工具」页点击 **管理 / 导入角色卡**，支持导入：
- **JSON 文件（`.json`）**：支持对象数组 `[{ "name": "...", "prompt": "...", "trigger": "..." }]`、字典 `{ "角色名": "提示词" }` 或含 `characters` / `items` / `cards` 字段的对象。
- **Base64 编码文件（`.b64` / `.txt`）**：UTF-8 Base64 解码后为上述 JSON 格式的文件。
- 也可直接在弹窗内点击 **+ 手动新建** 录入单张角色卡。

---

## 4. Android APK 打包步骤

打包原生 `.apk` 需要本机具备 **JDK 17** 与 **Android SDK**（命令行 SDK 工具或 Android Studio 均可）：

```powershell
cd <项目目录>
npm install
npx cap add android
npx cap sync android
cd android
.\gradlew assembleDebug
```

编译成功后 APK 位于：
`android\app\build\outputs\apk\debug\app-debug.apk`

---

## 5. 远程电脑连接说明

- 默认地址为 `http://192.168.1.100:8188`，手机与远程电脑处于同一局域网 Wi-Fi 或已连接同一 Tailscale 虚拟网即可直连，无需转发服务。
- `capacitor.config.json` 已启用 `androidScheme: "http"`、`cleartext: true`、`allowMixedContent: true` 与 `CapacitorHttp`，打包为 Android App 后直接以原生 HTTP 客户端请求局域网 ComfyUI，不受浏览器 CORS 或 HTTPS 混合内容限制。

---

## 6. 一键配置

复制 `moss_setup.example.json` 为 `moss_setup.json`，填入你自己的地址与 API，在 App「工具」页点「一键导入配置」即可，详见 [docs/QUICK_SETUP.md](docs/QUICK_SETUP.md)。

---

## 7. 技术亮点与难点解决

- **零构建纯原生模块化架构**：不依赖外部 CDN 与重型前端框架，使用原生 HTML/CSS/Vanilla JS（IIFE 模块划分 `storage` / `comfy` / `png_parser` / `interrogate` / `themes` / `app`），结合资源版本号缓存控制，实现移动端 WebView 秒开与极小包体积。
- **Hybrid 跨端网络与代理破局**：针对局域网 ComfyUI 无 CORS 响应头、Android 9+ 拦截明文 HTTP、以及开发机系统代理导致内网请求超时等问题，设计了双端分流机制——Android 端通过 `CapacitorHttp` 原生通道直连并配置 `cleartext`；浏览器预览端通过 `preview_server.py` 提供同源代理，并对内网地址自动绕过系统代理。
- **纯前端 PNG 二进制与节点图解析（`png_parser.js`）**：无需后端即可解析 PNG `tEXt` / `iTXt` / `zTXt` 元数据，兼容 ComfyUI API 图、A1111 与 NovelAI 格式；支持对 ComfyUI 有向无环图（DAG）进行逆向追踪（识别主 `KSampler`、多文本拼接节点、动态 LoRA 启用状态等），并对照远端模型列表做防 400 安全映射。
- **AI 多轮对话改词与空间坐标控制（`interrogate.js`）**：接入 OpenAI 兼容接口实现 `/v1/models` 动态拉取、搜索与按 URL 本地缓存；通过结构化 JSON 约束与 `bbox` 方位语义标注，支持多轮中文对话写词、多人物逐框精确替换，以及预览确认 + `promptUndoStack` 一键撤销。
- **端侧离线持久化与异步队列控制**：使用 `IndexedDB` 存储原图 Blob、360px 缩略图与提示词库，`localStorage` 持久化工作台草稿与配置；前端出图队列与远程 `/interrupt`、`/queue` 接口联动，实现任务排队、耗时追踪与真中断。
