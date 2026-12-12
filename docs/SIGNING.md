# MOSS Studio Mobile · 签名与安装排查（SIGNING.md）

> 本文只讲一件事：**怎么签、怎么验、装不上怎么查**。
> 签名搞错的代价不是"重打一次包"，而是**用户被迫卸载 → `localStorage` + IndexedDB 全部清空 → 角色卡、画廊、提示词库、人设全没**。
> 相关源码：`android/app/build.gradle`、`android/moss-release.jks`。历史事故经过见 `AI_HANDOFF.md` 7.14。

---

## 1. 唯一证书（不要再新增第二把）

| 项 | 值 |
|---|---|
| 密钥库文件 | `android/moss-release.jks`（2248 字节） |
| `storeFile` | `file('../moss-release.jks')`（相对 `android/app/`） |
| `keyAlias` | `mosskey` |
| `storePassword` | `<密码>` |
| `keyPassword` | `<密码>` |
| DN | `CN=MOSS Studio Mobile, OU=Personal, O=MOSS, L=Local, ST=Local, C=CN` |
| 证书 SHA-256 | `e77acd8bd6d49a76b26b6b7955b97dc8b3fa6adf9f323a59cd58743f3b9c7d9c` |
| SHA-1 前缀 | `e77acd8b…7d9c` |

### build.gradle 现状（已核对）

```gradle
signingConfigs {
    release {
        storeFile file('../moss-release.jks')
        storePassword '<密码>'
        keyAlias 'mosskey'
        keyPassword '<密码>'
    }
}

buildTypes {
    debug {
        signingConfig signingConfigs.release   // ← 关键：debug 也挂 release 证书
    }
    release {
        minifyEnabled false
        signingConfig signingConfigs.release
        proguardFiles getDefaultProguardFile('proguard-android.txt'), 'proguard-rules.pro'
    }
}
```

**`debug` 必须挂 `signingConfigs.release`**。一旦 debug 包用了 Android 自动生成的调试钥匙（`%USERPROFILE%\.android\debug.keystore`），就会出现「装了 debug 包之后正式包装不上」，而卸载又清数据——这正是 v1.15 那次事故的起因。

---

## 2. 打包后必须验签名

```powershell
$env:JAVA_HOME = 'D:\AndroidToolchain\jdk-17\jdk-17.0.21.1+2'
& 'D:\AndroidToolchain\android-sdk\build-tools\34.0.0\apksigner.bat' verify `
  --verbose --print-certs exports\MOSS_Studio_Mobile.apk
```

要求：

- `Verifies` 通过
- `v1 scheme (JAR signing): true`
- `v2 scheme (APK Signature Scheme v2): true`
- `Signer #1 certificate SHA-256 digest` **必须等于** `e77acd8bd6d49a76b26b6b7955b97dc8b3fa6adf9f323a59cd58743f3b9c7d9c`

debug 包与 release 包两个都要打印，两值必须一致。

> 报 `JAVA_HOME is not set` 是环境问题，不是签名问题，先把 `$env:JAVA_HOME` 设上。

---

## 3. 手机上装不上时，按报错查表

| 手机上的报错 | 含义 | 处置 |
|---|---|---|
| 与已安装应用签名不同 / 应用未安装（签名冲突） | 手机上装的是另一把钥匙签的包 | 换另一个证书的包再试；两包都试过仍不行，才考虑卸载（**卸载前必须先导出配置**） |
| 应用未安装（版本降级） | 手机上 `versionCode` 比包里的更高 | 递增 `versionCode` 重新打包，不要试图降级 |
| 解析包错误 / 无法解析软件包 | 包损坏或下载不完整 | 核对 `HEAD` 返回的 `Content-Length` 与本地字节数是否完全一致，重新下载 |
| 已安装了该应用的新版本 / 版本相同 | `versionCode` 相等且签名相同 | 正常覆盖安装，或递增版本号 |

---

## 4. 绝对不要为了绕开签名冲突做的事

