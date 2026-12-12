# MOSS Studio Mobile · 双管线对照（PIPELINE.md）

> 本项目同时支持 **MOSS** 与 **Anima** 两条出图管线，两者节点结构不兼容，误配就是 `HTTP 400 node_errors`。
> 本文按「管线 × 参数」列清每处差异，改 `comfy.js` / `app.js` 前对着查。
> 源码位置：`src/js/comfy.js`（建图主逻辑，43.9 KB）、`src/js/png_parser.js`（PNG 解析，33.3 KB）。

---

## 1. 一眼对照表

| 维度 | MOSS 管线 | Anima 管线 |
|---|---|---|
| 识别条件 | 默认；或 `unet_name` 不含 `anima` | `params.pipeline === 'anima'` **或** `unet_name` 匹配 `/anima/i` |
| `CLIPLoader.type` | `moss_image` | `lumina2` |
| 默认 CLIP 文件 | `qwen3.5_9b_w4a8_gptq.safetensors` | `qwen_3_06b_base.safetensors` |
| 默认 VAE | `flux2-vae.safetensors` | `qwen_image_vae.safetensors` |
| Latent 节点 | `EmptyFlux2LatentImage` | `EmptyLatentImage` |
| `ModelSamplingAuraFlow` | **必须挂** | **绝不挂** |
| 加速 LoRA | `moss_image_sft_8steps_dmd_lora` / `heal_8step_turbo` | `anima-turbo-8step.safetensors` |
| 默认步数 | 开 DMD 时 8，否则 20 | 开 Turbo 时 8，否则 25 |
| 默认 CFG | 开 DMD 时 1.0，否则 3.5 | 开 Turbo 时 1.0，否则 3.0 |
| MOSS 画风后缀 | 保留 | **必须过滤** |

> 上表数值均来自 `comfy.js` 实测代码（第 523–653 行区间），不是推测。

---

## 2. 建图分支的实际代码路径

`comfy.js` 里三处关键判断：

```js
// ① 管线判定（第 523 行）
const isAnima = params.pipeline === 'anima' ||
                (params.unet_name && /anima/i.test(params.unet_name));

// ② 反向兜底：声称 moss 但底模是 anima → 强制按 anima 建图（第 544 行）
if (pipeline === 'moss' && params.unet_name && /anima/i.test(params.unet_name)) {
  // 切 pipeline
}

// ③ clip_type 兜底（第 579–584 行）
if (pipeline === 'anima') {
  if (!clipType || clipType === 'moss_image') clipType = 'lumina2';
} else {
  clipType = 'moss_image';
}
```

**关键点**：`unet_name` 里出现 `anima` 会**覆盖**用户选择的管线。所以导入一张 Anima 图后手动切回 MOSS，如果不换底模，仍然会被判成 Anima。

---

## 3. Latent 节点差异

```js
const latentClass = (pipeline === 'moss' && c.hasFlux2Latent !== false)
  ? 'EmptyFlux2LatentImage'
  : 'EmptyLatentImage';
```

- MOSS 需要 `EmptyFlux2LatentImage`（Flux2 VAE 的 16 通道 latent）
- Anima 走标准 `EmptyLatentImage`
- `c.hasFlux2Latent` 是**远端节点存在性探测**结果（`checkRemoteNodeTypes`），若 5050 没装该节点会降级到 `EmptyLatentImage`——但这在 MOSS 下会导致尺寸/latent 通道不匹配，属于故障态，不是正常路径

---

## 4. AuraFlow 采样偏移

```js
if (pipeline === 'moss') {
  const auraId = addNode('ModelSamplingAuraFlow', auraInputs);
  // 接在 MODEL 链上
}
```

- **仅 MOSS**。Anima 加了会破坏采样，出图发灰/崩坏
- 前端对应：`app.js` `syncPipelineUi` 在 Anima 下自动**隐藏 Aura Shift 控件**

---

## 5. 加速 LoRA 严格隔离

```js
// 判定加速 LoRA 属于哪条管线（第 601 行）
const isMossAccel = /\bmoss\b|moss_image|heal_8step_turbo/i.test(dmdLoraName);

// 允许挂载的条件（第 604–605 行）
(pipeline === 'moss'  && !isAnimaAccel) ||
(pipeline === 'anima' && !isMossAccel)
```

铁律：

- **MOSS 绝不挂 Anima Turbo** — `anima-turbo-8step.safetensors` 在 MOSS 底模上会把画面烧掉
- **Anima 绝不挂 MOSS DMD / Heal Turbo** — `moss_image_sft_8steps_dmd_lora` 在 Anima 上等于没加速还毁质感
- 前端对应：
  - `app.js` `filterAccelLorasForPipe` — 按管线过滤加速 LoRA 下拉
  - `app.js` `syncPipelineUi` — Anima 下开关文案变「8步 Anima Turbo 加速」，自动设 `8步 / CFG 1.0 / er_sde`；关掉恢复 `25步 / CFG 3.0`
