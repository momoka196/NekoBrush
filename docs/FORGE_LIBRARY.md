# FORGE_LIBRARY · 手机端词库（Tab 4）技术说明

> 数据来源：猫猫工作台 v1.2.6 内置 `src/renderer/data/promptForgeData.json`（771.5 KB）
> 落地：`src/data/forge/`，共 7 个 JSON，总量 823,353 字节 / gzip 后 244,712 字节
> 加载：按需 `fetch`，首次进入 Tab 4 才拉标签分包；NSFW 分包要勾选才拉

---

## 1. 文件与字段

| 文件 | 字节 | 顶层 | 每条结构 |
| :--- | ---: | :--- | :--- |
| `forge_tags.json` | 130,285 | `{v, groups[21], tags[2267]}` | `[en, zh, pinyin, groupId]` |
| `forge_tags_nsfw.json` | 26,811 | `{v, groups[4], tags[475]}` | 同上 |
| `forge_chars.json` | 252,459 | `{v, items[1401]}` | `[enName, zhName, work, type, appearanceTags, pinyin]` |
| `forge_presets.json` | 49,543 | `{v, items[302]}` | `{id,name,cat,desc,isNsfw,tags}` |
| `forge_templates.json` | 256,201 | `{v, items[106]}` | `{id,name,cat,ratio,format,desc,tags,isNsfw,author}` |
| `forge_templates_nsfw.json` | 100,456 | `{v, items[59]}` | 同上 |
| `chars_local.json` | 6,691 | 数组 | `{id,name,cat,trigger,noOutfit,chip[],prompt}` |

`format` 只有两种：`structured`（分段长文，140 套）与 `tags`（逗号串，25 套）。

## 2. 分类口径（重要）

桌面截图里的数字是**非 NSFW 口径**：

| 桌面显示 | 实际全量 |
| :--- | :--- |
| 标签 2267 | 2742（+475 NSFW） |
| 模板 106 | 165（+59 NSFW） |
| 角色 1401 | 1401（无 NSFW 拆分） |
| 预设 302 | 302（无 NSFW 拆分） |

标签 21 个非 NSFW 分类：style 130、artist 106、composition 81、camera 51、lighting 86、base 60、body 62、pose 152、expression 112、hair 126、face 106、clothing 202、accessory 75、environment 180、weather 67、props 197、negative 119、extra 65、text 129、moss 88、monster 73。

## 3. 模块接口（`window.MossForge`）

```js
MossForge.init()                   // 绑定搜索/分段/NSFW 开关，加载标签分包
MossForge.onShow()                 // 首次切到 Tab 4 时懒初始化
MossForge.pushText(text, label, which)  // which: 省略=提示词框，'summary'=MOSS 描述框
```

内部关键函数：

- `getJSON(name)` — `FILES` 映射短名 → 文件名，带 in-flight 去重与 `force-cache`。
- `targetEl(which)` — `summary` 走 `#inp-moss-summary`，否则 `#inp-raw-prompt`。
- `alreadyIn(val, tag)` — 逗号/换行切分后整词比对，避免重复追加。
- `rank(r, q)` — 搜索结果排序：英文精确 0 → 英文前缀 1 → 英文含 2 → 中文前缀 3 → 其他 4。
- `tagMatches(row, q)` — 英文 / 中文 / 拼音码（`全拼|首字母`，`|` 分隔多段）三向匹配。
- `saveAsCard(c)` — 写 `MossStorage.loadCharacters()/saveCharacters()`，重名或同 id 直接跳过，成功后调 `global.MOSS_APP_REFRESH_CHARS()` 刷新角色条。

## 4. 渲染策略（移动端）

- 首屏 `PAGE_SIZE = 120`，底部「加载更多（还有 N 条）」递增。
- 标签一键追加，不做多选叠权（桌面端的 Shift+1.2 加权在手机上删掉了）。
- `structured` 模板一律写入 MOSS 描述框，防止几千字长文塞进 tag 框。
- 分类 chip 横向滚动，`-webkit-overflow-scrolling: touch`。

## 4.1 转成自然语言 / 智能推负向

这两个按钮的逻辑从桌面引擎 `src/core/promptForgeEngine.ts` 原样移植，不是重写：

| 桌面函数 | 手机端 | 规则数据 |
| :--- | :--- | :--- |
| `buildMossNaturalCaption()` | `MossForgeOps.naturalCaption(tagText, catIndex, templateId)` | 无（纯分类拼句） |
| `generateSmartNegative()` | `MossForgeOps.smartNegative(posText, catIndex, full)` | `data/forge/neg_rules.js` |

