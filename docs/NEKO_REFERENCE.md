# 参考项目亮点拆解：neko-workbench（NEKO_REFERENCE.md）

> 对照对象：[`Tears357/neko-workbench`](https://github.com/Tears357/neko-workbench)（v1.2.6，Electron + React + TypeScript）
> 本项目：MOSS Studio Mobile（Capacitor + WebView + 原生 JS）
> **两者技术栈完全不同，不搬代码，只搬设计决策。**
>
> 本文所有结论来自实际读源码（`src/core/`、`src/main/`、`src/shared/types.ts`、`package.json`），
> 未读全的模块已标注「未细读」。每节末尾给出「MOSS_Mobile 能借鉴什么 / 不适合借鉴什么」。

---

## 0. 先分清：哪些能搬，哪些搬不了

| 类别 | 能否搬 | 说明 |
|---|---|---|
| **架构思路**（通用图反射、schema 驱动、能力探测、配方格式） | ✅ 能搬 | 与语言/框架无关，改成 JS 逻辑即可 |
| **错误信息组织**（节点 id + 类型 + 异常类 + 最后一帧） | ✅ 能搬 | 纯字符串拼装 |
| **配方 / 预设的抽象层次** | ✅ 能搬 | 已被本项目「收藏 LoRA 组合」部分实现，可升级为可分享格式 |
| **Electron 专有机制**（`neko-media://` 协议、主进程代理 `/view`、tray、asar） | ❌ 搬不了 | Android 侧走 `CapacitorHttp` + 本地 Blob，模型不同 |
| **MCP 服务端** | ❌ 不适合 | 手机 App 没有常驻服务进程 |

---

## 1. 最大亮点：**万能工作流反射**（`src/core/workflowCompiler.ts`，97 KB）

### 它做了什么

这是整个项目体量最大的文件，几乎占了核心逻辑的一半。它的目标只有一个：

> **任何一份 ComfyUI UI 工作流 JSON 丢进来，都能被解析成一组「可调控件」，而不需要为每个工作流单独写一套模板。**

我把它产出的控件形态从源码里归纳出来，共 7 种 `kind`：

| kind | 含义 | 典型节点 |
|---|---|---|
| `prompt` | 正/负向提示词全文 | `CLIPTextEncode`（带 `isNegative` 标记） |
| `dimensions` | 宽 / 高 / batch | `EmptyLatentImage` |
| `model` | 底模 / CLIP / VAE 文件名 + 类型 | `UNETLoader` `CLIPLoader` `VAELoader` |
| `sampler` | seed / steps / cfg / sampler / scheduler / denoise | `KSampler`（多个时带 `passLabel` 如「一采 · 基础生成」） |
| `save_prefix` | 输出文件名前缀 | `SaveImage` |
| `lora_single` | 单条 LoRA 名 + 权重 | `LoraLoaderModelOnly` |
| `dynamic_node` | **未知节点**，按 schema 自动展开成字段列表 | 任意（`VAEDecodeTiled` `DetailerForEach` `UltralyticsDetectorProvider` …） |

`dynamic_node` 是这套设计的核心逃生口：遇到不认识的节点，不报错、不丢弃，而是读它的 `input.required` **自动生成一组可编辑字段**，并带上 `min` / `max` / `step` / `options`。

实测效果（我用它解析过真实工作流）：一份 30 KB 的 MOSS 2K 工作流，解析出 **28 个控件**，其中 9 个 LoRA、2 个 KSampler、4 个 `dynamic_node`、1 组维度、2 条提示词，`missingModels: []`。

### MOSS_Mobile 能借鉴什么

本项目现在走的是两条路：
- `png_parser.js`（33 KB）解析 PNG 元数据 → 得到 `raw_graph`
- `comfy.js` `buildWorkflowGraph` → **手写**拼 MOSS / Anima 节点图
- `comfy.js` `buildExactReplayGraph` → 原样复刻 `raw_graph`

缺口在于：**用户手动改图时没有中间层**。想加「让用户在手机上调二段放大的 tile_size」，得改前端 + 改 `buildWorkflowGraph`。

借鉴 `workflowCompiler` 的思路，可以加一层 `buildControlManifest(apiGraph)`：

```js
// 目标：输入 = API 格式节点图，输出 = 控件列表
// 前端根据 kind 渲染不同控件，不再为每个节点写死 UI
{
  controls: [
    { kind: 'sampler', nodeId: '26', seed, steps, cfg, denoise, passLabel: '一采' },
    { kind: 'dynamic_node', nodeId: '28', nodeType: 'VAEDecodeTiled',
      fields: [{ name: 'tile_size', value: 512, min: 64, max: 4096, step: 32 }, ...] },
  ]
}
```

好处：以后 5050 上新节点，手机端**不改代码也能调**。

代价：`workflowCompiler.ts` 97 KB 不是白写的——通用解析的复杂度很高（要处理 `widgets_values` 与 `inputs` 双轨、节点连线还原、子图展开）。移动端如果只做「轻量调参」而不是「完整工作流编辑器」，可以只实现 `prompt / dimensions / sampler / lora_single / dynamic_node` 五种，砍掉 60% 复杂度。

---

## 2. 次大亮点：**schema 驱动的节点输入构建**（`src/core/localInterrogator.ts`）

### 它做了什么

这个文件解决的是「不同人有不同反推节点，怎么都支持」的问题。两个关键函数：

```ts
// ① 白名单探测：运行时问 ComfyUI 你装了哪些节点
function detectLocalInterrogators(objectInfo) {
  const found = [];
  if (objectInfo["AILab_QwenVL_GGUF"]) { found.push({ id:'qwen_vl_gguf', ... }) }
  if (objectInfo["PixAITaggerPlus"])   { found.push({ id:'pixai_tagger_plus', ... }) }
  if (objectInfo["WD14TaggerPlus"])    { found.push({ id:'wd14_tagger_plus', ... }) }
  // ...
  return found;
}

// ② 按 schema 自动生成节点输入，不硬编码任何参数
function buildDefaultsFromSchema(nodeType, objectInfo) {
  const required = objectInfo?.[nodeType]?.input?.required;
  for (const [name, rawSpec] of Object.entries(required)) {
    if (Array.isArray(rawSpec[0])) {
      inputs[name] = meta.default ?? rawSpec[0][0];      // COMBO：取第一项或默认
    } else if (rawSpec[0] === 'IMAGE' || 'MASK' || 'VIDEO') {
      continue;                                            // 图像输入留空，稍后接线
    } else {
      inputs[name] = meta.default ?? (typeof meta.min === 'number' ? meta.min : ...);
    }
  }
  return inputs;
}
```

还有 `findTextSinkNode()`：按优先级 `PreviewAny → ShowText|pysssss → easy showAnything → Display Any (rgthree)` 找第一个存在的文本输出节点，兜底 `PreviewAny`。

**关键在于它「承认现实」**：每个人装的插件不一样，所以不假设，先问再适配。

### 它的局限（我实测踩到）

白名单是**写死的六个节点名**，你的插件不在名单里就是「未检测到运行中的反推节点」——哪怕你装了功能更强的同类节点。这不是 bug，是设计取舍：**只支持自己验证过的那几种**。

同样的取舍也出现在 `buildInterrogateApiPrompt()`：只对 `supportsCustomPrompt: true` 的节点塞 `custom_prompt`，且强制 `keep_model_loaded = false`（每次反推重载模型）。

### MOSS_Mobile 能借鉴什么

本项目现在**硬编码管线识别**：

```js
// comfy.js 第 523 行 —— 靠模型名里有没有 "anima" 猜
const isAnima = params.pipeline === 'anima' ||
                (params.unet_name && /anima/i.test(params.unet_name));
```

这个判断很脆：
- 换个命名风格的 Anima 模型就失效
- 无法区分「MOSS SFT」和「MOSS base」和「MOSS heal」
- 用户导入了第三条管线（比如未来的 Krea2）得改代码

借鉴 schema 驱动的思路，可以改成**读 `object_info` 再判定**：

```js
// 从 5050 拉 /object_info，看 CLIPLoader 的 type 选项里有没有 'moss_image' / 'lumina2'
// 看 UNETLoader 的 unet_name 列表里每个文件属于哪条管线
// 看有没有 ModelSamplingAuraFlow / EmptyFlux2LatentImage（决定 MOSS 能否完整建图）
```

`comfy.js` 里其实已经有 `checkRemoteNodeTypes`（v1.20 加的），思路对，但只用在了 1:1 直跑上，没用在管线判定上。**把它复用过来判定管线**，就同时解决了「命名不规范」和「第三条管线」两个问题。

---

## 3. 亮点：错误信息的组织方式（`src/core/comfyClient.ts`）

### 它做了什么

ComfyUI 的 `execution_error` 事件原始结构很啰嗦：`node_id` / `node_type` / `exception_type` / `exception_message` / `traceback[]`。它压成一行：

```ts
const nodeTag  = `[节点 #${d.node_id} ${d.node_type}] `;
const excType  = `${d.exception_type}: `;
const lastFrame = tbArr[tbArr.length - 1].replace(/\s+/g, ' ').slice(0, 180);
const fullError = `${nodeTag}${excType}${msg} (${lastFrame})`;
```

产出形如：

```
[节点 #24 CLIPTextEncode] torch.OutOfMemoryError: Allocation on device (File ".../leager/w4a8_int8.py", line 533, in _dequant_int4_grouped_to_int8 values = codebook)
```

**一行里同时有：哪个节点、什么异常、哪一行。** 用户在队列卡片上直接读得懂。

### MOSS_Mobile 能借鉴什么

本项目已经在透传 `node_errors`（v1.20 的「防 400 保护」），但可以直接升级成同样的格式。现在用户看到的是 ComfyUI 原始 JSON 片段，需要自己找 `node_id`。

改动很小，在 `comfy.js` 提交失败的分支里加一个 `formatNodeError(err)` 即可，收益是**排障时间从「贴 JSON 给我看」降到「一眼看出是 LoRA 没挂上」**。

---

## 4. 亮点：配方（Recipe）作为一种可分享的一等公民

### 它做了什么

`recipeStore.ts`（16 KB）+ `recipeHallService.ts`（**86 KB**）+ `RecipesView.tsx`（48 KB）。

「配方」= 一份自包含的 JSON：提示词 + LoRA 组合与权重 + 采样参数 + 底模/CLIP/VAE + 标签。三个能力：

1. **本地沉淀**：调出满意效果，`save_lora_recipe` 存成配方
2. **配方馆**：从仓库/API 拉别人分享的配方（`recipeHallRepo` / `recipeHallApiUrl` / `recipeHallToken` 三个配置项）
3. **一键复用**：选中配方 → 自动填充工作台全部参数

配套的还有 `userPresetStore`（用户预设）、`presetCoverStore`（预设封面）、`builtinPresetStore`（内置预设）——**预设被拆成四个 store**，各管一件事。

### MOSS_Mobile 现状对比

本项目有「收藏 LoRA 组合」（`src/data/default_config.json` 20 KB，内置 6 套 + 用户自定义），以及 v1.22 加的独立「LoRA 组合」快捷卡。

**差距在「可分享性」**：本项目的组合是存在 `localStorage` 里的私有结构，换台手机要靠「导出配置 JSON」整包搬。而配方的设计是**单条可复制粘贴**——一个配方就是一段 JSON，发微信发过去就能用。

### 能借鉴什么

把现有「收藏组合」的 schema 升级成自包含 + 带版本号：

```json
{
  "schema": "moss-recipe/1",
  "name": "杨 · 教室午后",
  "base": { "unet": "moss_image_sft_int8_convrot", "clip": "qwen3.5_9b_w4a8_gptq", "clip_type": "moss_image", "vae": "flux2-vae" },
  "loras": [ { "name": "jpflim_style_step2500", "model": 0.35, "clip": 0 } ],
  "sampler": { "steps": 8, "cfg": 1.0, "sampler": "euler", "scheduler": "sgm_uniform" },
  "prompt_prefix": "jpflim, anime illustration, ...",
  "tags": ["教室", "午后", "MOSS"]
}
```

不做配方馆（移动端没这个必要），但**单条配方可分享**这件事成本很低、收益很高。

---

## 5. 亮点：把「未知」当成常态设计（多处）

这个项目反复出现的模式是：**不假设环境，先探测再决定**。

| 位置 | 做法 |
|---|---|
| `comfyManager.attachIfRunning()` | 扫 8188–8195 全部端口，哪个活着连哪个 |
| `localInterrogator.detectLocalInterrogators` | 白名单探测反推节点 |
| `findTextSinkNode` | 四种文本输出节点按优先级兜底 |
| `workflowCompiler` `dynamic_node` | 未知节点自动展开字段 |
| `detectSupportedCliFlags()` | 读 `cli_args.py` 才知道 ComfyUI 支不支持某个启动参数 |
| `resolvePythonInDir()` | 依次试 `.venv` / `python_embeded` / `python` / `venv` |

### MOSS_Mobile 能借鉴什么

本项目的 `remapModelsToRemote()`（v1.20）已经是这个思路（按别名或文件名映射到 5050 已有模型，跳过缺失项）。可以把「探测」再往前推一步：

- 打包时**不**假设 5050 有 `anima-turbo-8step.safetensors`，而是启动时探测
- 画幅快捷条的「⚡ 极速抽卡 448×592」可以改成根据 5050 显存动态推荐（`nvidia-smi` 已有 `ssh_node.py` ← 那是桌面端的）

---

## 6. 亮点：base model 自动分类（`src/core/baseModelClassifier.ts`，6.9 KB）

按文件名 / 元数据推测一个 `.safetensors` 属于哪个底模家族（SDXL / Anima / MOSS / Pony…）。

**为什么值得注意**：这正是本项目 `isAnima` 判断需要的能力。手机上做不到读 safetensors 头（文件在 5050），但可以把**规则表**搬过来：

```js
// 现在：/anima/i.test(unet_name)  —— 一条正则
// 升级：查表 + 正则兜底
const BASE_MODEL_RULES = [
  { family: 'anima', match: /anima/i },
  { family: 'moss',  match: /moss/i },
  { family: 'sdxl',  match: /sdxl|pony|illustrious/i },
];
```

neko-workbench 的配置里甚至有个 `baseModelRules: BaseModelRule[]` 字段——**规则可配置**，用户自己能加。本项目可以直接抄这个设计：`default_config.json` 里加一段规则表。

---

## 7. 亮点：离线资源随包分发

`package.json` 的 `extraResources` 里：

```json
{ "from": "build/builtin-workflows", "to": "builtin-workflows" },
{ "from": "build/civitai-catalog.json.gz", "to": "civitai-catalog.json.gz" }   // 4.9 MB
```

一个 4.9 MB 的 Civitai 模型目录随包发。好处：**没网也能搜模型、能按 hash 反查底模归属**。

### MOSS_Mobile 能借鉴什么

本项目 apk 只有 3.1 MB，塞 4.9 MB 目录会让体积翻倍——**不建议全搬**。

但可以搬一个**极小子集**：只保留「5050 上那几十个模型」的 `{filename → base_model, trigger_words}` 映射，几 KB 而已。作用：
- 导入外部 PNG 时，`remapModelsToRemote()` 不用靠文件名模糊匹配
- 显示 LoRA 触发词（`AI_HANDOFF` 7.3 提到过「从 safetensors 头元数据实测得来」的触发词，那些数据目前只在文档里，没进代码）

---

## 8. 亮点：MCP 服务端 + 一键接入各种 AI 客户端（**本项目不适合搬**）

### 它做了什么

`src/main/mcpServer.ts`（84 KB）在 `127.0.0.1:18188/mcp` 暴露 15 个工具（`workbench_status` / `comfy_control` / `list_presets` / `inspect_workflow` / `generate_image` / `interrogate_image` / `list_loras_and_recipes` / `ui_push_state` …），HTTP streamable 与 stdio 双模。

`mcpClientInstaller.ts`（14 KB）能**一键给各种 AI 客户端写配置**：Claude Code CLI（`~/.claude.json`）、Cursor（`~/.cursor/mcp.json`）、Claude Desktop、DSH（`cordis.patch.yml`），写之前自动备份原配置。

### 为什么不适合 MOSS_Mobile

手机 App 没有常驻服务进程，Capacitor 也没有「后台监听端口」这种能力（Android 会杀）。硬做只能做出一个「必须前台开着才有用」的半成品。

**但反过来有价值**：如果哪天想「在电脑上用 AI 指挥手机出图」，方向不是手机跑 MCP，而是**桌面端 MOSS_Studio 跑 MCP，手机端作为渲染终端**。这属于跨项目设计，记在这里备查。

---

## 9. 亮点：UI 细节里的小设计

| 设计 | 位置 | 说明 |
|---|---|---|
| `objectInfoCache` 按 `host:port` 缓存 | `comfyClient.ts` | 换后端主机时不会命中旧缓存（这是我打的补丁，原版只按 `port` 缓存，切远程会串数据） |
| `neko-media://` 自定义协议代理 `/view` | `index.ts` | 带 `Range` 头转发，大图能拖动预览；绕开 CORS |
| 预设带 `family` / `badge` / `source` | `types.ts` | 内置 K2 预设和用户 MOSS 预设能共存一个列表，靠字段区分 |
| 双通道更新提示 | `appUpdater.ts` | — |
| 隐私保险库 | `privacyHelper.ts` | `maskMode` / `autoMaskR18Outputs` / `nsfwModelIds` |
| 扩展包 `manifest.json` | `addonLoader.ts` | 工作流 / 配方 / LoRA 目录可打包成「扩展包」丢进去 |

### MOSS_Mobile 能借鉴什么

**预设的字段设计**值得直接搬。本项目预设结构现在是：

```json
{ "id": "...", "name": "...", "loras": [...] }
```

加上 `family`（moss/anima）、`builtin`（true/false）、`badge`（显示用短标签）、`cover`（缩略图 key），前端筛选就能做「只看 Anima」而不用靠名字匹配。

---

## 10. 优先级建议

按「收益 ÷ 成本」排：

| 优先级 | 借鉴项 | 预估改动 | 收益 |
|---|---|---|---|
| **P0** | 错误信息格式（`[节点 #X TYPE] ExcType: msg (last frame)`） | `comfy.js` 加 ~20 行 | 排障时间大幅下降 |
| **P0** | base model 规则表（替代 `/anima/i` 单正则） | `comfy.js` + `default_config.json` | 解决管线误判，为第三条管线铺路 |
| **P1** | 配方自包含格式（`schema` + 版本号 + 单条可分享） | `storage.js` + `app.js` 导出/导入 | 收藏组合真正可迁移 |
| **P1** | 预设加 `family` / `builtin` / `badge` 字段 | `default_config.json` + 前端筛选 | UI 筛选不再靠名字 |
| **P2** | 能力探测扩展（LoRA 是否存在先问 5050） | `comfy.js` 复用 `checkRemoteNodeTypes` | 打包不再假设模型名 |
| **P2** | 离线小目录（`filename → base_model + trigger`） | 几 KB json | 导入不靠模糊匹配 |
| **P3** | 通用图反射（`buildControlManifest`） | 新增 ~300–800 行 | 用户可调任意节点，但工作量大 |
| **不适合** | MCP 服务端 / `neko-media://` / tray / asar | — | 平台机制不通用 |

---

## 11. 一句话总结

neko-workbench 最值钱的地方不是功能多，而是**它把「不确定性」当第一性原理**：

> 工作流可能是任意图 → 写通用反射，遇到不认识的节点就按 schema 展开；
> 用户可能装任意插件 → 先探测再适配，找不到就明确说「未检测到」；
> ComfyUI 版本可能不支持某参数 → 读源码里的 `cli_args.py` 再决定加不加。

本项目（MOSS_Mobile）现在对 5050 的假设偏多：假设它装了 `anima-turbo`、假设模型名带 `anima`、假设节点齐全。**把假设换成探测**，是这次拆解里最可迁移的一条。

---

> 📌 本次新增文档未改动任何 `src/` 代码。按 `AGENTS.md` 铁律，本次新增 `*.md` 后需重跑 `ctx_index`
> （`label=MOSS_Mobile_project`，`path=<项目目录>`，
> `glob=*.{md,json,py,js,html,css}`，`maxFiles` **必须 40**）。