- 去重：v1.22 加了「加速 LoRA 去重防重复挂载」——同一文件被基础 LoRA 列表和加速开关同时引用时只挂一次

---

## 6. MOSS 画风后缀必须过滤

```js
// 第 526 行
if (isAnima && /@(wetgloss|glossywet|fineglam|painterly cine|softglow_anime)|\bmuqiu\b/i.test(styleTail)) {
  // 清空 styleTail
}
```

会被过滤的词：

- `@wetgloss`
- `@glossywet`
- `@fineglam`
- `@painterly cine`
- `@softglow_anime`
- `muqiu`

原因：这些是 MOSS 专用画风触发词，Anima 不认，留着只会污染画面。

触发时机：
- 导入非 MOSS PNG
- 手动切到 `anima` 管线
- 切管线时 `flattenMossToText` 会把分框内容拍平进文本框（v1.7 起的隔离机制）

---

## 7. 二阶段放大（Hires Fix）—— 两管线通用

v1.19 加入，`comfy.js` `buildWorkflowGraph` 在 `hires_enabled` 为真时自动插入：

```
LatentUpscaleBy → 第二段 KSampler → VAEDecode
```

UI 控件（`src/index.html` 高级设置）：

| 控件 | 默认值 | 说明 |
|---|---|---|
| `#chk-hires` | 关 | 二阶段放大开关 |
| `#inp-hires-scale` | `1.3` | 放大倍数 |
| `#inp-hires-steps` | `10` | 二段步数 |
| `#inp-hires-denoise` | `0.45` | 二段 denoise |
| `#sel-hires-sampler` | — | 支持 `er_sde` 等 |
| `#sel-hires-method` | `nearest-exact` | 插值方式 |

PNG 解析侧：`png_parser.js` 识别 `LatentUpscaleBy` + 二段 `KSampler`（判定条件 `denoise < 0.99`）回填 `result.hires`。

---

## 8. 1:1 原图直跑（Exact Replay）—— 与管线无关

v1.20 加入。要点：

- `png_parser.js` 保留原图完整 `raw_graph` 与 `raw_graph_meta`（节点类型列表、主/副采样器 ID、正/负编码节点 ID、Latent/Save 节点 ID）
- `comfy.js` `checkRemoteNodeTypes` — 在线核对 5050 节点完整性
- `comfy.js` `buildExactReplayGraph` — 深拷贝原图，按 5050 路径重映射模型，**原样保留**全部节点/连线/权重/二段放大/自定义节点
- 仅在用户改动提示词 / 种子 / 宽高 / 步数时覆写对应节点
- `PreviewImage` 自动升格为 `SaveImage`
- **叠加 LoRA 会自动退出 1:1 直跑**（v1.22）

---

## 9. 常见错配症状速查

| 症状 | 最可能的原因 | 修法 |
|---|---|---|
| `HTTP 400`，`node_errors` 指向 `CLIPLoader.type` | 管线与 `clip_type` 不匹配 | 检查 `lumina2` / `moss_image` |
| 出图发灰、对比度极低 | Anima 管线误挂了 `ModelSamplingAuraFlow` | 确认 `pipeline` 判定正确 |
| 出图糊、细节全丢 | MOSS 底模挂了 Anima Turbo，或反之 | `filterAccelLorasForPipe` 是否生效 |
| 画面出现奇怪湿亮/塑料质感 | Anima 管线残留了 MOSS 后缀 | 检查 `@wetgloss` / `muqiu` 是否被过滤 |
| 步数/CFG 明显不对 | 加速开关没同步管线默认值 | `syncPipelineUi` 是否触发 |
| 尺寸奇怪、构图被裁 | MOSS 走了 `EmptyLatentImage` 而非 `EmptyFlux2LatentImage` | 5050 是否装了 `EmptyFlux2LatentImage` |
| 提示词改了但画面没变 | `?v=` 没升，WebView 跑旧缓存 | 8 处 `?v=` 全量递增 |

---

## 10. 改这块代码前的检查清单

1. 先读 `comfy.js` 第 515–660 行完整建图段落，不要凭印象改
2. 改了 `buildWorkflowGraph` → 必须跑 `npm test`，现有 4 组单测覆盖：
   - Anima 拦截 MOSS DMD
   - Anima 挂载 `anima-turbo-8step`
   - MOSS 拦截 Anima Turbo
   - 完整 PNG 解析 + 1:1 原图直跑
3. 改了管线判定逻辑 → 同步检查 `app.js` 的 `syncPipelineUi` / `filterAccelLorasForPipe`
4. 改了后缀过滤 → 同步检查 `flattenMossToText` 是否会造成重复后缀
5. 收尾前重跑索引（见 `AGENTS.md`）