`neg_rules.js`（6,103 字节）用括号配平从 TS 里提取 `NEG_RULES / NEG_HUMAN / NEG_CORE / NEG_COMPOSE / NEG_TEXT / NEG_LIGHT / NEG_QUALITY / STYLE_GUARDS / NEG_BY_CAT / NEG_EXTRA`，保留 `...spread` 依赖顺序，以 `const` 声明后再挂 `window.MOSS_FORGE_NEG`。

按钮行为：

- **✏ 转成自然语言**：读 `#inp-raw-prompt` → 生成英文自然语言句 → **写入 `#inp-moss-summary`**（MOSS 描述框），不覆盖 tag 框。
- **↩ 智能推负向**：读 `#inp-raw-prompt` → 推导负向 → **写入 `#inp-negative`**；按住 Shift（桌面）/ 长按按钮传 `full=true` 走全量版。

实测（`1girl, solo, backlighting, outdoors, day, smile, ponytail, blonde hair, full body`）：

- 负向基础 80 条、全量 110 条；`1girl→1boy+male`、`solo→multiple girls/2girls`、`day→night`、`outdoors→indoors` 全部命中；正向词零泄露。
- 自然语言：`A detailed anime illustration of a girl with ponytail, blonde hair, smile, in outdoors, day, backlighting, solo, full body.`
- `STYLE_GUARDS` 会在检测到对应画风时压掉冲突负向（比如指定画风时不再推 `lowres` 类）。

### 4.2 结果面板（手机端必要）

桌面是两个窗格并排，手机上做不到——生成结果写进「生图」页的负向框 / MOSS 描述框后，用户站在词库页什么都看不见。所以词库页加了 `#forge-result` 结果面板：

- 点任一按钮 → 面板在列表上方展开，`scrollIntoView` 滚到可见位置
- 标题带状态：`智能推负向 · 共 79 条，已写入负向框` / `自然语言草稿 · 已写入 MOSS 描述框`
- 正文 `readonly` textarea，可长按选中
- 两个动作：`复制`（clipboard API，失败回落 `execCommand`）、`再填入输入框`（重写到 `RESULT_TARGET`）
- `✕` 关闭

`RESULT_TARGET` 记住上一次写入目标（`inp-negative` / `inp-moss-summary` / `inp-raw-prompt`），「再填入」不会填错框。

### 4.3 模板 / 预设的落点（v1.41 修正）

早期版本把 `structured` 长文模板直接写进 MOSS 描述框，用户在提示词框看不到变化，误判为「没加进去」。现在统一为：

| 点击对象 | 默认落点 | 结果面板 | 附加按钮 |
| :--- | :--- | :--- | :--- |
| 标签 | `#inp-raw-prompt` 追加 | — | — |
| 角色 | `#inp-raw-prompt` 追加外貌串 | — | — |
| 预设 | `#inp-raw-prompt` 追加 | 展开（看全文） | — |
| 模板 `tags` 格式 | `#inp-raw-prompt` 追加 | 展开 | — |
| 模板 `structured` 格式 | `#inp-raw-prompt` 追加 | 展开（812 字级别） | `填入 MOSS 描述框` |

实测 `F-1 白侧栏档案照 · 海边日光`：点击前 `#inp-raw-prompt` 为 0 字，点击后 812 字，面板标题 `长文模板 16:9 · 版面志·F式`，`填入 MOSS 描述框` 按钮出现并把同样内容写进 `#inp-moss-summary`（先清空再写，避免叠加两份）。

长文模板本身是给 Krea2 / Flux2 / Qwen-Image 的版面式描述，MOSS 8 步 DMD 吃 tag 串更合适——所以按钮给了，默认不强推。

## 5. 维护

重新从桌面端导出：

```powershell
# 1. 换掉源文件后重新分包（脚本逻辑见 AI_HANDOFF.md 7.13）
# 2. 数据变了必须同步递增：
#    - index.html 里全部 ?v=N（当前 38）
#    - android/app/build.gradle 的 versionCode / versionName
# 3. 校验：node --check src/js/forge.js
```

禁止把 `default_config.json` 与词库混放：词库只读、可覆盖更新；`default_config.json` 用户可改。

## 6. 已知边界

- 拼音码是「整串全拼 + 首字母」，不是逐字切分，所以 `fll` 这类跨字缩写可能搜不到（桌面端同样如此）。
- 角色库 1401 条无缩略图，只有文字，首屏只渲染 120 条。
- NSFW 分包勾选后会追加到当前列表末尾，不重排。
