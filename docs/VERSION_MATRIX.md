# MOSS Studio Mobile · 版本矩阵（VERSION_MATRIX.md）

> 打包前先看这张表，确定「下一个 `versionCode` / `versionName` / `?v=` 该填什么」。
> 版本号**不要硬编码**：动手前先读当前值，再加一（`AI_HANDOFF.md` 8.1「版本号所有权」）。
> 三个数字必须同步递增：`versionCode`（`android/app/build.gradle`）、`versionName`（同文件）、`?v=`（`src/index.html`，共 8 处）。

---

## 1. 当前基线（2026-12-10 核对磁盘）

| 项 | 当前值 | 位置 |
|---|---|---|
| `versionCode` | **22** | `android/app/build.gradle` 第 10 行 |
| `versionName` | **1.22** | `android/app/build.gradle` 第 11 行 |
| `?v=` | **35**（8 处） | `src/index.html` 第 8、892–898 行 |
| `minSdk` | 22 | `android/app/build.gradle` |
| `targetSdk` | 34 | `android/app/build.gradle` |
| 证书 | `moss-release.jks` / `mosskey` | 见 [SIGNING.md](SIGNING.md) |
| 签名 | debug 与 release 都挂 `signingConfigs.release` | 见 [SIGNING.md](SIGNING.md) |

**下一版**：`versionCode 23` / `versionName 1.23` / `?v=36`。

> `?v=` 必须是 8 处全部替换。少改一处，WebView 会拿旧缓存跑新代码，表现为「改了没生效」。

---

## 2. 完整版本推进记录（v1.5 → v1.22）

| versionName | versionCode | 资源版本 | 主要改动 |
|---|---|---|---|
| 1.5 | 6 | `?v=19` | MOSS JSON 默认、人设注入、对话折叠/复制 |
| 1.6 | 7 | `?v=20` | 收藏 5 置顶、收藏 7 改名、叠加、取图兜底 |
| 1.7 | 8 | `?v=21` | 提示词双模式严格隔离 |
| 1.9 | 9 | `?v=22` | 英文触发词锁 |
| 1.10 | 10 | `?v=23` | 收藏 #8、触发词自动带上 |
| 1.11 | 11 | `?v=24` | 配置按 id 合并（本地缓存不再盖住内置） |
| 1.12 | 12 | `?v=25` | init 安全网（`loadConfig` 异常不中断） |
| 1.13 | 13 | `?v=26` | 原生 MediaStore 存相册、收藏自动进相册 |
| 1.14 | 14 | `?v=27` | 相册写入失败回滚、ComfyUI 轮询快速失败与 JSON 兜底、画廊转义、核心单测、AI 对话 JSON 截断修复 |
| 1.15 | 15 | `?v=28` | debug/release 统一签名、双证书分发、下载服务首页列包 |
| 1.16 | 16 | `?v=29` | `interrogate.js` 放宽截断误判（`textOnly: true` 区分纯 reply） |
| 1.17 | 17 | `?v=30` | `comfy.js` 普通文本分支追加 `moss_suffix`；`flattenMossToText` 去掉 suffix 防重复 |
| 1.18 | 18 | `?v=31` | `#inp-moss-suffix` 移出分框包裹成为双模式共用可见栏；全量备份与恢复 |
| 1.19 | 19 | `?v=32` | 彻底修复 AI 对话框回退/截断 + Anima 架构 7 处错配优化 + 二阶段放大（Hires Fix） |
| 1.20 | 20 | `?v=33` | 管线级加速 LoRA 严格隔离 + Anima 8 步 Turbo + 1:1 原图工作流直跑 |
| 1.21 | 21 | `?v=34` | 画幅快捷条新增「⚡ 极速抽卡 448×592」（16 对齐，896×1184 的 1/4 像素量） |
| **1.22** | **22** | **`?v=35`** | LoRA 组合脱离收藏画风依赖：独立「LoRA 组合」快捷卡 + 高级设置清空 + 关键字搜索 + 加速 LoRA 去重；手动改 LoRA 自动退出收藏状态；叠加 LoRA 自动退出 1:1 直跑；收藏保存补全宽高/负向/分框/Hires 字段 |