1. **不要改 `applicationId`** —— 那等于换了一个 App，用户数据一样读不到、一样丢。
2. **不要在没让用户导出配置的情况下建议卸载。**
   卸载前必须提醒用户先走：**工具页 → 「导出当前手机端配置 JSON」**（`web` 侧实现在 `src/js/app.js`，按钮在 `src/index.html`）。
   更完整的是 v1.18 加入的「全量备份（含画廊图片缓存）」，见 `AI_HANDOFF.md` 9.2。
3. **不要用新的 keystore 重新签正式包** —— 会立刻造成全量用户签名冲突。

---

## 5. 双证书分发的历史背景（仅存量设备需要）

v1.15 之前，debug 包用调试钥匙、release 包用 `moss-release.jks`，于是产生了两个内容相同、只有证书不同的产物：

| 文件 | 证书 | 用途 |
|---|---|---|
| `MOSS_Studio_Mobile.apk` | Android Debug（`CN=Android Debug`，SHA-1 `13d3fdfc…796f`） | 覆盖手机上已装的 **debug 包** |
| `MOSS_Studio_Mobile_release.apk` | `moss-release.jks`（`CN=MOSS Studio Mobile`，SHA-1 `e77acd8b…7d9c`） | 覆盖手机上已装的**正式包** |

**v1.15 之后 `build.gradle` 已经把 debug 也挂到 release 证书**，新打包不再产生这种分裂。
但手机上那个**已经装好的 debug 包无法就地改证书**，只能用「Debug 证书版」去顶替它（同证书 + `versionCode` 更高 = 直接覆盖，数据不动）。所以短期内两个 apk 都要保留。

---

## 6. 用调试证书重签一个现成包（应急）

只用于顶替已经装了 debug 包的老设备，**不要用它产出给新用户的包**。

```powershell
# 1. 剥掉原签名块（META-INF 下 .RSA / .DSA / .EC / .SF / MANIFEST.MF）
# 2. 对齐
zipalign -f -p 4 in.apk out-aligned.apk
# 3. 用调试钥匙重签
apksigner sign --ks %USERPROFILE%\.android\debug.keystore --ks-pass pass:android `
  --key-pass pass:android --ks-key-alias androiddebugkey `
  --v1-signing-enabled true --v2-signing-enabled true out-aligned.apk
```

注意：重签会**丢掉 v3 签名方案**（只剩 v1 + v2），在 Android 7.0+ 上完全可用；但不要指望它保留原包的 v3 密钥轮换能力。

---

## 7. 覆盖 `exports/` 之后的必做核验

`exports/MOSS_Studio_Mobile.apk` 被下载服务 `apk_download_server.py`（8791 端口）直接读取，覆盖后必须确认服务拿到的是完整包：

```powershell
# 本地字节数
(Get-Item exports\MOSS_Studio_Mobile.apk).Length

# 服务端 Content-Length 必须与上面完全一致
(Invoke-WebRequest -Method Head http://192.168.1.50:8791/MOSS_Studio_Mobile.apk).Headers['Content-Length']
```

不一致 = 用户会下到半包（表现就是「解析包错误」）。

下载地址：

- 局域网首页 `http://192.168.1.50:8791/`（列出两个包的文件名、大小、SHA-256、适用场景）
- 直链 `/MOSS_Studio_Mobile.apk`、`/MOSS_Studio_Mobile_release.apk`
- Tailscale `http://100.x.y.z:8791/`

---

## 8. 当前产物（写入时间 2026-12-09 20:33）

| 文件 | 磁盘字节 | SHA-256 |
|---|---|---|
| `exports/MOSS_Studio_Mobile.apk` | 3,111,397 | `7CBFD525E92CF25E9B3BD67FC0F12091FDF176CE46F02BC44F038DA0FB4CDDB0` |
| `exports/MOSS_Studio_Mobile_release.apk` | 3,114,245 | `F73573403B51040543F2148CA94A9DF0D74E9FC7DC13A5F2D8EC7B4337B0476B` |

均为 `versionCode 22` / `versionName 1.22` / `?v=35`，`minSdk 22` / `targetSdk 34`。
