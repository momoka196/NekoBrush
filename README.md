# NekoBrush（原 MOSS Studio Mobile · 安卓极简版）

基于 **Web + Capacitor（方案 2）** 构建的个人安卓 ComfyUI 客户端，风格与逻辑对齐桌面端 `MOSS_Studio`，针对单手触控精简为 **3 Tab 极简交互**，零外部 CDN 依赖，可离线加载全部静态资源。

---

## 1. 功能结构（3 Tab 极简版）

1. **生图（首页）**
   - 顶部状态胶囊显示远程 5050 在线状态与显存占用，点击可随时重连。
   - **收藏画风横滑栏**：默认导入桌面端收藏 LoRA 组合（含 5050 对应底模 / CLIP / VAE / DMD 参数），支持一键切换、删除与另存新组合。
   - **角色卡（可选）**：内置为空壳，**不搬运任何私有角色卡**；支持导入自己的 `.json` / `.b64` 角色卡文件或手动新建，勾选后自动拼入提示词。
   - **双模式提示词**：支持「普通文本」与「MOSS 分框 JSON（`summary` + `items` `abs_centralized` `yxyx` + `suffix`）」。
   - **高频快捷栏 & 高级抽屉**：常用画幅比例胶囊、8 步 DMD 开关、生成张数（1/2/4）；高级设置默认折叠，展开可调模型、采样器、单条 LoRA 权重与负向词。
2. **画廊**
   - 本地 IndexedDB 存储原图与 360px 缩略图，双列瀑布流展示，支持「全部 / 收藏」筛选、关键词搜索、左右滑大图预览、保存到手机相册与「一键做同款」。
3. **工具 & 设置**
   - **相册识图复刻**：纯前端解析 PNG 元数据（ComfyUI API 图、A1111 `parameters`、NovelAI `Comment`），按 5050 实际模型列表标注 `5050 已有` / `5050 缺失`，支持「仅导入提示词」和「安全导入全部（自动映射/跳过缺失项防 400）」。
   - **任务队列**：显示排队、耗时与 ComfyUI 400 详细节点报错。
   - **配置与数据管理**：修改 5050 地址、同步远端模型、导入桌面端 `config.json` 与导出当前手机端配置。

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

## 5. 5050 算力机连接说明

- 默认地址为 `http://192.168.1.100:8188`，手机与 5050 处于同一局域网 Wi-Fi 或已连接同一 Tailscale 虚拟网即可直连，无需转发服务。
- `capacitor.config.json` 已启用 `androidScheme: "http"`、`cleartext: true`、`allowMixedContent: true` 与 `CapacitorHttp`，打包为 Android App 后直接以原生 HTTP 客户端请求局域网 ComfyUI，不受浏览器 CORS 或 HTTPS 混合内容限制。

---

## 一键配置

复制 `moss_setup.example.json` 为 `moss_setup.json`，填入你自己的地址与 API，在 App「工具」页点「一键导入配置」即可，详见 [docs/QUICK_SETUP.md](docs/QUICK_SETUP.md)。