> 注意 v1.7 → v1.9 之间跳过了 v1.8（历史遗留，不必补号）。

---

## 3. 当前产物（2026-12-09 20:33 写入）

| 文件 | 磁盘字节 | SHA-256 | 证书 |
|---|---|---|---|
| `exports/MOSS_Studio_Mobile.apk` | 3,111,397 | `7CBFD525E92CF25E9B3BD67FC0F12091FDF176CE46F02BC44F038DA0FB4CDDB0` | `CN=Android Debug`（SHA-1 `13d3fdfc…796f`） |
| `exports/MOSS_Studio_Mobile_release.apk` | 3,114,245 | `F73573403B51040543F2148CA94A9DF0D74E9FC7DC13A5F2D8EC7B4337B0476B` | `CN=MOSS Studio Mobile`（SHA-1 `e77acd8b…7d9c`） |

两包均为 `versionCode 22` / `versionName 1.22` / `?v=35`。

> 两包**内容逐字节相同，只有签名证书不同**，用于顶替不同时期装机的设备。详见 [SIGNING.md](SIGNING.md) 第 5 节。

---

## 4. 打包前自检（缺一不可）

1. `npm run check` —— 全量 `node --check` 7 个 js 全绿
2. `npm test` —— `node --test tests/*.test.js`
3. 复制前端到 Capacitor：
   ```powershell
   Copy-Item src\* android\app\src\main\assets\public -Recurse -Force
   ```
   并对 `comfy.js` / `interrogate.js` / `app.js` 做 MD5 比对，确认复制成功
4. 三个文件无 BOM：`android/app/build.gradle`、`src/index.html`、所有 `src/js/*.js`
   （BOM 会让 Gradle 报 `Unexpected character: '?' @ line 1`）
5. `?v=` 计数等于 **8**，且没有上一版残留
6. 打包：`cd android; .\gradlew assembleRelease`（或 `assembleDebug`）
7. 解压 APK，`assets/public` 里逐个校验 **marker**，再看 `assets/public/index.html` 的 `?v=`
8. 验签名（见 [SIGNING.md](SIGNING.md) 第 2 节）
9. 覆盖 `exports/` 后 `HEAD` 核验 `Content-Length`（见 [SIGNING.md](SIGNING.md) 第 7 节）

### 包内验收 marker（解压后 `assets/public/` 下 grep）

| 文件 | marker | 对应版本 |
|---|---|---|
| `js/interrogate.js` | `输出被 max_tokens 截断` | v1.14 截断修复 |
| `js/interrogate.js` | `max_tokens: 8192` | v1.14 |
| `js/interrogate.js` | `TRIGGER-WORD / TAG LOCK` | v1.9 英文触发词锁 |
| `js/comfy.js` | `MOSS 分框模式严格隔离` | v1.7 |
| `js/app.js` | `flattenMossToText` | v1.7 模式切换拍平 |

---

## 5. Gradle JDK / 代理注意

JDK 17 过本地代理 `127.0.0.1:7890` 容易握手失败，`gradle.properties` 或命令行需加 TLSv1.2：

```powershell
$env:JAVA_HOME = 'D:\AndroidToolchain\jdk-17\jdk-17.0.21.1+2'
```

`apksigner` / `zipalign` 在 `D:\AndroidToolchain\android-sdk\build-tools\34.0.0\`。

---

## 6. 版本号所有权（防止多会话撞车）

本目录被多条 AI 线同时改过。规则：

- 动手前**先读当前值**，再加一，**不要凭记忆写死数字**
- 读到的值与上次自己写入的不一致 → 别人改过，**暂停打包**，先看文件时间戳确认对方改了什么
- 一条线一次只推进一格，不跳号
- 独立推进 `versionCode` 与 `?v=` 之外，**`versionName` 必须跟着走**
