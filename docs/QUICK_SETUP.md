# 一键配置指南（QUICK SETUP）

目标：装好 App 后，不用在手机上一项一项手输地址和 API，**导入一个 JSON 文件就全部配好**。

## 1. 它能一次性配置什么

| 区块 | 字段 | 说明 |
| :--- | :--- | :--- |
| `remote` | `comfy_url` | 局域网 ComfyUI 地址，例如 `http://192.168.1.100:8188` |
| | `tunnel_url` | 外网地址。可以是 Cloudflare Tunnel 域名，也可以是 Tailscale 地址 `http://100.x.y.z:8188` |
| | `tunnel_key` | 穿透访问密钥，没开 WAF 就留空 |
| | `terminal_url` | 远程网页终端（ttyd）地址，不用就留空 |
| | `active_mode` | `lan`（局域网）或 `tunnel`（外网） |
| | `auto_fallback` | `true` 表示局域网优先，连不上自动切外网 |
| `vision_api` | `engine` | `5050` 或 `api`，图片反推默认引擎 |
| | `apiPreset` | `zhipu` / `siliconflow` / `dashscope` / `openrouter` / `custom` |
| | `apiBaseUrl` | OpenAI 兼容接口地址，例如 `https://api.example.com/v1` |
| | `apiModel` | 视觉模型名；留空则导入后点「拉取模型列表」再选 |
| | `apiKey` | 你的 API Key |
| | `apiFormat` | `natural`（自然语言）/ `moss_layout`（MOSS 分框）/ `tags`（标签） |

规则：
- **留空的字段不会覆盖**手机里已有的值，所以可以只写你想改的部分。
- 文件里想删掉某块（比如不用外部 API）就整块删除，别留空对象。
- JSON 不支持注释，所有字段都按上表填写。

## 2. 三步完成

1. **准备文件**：复制 `moss_setup.example.json`，改名为 `moss_setup.json`，按上表填好自己的值。
2. **发到手机**：用微信/QQ 文件传输助手、Tailscale Taildrop、数据线，或 `adb push moss_setup.json /sdcard/Download/` 都行。
3. **在 App 里导入**：底部「工具」→ 数据管理 → **「一键导入配置」**，选中这个 JSON。提示"配置已导入"后 App 会自动刷新，立即生效。

## 3. 常见场景模板

**只在家用（最简）**
```json
{ "remote": { "comfy_url": "http://192.168.1.100:8188" } }
```

**在家 + 出门（Tailscale，不需要域名）**
```json
{
  "remote": {
    "comfy_url": "http://192.168.1.100:8188",
    "tunnel_url": "http://100.x.y.z:8188",
    "active_mode": "lan",
    "auto_fallback": true
  }
}
```
手机和电脑都要登录同一个 Tailscale 账号，出门时先打开手机 Tailscale。

**在家 + 出门（Cloudflare Tunnel 域名）**
```json
{
  "remote": {
    "comfy_url": "http://192.168.1.100:8188",
    "tunnel_url": "https://comfy.example.com",
    "tunnel_key": "",
    "auto_fallback": true
  }
}
```
域名需要在电脑上先配好 `cloudflared` 隧道，`config.yml` 里把域名指向 `http://127.0.0.1:8188`。

**外部视觉 API（图片反推 / AI 对话改词 / AI 洗稿共用）**
```json
{
  "vision_api": {
    "engine": "api",
    "apiPreset": "custom",
    "apiBaseUrl": "https://api.example.com/v1",
    "apiModel": "your-vision-model",
    "apiKey": "sk-xxxx"
  }
}
```

## 4. 安全提醒

- `moss_setup.json` 里可能有 API Key 和穿透密钥，**已被 `.gitignore` 忽略**，不要提交、不要截图发群。
- API Key 导入后只保存在手机本机，不会上传到任何服务器。
- 发给手机的文件用完后建议删掉。

## 5. 从源码自己打包

1. 安装 Node.js 18+、JDK 17、Android SDK（`platforms;android-34`、`build-tools;34.0.0`）。
2. 在项目根目录 `npm install`。
3. 设置环境变量 `JAVA_HOME`、`ANDROID_HOME`，并在 `android/local.properties` 写 `sdk.dir=你的SDK路径`（该文件已被忽略）。
4. 签名（可选）：复制 `android/keystore.properties.example` 为 `android/keystore.properties` 并填入你自己的 keystore 信息。**不提供时会自动用 Android 默认 debug 证书**，可以正常打出调试包，但不能覆盖安装别人签名的正式包。
5. 构建：
   ```powershell
   npx cap sync android
   Set-Location android
   .\gradlew.bat assembleDebug
   ```
   产物在 `android/app/build/outputs/apk/debug/`。

## 6. 排错

| 现象 | 原因与处理 |
| :--- | :--- |
| 提示「导入配置失败」 | JSON 格式错误。用 https://jsonlint.com 检查，常见是多了结尾逗号或用了中文引号 |
| 导入后连不上 | 地址必须带 `http://` 或 `https://`，并且带端口 `:8188` |
| 外网一直连不上 | 先在手机浏览器打开 `tunnel_url/system_stats`，能看到 JSON 才算通 |
| API 拉不到模型 | 检查 `apiBaseUrl` 末尾是不是 `/v1`，以及 Key 是否有效 |
