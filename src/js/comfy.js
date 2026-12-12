(function (global) {
  'use strict';

  const DEFAULT_SAMPLERS = ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_sde', 'res_multistep', 'uni_pc'];
  const DEFAULT_SCHEDULERS = ['simple', 'normal', 'karras', 'beta', 'sgm_uniform', 'ddim_uniform'];

  function normalizeUrl(url) {
    return String(url || 'http://192.168.1.100:8188').trim().replace(/\/+$/, '');
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs || 15000);
    try {
      const opts = Object.assign({}, options || {}, { signal: controller.signal });
      return await fetch(url, opts);
    } finally {
      clearTimeout(timer);
    }
  }

  const BASE_MODEL_RULES = [
    { family: 'anima', match: /anima/i },
    { family: 'moss', match: /\bmoss\b|moss_image|flux2/i },
    { family: 'sdxl', match: /sdxl|pony|illustrious|noobai/i }
  ];

  function classifyBaseModel(unetName, customRules) {
    const raw = String(unetName || '').trim();
    if (!raw) return 'moss';
    const rules = Array.isArray(customRules) && customRules.length ? customRules : BASE_MODEL_RULES;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!r || !r.family || !r.match) continue;
      if (r.match instanceof RegExp) {
        if (r.match.test(raw)) return r.family;
      } else if (typeof r.match === 'string') {
        try {
          if (new RegExp(r.match, 'i').test(raw)) return r.family;
        } catch (_) {
          if (raw.toLowerCase().includes(r.match.toLowerCase())) return r.family;
        }
      }
    }
    return 'moss';
  }

  function formatNodeError(nodeId, nodeType, excType, excMessage, traceback) {
    const tagParts = [];
    if (nodeId !== undefined && nodeId !== null && String(nodeId).trim() !== '') {
      tagParts.push('#' + String(nodeId).trim());
    }
    if (nodeType) tagParts.push(String(nodeType).trim());
    const prefix = tagParts.length ? `[节点 ${tagParts.join(' ')}] ` : '';
    const exc = excType ? (String(excType).trim() + ': ') : '';
    const msg = String(excMessage || '').replace(/\s+/g, ' ').trim();
    let tail = '';
    if (Array.isArray(traceback) && traceback.length) {
      const last = String(traceback[traceback.length - 1] || '').replace(/\s+/g, ' ').trim();
      if (last) tail = ' (' + last.slice(0, 160) + ')';
    }
    return (prefix + exc + msg + tail).trim() || '节点运行出错';
  }

  function parseComfy400Error(status, rawText) {
    let msg = 'HTTP ' + status;
    try {
      const data = JSON.parse(rawText);
      const parts = [];
      if (data.error) {
        if (typeof data.error === 'string') parts.push(data.error);
        else {
          const baseErr = [data.error.type, data.error.message, data.error.details].filter(Boolean).join(': ');
          if (baseErr) parts.push(baseErr);
        }
      }
      if (data.node_errors && typeof data.node_errors === 'object') {
        Object.keys(data.node_errors).forEach(nid => {
          const ne = data.node_errors[nid];
          const ct = (ne && ne.class_type) || '';
          const errs = (ne && Array.isArray(ne.errors)) ? ne.errors : [];
          errs.forEach(er => {
            const detail = [er.message, er.details].filter(Boolean).join(': ');
            if (detail) parts.push(formatNodeError(nid, ct, '', detail, null));
          });
        });
      }
      if (parts.length) return 'HTTP ' + status + ': ' + parts.join(' | ');
    } catch (_) {
      // fallback to raw text
    }
    if (rawText) msg += ': ' + rawText.slice(0, 300);
    return msg;
  }

  let _proxyModePromise = null;
  let _tunnelUrl = '';
  let _tunnelKey = '';

  function setTunnelConfig(tunnelUrl, tunnelKey) {
    _tunnelUrl = tunnelUrl ? normalizeUrl(tunnelUrl) : '';
    _tunnelKey = String(tunnelKey || '').trim();
  }

  function isNativeCapacitor() {
    return Boolean(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  function ensureProxyMode() {
    if (isNativeCapacitor()) return Promise.resolve(false);
    if (_proxyModePromise) return _proxyModePromise;
    _proxyModePromise = fetch('/__preview_proxy_ok__', { cache: 'no-store' })
      .then(r => r.ok)
      .catch(() => false);
    return _proxyModePromise;
  }

  async function buildRequestTarget(baseUrl, pathAndQuery) {
    const base = normalizeUrl(baseUrl);
    const useProxy = await ensureProxyMode();
    const shouldSendKey = Boolean(_tunnelKey && _tunnelUrl && base === _tunnelUrl);
    if (useProxy) {
      const headers = { 'X-Comfy-Target': base };
      if (shouldSendKey) headers['X-Moss-Key'] = _tunnelKey;
      return {
        url: '/__comfy_proxy__' + pathAndQuery,
        headers
      };
    }
    return {
      url: base + pathAndQuery,
      headers: shouldSendKey ? { 'X-Moss-Key': _tunnelKey } : {}
    };
  }

  function safeParseJson(rawText, context) {
    const text = String(rawText == null ? '' : rawText);
    if (!text.trim()) {
      throw new Error((context || '响应') + '返回空内容，无法解析 JSON');
    }
    try {
      return JSON.parse(text);
    } catch (_) {
      const preview = text.replace(/\s+/g, ' ').trim().slice(0, 120);
      throw new Error((context || '响应') + '返回非 JSON 内容: ' + (preview || '(empty)'));
    }
  }

  function isFatalPollError(err) {
    const msg = String((err && err.message) || '');
    return /HTTP\s+(401|403|404)\b/.test(msg);
  }

  async function getJson(baseUrl, pathAndQuery, timeoutMs) {
    const target = await buildRequestTarget(baseUrl, pathAndQuery);
    const resp = await fetchWithTimeout(target.url, { method: 'GET', headers: target.headers }, timeoutMs || 10000);
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(parseComfy400Error(resp.status, text));
    }
    return safeParseJson(text, 'GET ' + pathAndQuery);
  }

  async function postJson(baseUrl, pathAndQuery, payload, timeoutMs) {
    const target = await buildRequestTarget(baseUrl, pathAndQuery);
    const resp = await fetchWithTimeout(
      target.url,
      {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, target.headers),
        body: JSON.stringify(payload)
      },
      timeoutMs || 20000
    );
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(parseComfy400Error(resp.status, text));
    }
    if (!text || !text.trim()) return {};
    try {
      return JSON.parse(text);
    } catch (_) {
      return { raw: text };
    }
  }

  async function interruptCurrent(baseUrl) {
    const base = normalizeUrl(baseUrl);
    return await postJson(base, '/interrupt', {}, 8000);
  }

  async function clearRemoteQueue(baseUrl, deleteIds) {
    const base = normalizeUrl(baseUrl);
    const payload = Array.isArray(deleteIds) && deleteIds.length
      ? { delete: deleteIds }
      : { clear: true };
    return await postJson(base, '/queue', payload, 8000);
  }

  function extractChoiceList(nodeInfo, field) {
    try {
      const input = nodeInfo && nodeInfo.input;
      if (!input) return [];
      const spec = (input.required && input.required[field]) || (input.optional && input.optional[field]);
      if (Array.isArray(spec) && spec.length > 0) { 
        const first = spec[0];
        if (Array.isArray(first)) return first.map(String);
        if (first && typeof first === 'object' && Array.isArray(first.options)) {
          return first.options.map(String);
        }
      }
    } catch (_) {
      // ignore
    }
    return [];
  }

  function hasNodeInput(nodeInfo, field) {
    const input = nodeInfo && nodeInfo.input;
    if (!input) return false;
    return Boolean((input.required && input.required[field]) || (input.optional && input.optional[field]));
  }

  async function checkStatus(baseUrl, timeoutMs) {
    const base = normalizeUrl(baseUrl);
    const t = Number(timeoutMs) || 6000;
    try {
      const [statsRes, queueRes] = await Promise.allSettled([
        getJson(base, '/system_stats', t),
        getJson(base, '/queue', t)
      ]);
      if (statsRes.status !== 'fulfilled') {
        throw statsRes.reason || new Error('连接超时');
      }
      const stats = statsRes.value || {};
      const dev = Array.isArray(stats.devices) && stats.devices[0] ? stats.devices[0] : {};
      const vramTotal = dev.vram_total ? (dev.vram_total / (1024 ** 3)) : 0;
      const vramFree = dev.vram_free ? (dev.vram_free / (1024 ** 3)) : 0;
      const vramUsed = Math.max(0, vramTotal - vramFree);
      const q = queueRes.status === 'fulfilled' ? (queueRes.value || {}) : {};
      return {
        online: true,
        deviceName: dev.name || 'ComfyUI GPU',
        vramTotal: Number(vramTotal.toFixed(1)),
        vramUsed: Number(vramUsed.toFixed(1)),
        vramFree: Number(vramFree.toFixed(1)),
        queueRunning: Array.isArray(q.queue_running) ? q.queue_running.length : 0,
        queuePending: Array.isArray(q.queue_pending) ? q.queue_pending.length : 0,
        error: ''
      };
    } catch (e) {
      return {
        online: false,
        deviceName: '',
        vramTotal: 0,
        vramUsed: 0,
        vramFree: 0,
        queueRunning: 0,
        queuePending: 0,
        error: e && e.message ? e.message : '无法连接 5050'
      };
    }
  }

  async function probeRouteLatency(baseUrl, timeoutMs) {
    const t0 = Date.now();
    const res = await checkStatus(baseUrl, timeoutMs || 4500);
    return Object.assign({}, res, {
      url: normalizeUrl(baseUrl),
      latencyMs: Date.now() - t0
    });
  }

  async function fetchRemoteModels(baseUrl) {
    const base = normalizeUrl(baseUrl);
    const nodes = [
      'UNETLoader',
      'CLIPLoader',
      'VAELoader',
      'LoraLoader',
      'CheckpointLoaderSimple',
      'KSampler',
      'ModelSamplingAuraFlow',
      'EmptyFlux2LatentImage'
    ];
    const results = await Promise.allSettled(
      nodes.map(n => getJson(base, '/object_info/' + encodeURIComponent(n), 10000))
    );
    const map = {};
    nodes.forEach((n, idx) => {
      if (results[idx].status === 'fulfilled' && results[idx].value && results[idx].value[n]) {
        map[n] = results[idx].value[n];
      }
    });

    const samplers = extractChoiceList(map.KSampler, 'sampler_name');
    const schedulers = extractChoiceList(map.KSampler, 'scheduler');
    const loras = extractChoiceList(map.LoraLoader, 'lora_name');
    const clipTypes = extractChoiceList(map.CLIPLoader, 'type');

    return {
      synced: Object.keys(map).length > 0,
      unets: extractChoiceList(map.UNETLoader, 'unet_name'),
      clips: extractChoiceList(map.CLIPLoader, 'clip_name'),
      clip_types: clipTypes,
      vaes: extractChoiceList(map.VAELoader, 'vae_name'),
      loras,
      checkpoints: extractChoiceList(map.CheckpointLoaderSimple, 'ckpt_name'),
      samplers: samplers.length ? samplers : DEFAULT_SAMPLERS,
      schedulers: schedulers.length ? schedulers : DEFAULT_SCHEDULERS,
      hasAuraFlowSampling: hasNodeInput(map.ModelSamplingAuraFlow, 'sampling'),
      hasFlux2Latent: Boolean(map.EmptyFlux2LatentImage),
      capabilities: {
        hasAnimaTurbo: loras.some(n => /anima.*(turbo|8step|dmd|fast)/i.test(n)),
        hasMossDmd: loras.some(n => /moss.*dmd|dmd.*moss|heal_8step_turbo/i.test(n)),
        supportsMossClip: clipTypes.includes('moss_image'),
        supportsLumina2Clip: clipTypes.includes('lumina2')
      }
    };
  }

  function basename(p) {
    return String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
  }

  function findBestMatch(target, list, kind) {
    if (!target || !Array.isArray(list) || !list.length) return '';
    const raw = String(target).trim();
    const low = raw.toLowerCase();
    const base = basename(raw);

    // 1. Exact match
    const exact = list.find(x => x === raw);
    if (exact) return exact;
    // 2. Case-insensitive match
    const ci = list.find(x => x.toLowerCase() === low);
    if (ci) return ci;
    // 3. Basename match
    const bn = list.find(x => basename(x) === base);
    if (bn) return bn;
    // 3b. Extension-less stem match (e.g. LoraManager names without .safetensors)
    const stripExt = s => String(s || '').replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, '');
    const stem = stripExt(base);
    if (stem) {
      const stHit = list.find(x => stripExt(basename(x)) === stem);
      if (stHit) return stHit;
    }

    // 4. Known MOSS aliases
    if (kind === 'unet') {
      if (/moss.*sft/i.test(base)) {
        const hit = list.find(x => /moss.*sft/i.test(x));
        if (hit) return hit;
      }
      if (/moss.*base/i.test(base)) {
        const hit = list.find(x => /moss.*base/i.test(x));
        if (hit) return hit;
      }
      if (/moss.*heal/i.test(base)) {
        const hit = list.find(x => /moss.*heal/i.test(x));
        if (hit) return hit;
      }
    } else if (kind === 'clip') {
      if (/qwen.*3\.5.*9b|moss.*clip/i.test(base)) {
        const hit = list.find(x => /qwen.*3\.5.*9b/i.test(x));
        if (hit) return hit;
      }
    } else if (kind === 'vae') {
      if (/moss.*vae|flux2.*vae|ae\.safetensors/i.test(base)) {
        const hit = list.find(x => /flux2-vae/i.test(x));
        if (hit) return hit;
      }
    } else if (kind === 'lora' && /dmd/i.test(base)) {
      if (/sft/i.test(base)) {
        const hit = list.find(x => /sft.*dmd|dmd.*sft/i.test(x));
        if (hit) return hit;
      }
      if (/base/i.test(base)) {
        const hit = list.find(x => /base.*dmd|dmd.*base/i.test(x));
        if (hit) return hit;
      }
    }

    // 5. 归一化宽松匹配：去掉目录、扩展名、版本号与通用噪音词后互相包含
    //    例：Masterpiece → moss-masterpieces-moss-timestep
    //        小挽昼 ZZZ   → MOSS-Image\小挽昼moss
    //        @nyalia      → Nyalia_moss_v1_lokr
    if (kind === 'lora' || kind === 'unet' || kind === 'clip' || kind === 'vae' || kind === 'dmd') {
      const loose = findLooseMatch(raw, list);
      if (loose) return loose;
    }
    return '';
  }

  // 归一化：小写、去扩展名、去目录、拆词、去噪音词与纯版本号
  const LOOSE_NOISE = new Set([
    'moss', 'lora', 'lokr', 'lycoris', 'loha', 'locon', 'dora', 'safetensors',
    'sft', 'model', 'v', 'ver', 'version', 'final', 'last', 'new', 'old',
    'timestep', 'embedding', 'slider', 'noise', 'offset', 'plugin', '插件', '加速'
  ]);

  function looseTokens(name) {
    const s = String(name || '')
      .replace(/\\/g, '/')
      .split('/').pop()
      .replace(/\.(safetensors|ckpt|pt|pth|bin)$/i, '')
      .toLowerCase();
    // 中英混合：先按非字母数字切，中文整体保留（中文词不可再拆）
    const parts = s.split(/[^a-z0-9\u4e00-\u9fa5]+/).filter(Boolean);
    const out = [];
    parts.forEach((p) => {
      if (/^\d+([._]\d+)*$/.test(p)) return;          // 纯版本数字丢弃
      if (LOOSE_NOISE.has(p)) return;                  // 噪音词丢弃
      // 中文单字也要留（「足」这类就是靠单字命中的）；英文至少 2 字符
      const hasCJK = /[\u4e00-\u9fa5]/.test(p);
      if (!hasCJK && p.length < 2) return;
      out.push(p);
    });
    // 处理粘连的复数与拼接（masterpieces → masterpiece）
    return out
      .map((p) => (/[\u4e00-\u9fa5]/.test(p) ? p : p.replace(/s$/, '').replace(/(v|ver)\d+$/, '')))
      .filter((p) => p && (/[\u4e00-\u9fa5]/.test(p) || p.length >= 2));
  }

  function findLooseMatch(target, list) {
    const tTok = looseTokens(target);
    if (!tTok.length) return '';
    const tJoin = tTok.join('');
    if (tJoin.length < 2) return '';

    let best = '';
    let bestScore = 0;
    list.forEach((cand) => {
      const cTok = looseTokens(cand);
      if (!cTok.length) return;
      const cJoin = cTok.join('');
      if (cJoin.length < 2) return;

      // 完全同构
      if (cJoin === tJoin) { if (1 > bestScore) { bestScore = 1; best = cand; } return; }

      // 双向包含：目标词全含在候选里，或候选词全含在目标里
      const tInC = tTok.every((t) => cJoin.includes(t));
      const cInT = cTok.every((c) => tJoin.includes(c));
      let score = 0;
      if (tInC && cInT) score = 0.95;
      else if (tInC) score = 0.85;
      else if (cInT) score = 0.75;
      else {
        // 交集比例（中文相当权重更高：一个中文字符就足够定性）
        const inter = tTok.filter((t) => cJoin.includes(t)).length;
        const cjkHit = tTok.some((t) => /[\u4e00-\u9fa5]/.test(t) && cJoin.includes(t));
        if (cjkHit) { if (0.9 > bestScore) { bestScore = 0.9; best = cand; } return; }
        const ratio = inter / Math.max(tTok.length, 1);
        if (ratio >= 0.6) score = 0.5 + ratio * 0.2;
      }
      if (score > bestScore) { bestScore = score; best = cand; }
    });
    return bestScore >= 0.7 ? best : '';
  }

  function remapModelsToRemote(parsed, remoteModels) {
    const rm = remoteModels || {};
    const hasRemote = Boolean(rm.synced);
    const missing = [];
    const mapped = {
      unet_name: '',
      ckpt_name: '',
      clip_name: '',
      vae_name: '',
      dmd_lora: '',
      loras: []
    };
    const status = {
      unet: null,
      ckpt: null,
      clip: null,
      vae: null,
      dmd: null,
      loras: []
    };

    function checkOne(val, list, kind, label) {
      if (!val) return { raw: '', matched: '', ok: true };
      if (!hasRemote) return { raw: val, matched: val, ok: true };
      const hit = findBestMatch(val, list, kind);
      if (hit) return { raw: val, matched: hit, ok: true };
      missing.push(label + ': ' + val);
      return { raw: val, matched: '', ok: false };
    }

    if (parsed.unet_name) {
      status.unet = checkOne(parsed.unet_name, rm.unets, 'unet', 'UNET');
      mapped.unet_name = status.unet.matched;
    }
    if (parsed.ckpt_name) {
      status.ckpt = checkOne(parsed.ckpt_name, rm.checkpoints, 'ckpt', 'Checkpoint');
      mapped.ckpt_name = status.ckpt.matched;
    }
    if (parsed.clip_name) {
      status.clip = checkOne(parsed.clip_name, rm.clips, 'clip', 'CLIP');
      mapped.clip_name = status.clip.matched;
    }
    if (parsed.vae_name) {
      status.vae = checkOne(parsed.vae_name, rm.vaes, 'vae', 'VAE');
      mapped.vae_name = status.vae.matched;
    }
    if (parsed.dmd_lora) {
      status.dmd = checkOne(parsed.dmd_lora, rm.loras, 'lora', 'DMD LoRA');
      mapped.dmd_lora = status.dmd.matched;
    }
    if (Array.isArray(parsed.loras)) {
      parsed.loras.forEach(l => {
        const st = checkOne(l.name, rm.loras, 'lora', 'LoRA');
        status.loras.push(Object.assign({}, l, st));
        if (st.ok && st.matched) {
          // 保留 0.0 权重（例如 Anima 画风 LoRA 常用 strength_clip = 0.0，不能用 || 1.0 覆盖）
          const sm = Number(l.strength_model);
          const hasSc = l.strength_clip !== undefined && l.strength_clip !== null && l.strength_clip !== '';
          const sc = hasSc ? Number(l.strength_clip) : sm;
          mapped.loras.push({
            name: st.matched,
            strength_model: Number.isFinite(sm) ? sm : 1.0,
            strength_clip: Number.isFinite(sc) ? sc : (Number.isFinite(sm) ? sm : 1.0),
            enabled: l.enabled !== false
          });
        }
      });
    }

    return { mapped, missing, status, hasRemote };
  }

  function buildPositivePrompt(params) {
    const charPrompt = String(params.character_prompt || '').trim();
    if (params.prompt_mode === 'moss') {
      let summary = String(params.moss_summary || '').trim();
      const rawItems = Array.isArray(params.moss_items) ? params.moss_items : [];
      const isCharLabel = (lbl) => /^(character|person|girl|boy|woman|man|subject|人物|角色)/i.test(String(lbl || '').trim());
      const items = [];
      let keptEmptyCharIdx = -1;
      rawItems.forEach(it => {
        if (!it || typeof it !== 'object') return;
        const label = String(it.label || 'character').trim() || 'character';
        const cap = String(it.caption || '').trim();
        const bbox = Array.isArray(it.bbox) && it.bbox.length === 4
          ? it.bbox.map(n => Number(n) || 0)
          : [-360, -320, 340, 320];
        if (!cap) {
          if (charPrompt && isCharLabel(label) && keptEmptyCharIdx < 0) {
            keptEmptyCharIdx = items.length;
            items.push({ label, bbox, caption: '' });
          }
          return;
        }
        items.push({ label, bbox, caption: cap });
      });
      if (charPrompt) {
        let targetIdx = items.findIndex(it => isCharLabel(it.label));
        if (targetIdx < 0 && keptEmptyCharIdx >= 0) targetIdx = keptEmptyCharIdx;
        if (targetIdx >= 0) {
          const curCap = String(items[targetIdx].caption || '').trim();
          items[targetIdx].caption = curCap ? (charPrompt + ', ' + curCap) : charPrompt;
        } else {
          items.unshift({ label: 'character', bbox: [-360, -320, 340, 320], caption: charPrompt });
        }
      }
      // MOSS 分框模式严格隔离：永不读取普通文本框（raw_prompt）。
      // 分框内容清空后若还回退去读文本框，就会出现「清了分框、提交却带着旧文本框内容」。
      if (!summary && !items.length) return '';
      const obj = {
        summary: { canvas: 'single', caption: summary },
        items,
        bbox_coord_space: 'abs_centralized',
        bbox_format: 'yxyx'
      };
      let text = JSON.stringify(obj);
      const suffix = String(params.moss_suffix || '').trim();
      if (suffix) {
        text += suffix.startsWith(',') ? suffix : (', ' + suffix);
      }
      return text;
    }

    const raw = String(params.raw_prompt || '').trim();
    const isAnima = params.pipeline === 'anima' || classifyBaseModel(params.unet_name) === 'anima';
    // 普通文本模式带上收藏的画风后缀；但如果当前跑的是 Anima 底模且后缀是 MOSS 专用触发词，绝不混入
    let styleTail = String(params.moss_suffix || '').trim();
    if (isAnima && /@(wetgloss|glossywet|fineglam|painterly cine|softglow_anime)|\bmuqiu\b/i.test(styleTail)) {
      styleTail = '';
    }
    let out = charPrompt && raw ? (charPrompt + ', ' + raw) : (charPrompt || raw);
    if (styleTail) {
      out = out ? (out.replace(/[,\s]+$/, '') + ', ' + styleTail) : styleTail;
    }
    return out;
  }

  function randomSeed() {
    return Math.floor(Math.random() * 9007199254740990) + 1;
  }

  function buildWorkflowGraph(params, caps) {
    const c = caps || {};
    // 若用户选了 Anima 底模但忘了切管线，强制按 anima 管线建图，防止串进 MOSS 模板
    let pipeline = params.pipeline || 'moss';
    if (pipeline === 'moss' && classifyBaseModel(params.unet_name) === 'anima') {
      pipeline = 'anima';
    }
    const w = Math.max(64, Math.round((Number(params.width) || 896) / 16) * 16);
    const h = Math.max(64, Math.round((Number(params.height) || 1184) / 16) * 16);
    const seed = (Number(params.seed) >= 0) ? Math.floor(Number(params.seed)) : randomSeed();
    const steps = Math.max(1, Math.floor(Number(params.steps) || (pipeline === 'moss' && params.dmd_enabled ? 8 : 20)));
    const cfg = Math.max(0.5, Number(params.cfg) || (pipeline === 'moss' && params.dmd_enabled ? 1.0 : 3.5));
    const sampler_name = params.sampler_name || 'euler';
    const scheduler = params.scheduler || 'simple';
    const positiveText = buildPositivePrompt(Object.assign({}, params, { pipeline }));
    const negativeText = String(params.negative_prompt || '').trim();

    const graph = {};
    let nextId = 1;
    const addNode = (class_type, inputs) => {
      const id = String(nextId++);
      graph[id] = { class_type, inputs };
      return id;
    };

    let modelRef;
    let clipRef;
    let vaeRef;

    if (pipeline === 'checkpoint') {
      const ckptId = addNode('CheckpointLoaderSimple', { ckpt_name: params.ckpt_name || params.unet_name });
      modelRef = [ckptId, 0];
      clipRef = [ckptId, 1];
      vaeRef = [ckptId, 2];
    } else {
      const unetId = addNode('UNETLoader', {
        unet_name: params.unet_name,
        weight_dtype: params.weight_dtype || 'default'
      });
      // Anima 兜底：若 clip_type 留空或仍是残留的 moss_image，自动切到 lumina2
      let clipType = String(params.clip_type || '').trim();
      if (pipeline === 'anima') {
        if (!clipType || clipType === 'moss_image') clipType = 'lumina2';
      } else if (!clipType) {
        clipType = 'moss_image';
      }
      const clipId = addNode('CLIPLoader', {
        clip_name: params.clip_name || (pipeline === 'anima' ? 'qwen_3_06b_base.safetensors' : 'qwen3.5_9b_w4a8_gptq.safetensors'),
        type: clipType,
        device: 'default'
      });
      const vaeId = addNode('VAELoader', {
        vae_name: params.vae_name || (pipeline === 'anima' ? 'qwen_image_vae.safetensors' : 'flux2-vae.safetensors')
      });
      modelRef = [unetId, 0];
      clipRef = [clipId, 0];
      vaeRef = [vaeId, 0];
    }

    // 加速 LoRA：MOSS 只允许挂载 MOSS DMD/Heal Turbo，Anima 只允许挂载 Anima Turbo（严格隔离防互串）
    const dmdLoraName = String(params.dmd_lora || '').trim();
    const isMossAccel = /\bmoss\b|moss_image|heal_8step_turbo/i.test(dmdLoraName);
    const isAnimaAccel = /anima/i.test(dmdLoraName) && !/moss[-_ ]?anima[-_ ]?style/i.test(dmdLoraName);
    const allowAccel = Boolean(params.dmd_enabled && dmdLoraName) && (
      (pipeline === 'moss' && !isAnimaAccel) ||
      (pipeline === 'anima' && !isMossAccel)
    );
    if (allowAccel) {
      const dmdStr = Number(params.dmd_strength ?? 1.0);
      const dmdId = addNode('LoraLoader', {
        model: modelRef,
        clip: clipRef,
        lora_name: dmdLoraName,
        strength_model: dmdStr,
        strength_clip: dmdStr
      });
      modelRef = [dmdId, 0];
      clipRef = [dmdId, 1];
    }

    // Active LoRAs（严格保留 0.0 strength_clip）
    const loras = Array.isArray(params.loras) ? params.loras : [];
    loras.forEach(l => {
      if (!l || l.enabled === false || !l.name) return;
      const sm = Number(l.strength_model);
      const hasSc = l.strength_clip !== undefined && l.strength_clip !== null && l.strength_clip !== '';
      const sc = hasSc ? Number(l.strength_clip) : sm;
      const loraId = addNode('LoraLoader', {
        model: modelRef,
        clip: clipRef,
        lora_name: l.name,
        strength_model: Number.isFinite(sm) ? sm : 1.0,
        strength_clip: Number.isFinite(sc) ? sc : (Number.isFinite(sm) ? sm : 1.0)
      });
      modelRef = [loraId, 0];
      clipRef = [loraId, 1];
    });

    // AuraFlow sampling for MOSS
    if (pipeline === 'moss') {
      const auraInputs = {
        model: modelRef,
        shift: Number(params.aura_shift ?? 3.0)
      };
      if (c.hasAuraFlowSampling) auraInputs.sampling = 'flow';
      const auraId = addNode('ModelSamplingAuraFlow', auraInputs);
      modelRef = [auraId, 0];
    }

    const posId = addNode('CLIPTextEncode', { text: positiveText, clip: clipRef });
    const negId = addNode('CLIPTextEncode', { text: negativeText, clip: clipRef });

    const latentClass = (pipeline === 'moss' && c.hasFlux2Latent !== false)
      ? 'EmptyFlux2LatentImage'
      : 'EmptyLatentImage';
    const latentId = addNode(latentClass, { width: w, height: h, batch_size: 1 });

    const samplerId = addNode('KSampler', {
      model: modelRef,
      positive: [posId, 0],
      negative: [negId, 0],
      latent_image: [latentId, 0],
      seed,
      steps,
      cfg,
      sampler_name,
      scheduler,
      denoise: 1.0
    });

    let finalLatentRef = [samplerId, 0];
    if (params.hires_enabled) {
      const scaleBy = Math.max(1.05, Math.min(2.5, Number(params.hires_scale) || 1.3));
      const upId = addNode('LatentUpscaleBy', {
        samples: [samplerId, 0],
        upscale_method: params.hires_method || 'nearest-exact',
        scale_by: scaleBy
      });
      const hSteps = Math.max(1, Math.floor(Number(params.hires_steps) || 10));
      const hCfgNum = Number(params.hires_cfg);
      const hCfg = Number.isFinite(hCfgNum) && hCfgNum >= 0.5 ? hCfgNum : cfg;
      const hDenoise = Math.max(0.05, Math.min(1.0, Number(params.hires_denoise) || 0.45));
      const hiresId = addNode('KSampler', {
        model: modelRef,
        positive: [posId, 0],
        negative: [negId, 0],
        latent_image: [upId, 0],
        seed,
        steps: hSteps,
        cfg: hCfg,
        sampler_name: params.hires_sampler || sampler_name,
        scheduler: params.hires_scheduler || scheduler,
        denoise: hDenoise
      });
      finalLatentRef = [hiresId, 0];
    }

    const decodeId = addNode('VAEDecode', {
      samples: finalLatentRef,
      vae: vaeRef
    });

    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    addNode('SaveImage', {
      images: [decodeId, 0],
      filename_prefix: 'moss_mobile_' + stamp
    });

    return { graph, seed, positiveText, width: w, height: h, steps, cfg };
  }

  async function checkRemoteNodeTypes(baseUrl, classTypes) {
    const base = normalizeUrl(baseUrl);
    const list = Array.from(new Set((Array.isArray(classTypes) ? classTypes : []).filter(Boolean)));
    if (!list.length) return { ok: true, checked: 0, missingNodes: [], supportedNodes: [] };
    const results = await Promise.allSettled(
      list.map(t => getJson(base, '/object_info/' + encodeURIComponent(t), 8000))
    );
    const missingNodes = [];
    const supportedNodes = [];
    list.forEach((t, idx) => {
      const r = results[idx];
      if (r.status === 'fulfilled' && r.value && r.value[t]) {
        supportedNodes.push(t);
      } else {
        missingNodes.push(t);
      }
    });
    return {
      ok: missingNodes.length === 0,
      checked: list.length,
      missingNodes,
      supportedNodes
    };
  }

  function buildExactReplayGraph(exactSpec, params, remoteModels) {
    if (!exactSpec || !exactSpec.graph || typeof exactSpec.graph !== 'object') {
      throw new Error('缺少原图工作流数据，无法 1:1 直跑');
    }
    const graph = JSON.parse(JSON.stringify(exactSpec.graph));
    const meta = exactSpec.meta || {};
    const rm = remoteModels || {};
    const hasRemote = Boolean(rm.synced);
    const p = params || {};

    const remapField = (inp, key, list, kind) => {
      if (!hasRemote || !inp || typeof inp[key] !== 'string' || !inp[key].trim()) return;
      const hit = findBestMatch(inp[key], list || [], kind);
      if (hit) inp[key] = hit;
    };

    // 1. 仅按 5050 实际路径重映射模型文件名，保持原图全部节点/连线/权重/自定义节点 100% 不变
    Object.keys(graph).forEach(id => {
      const node = graph[id];
      if (!node || typeof node !== 'object') return;
      const ct = String(node.class_type || '');
      const inp = node.inputs || {};
      if (ct === 'UNETLoader' || ct === 'DiffusionModelLoader') {
        remapField(inp, 'unet_name', rm.unets, 'unet');
      } else if (ct === 'CheckpointLoaderSimple' || ct === 'CheckpointLoader') {
        remapField(inp, 'ckpt_name', rm.checkpoints, 'ckpt');
      } else if (ct === 'CLIPLoader') {
        remapField(inp, 'clip_name', rm.clips, 'clip');
      } else if (ct === 'DualCLIPLoader' || ct === 'TripleCLIPLoader') {
        remapField(inp, 'clip_name1', rm.clips, 'clip');
        remapField(inp, 'clip_name2', rm.clips, 'clip');
        remapField(inp, 'clip_name3', rm.clips, 'clip');
      } else if (ct === 'VAELoader') {
        remapField(inp, 'vae_name', rm.vaes, 'vae');
      } else if (ct === 'LoraLoader' || ct === 'LoraLoaderModelOnly') {
        remapField(inp, 'lora_name', rm.loras, 'lora');
      } else if (ct.includes('Power Lora Loader')) {
        Object.keys(inp).forEach(k => {
          const v = inp[k];
          if (v && typeof v === 'object' && typeof v.lora === 'string' && v.lora.trim()) {
            const hit = hasRemote ? findBestMatch(v.lora, rm.loras || [], 'lora') : v.lora;
            if (hit) v.lora = hit;
          }
        });
      }
    });

    // 2. 种子：seed < 0 随机生成；>= 0 使用指定种子（支持多张批跑 seed+i）
    const seed = (Number(p.seed) >= 0) ? Math.floor(Number(p.seed)) : randomSeed();
    const origSeed = exactSpec.origSeed;
    const samplerIds = Array.isArray(meta.sampler_ids) && meta.sampler_ids.length
      ? meta.sampler_ids
      : Object.keys(graph).filter(id => {
        const ct = String((graph[id] && graph[id].class_type) || '');
        return ct.includes('KSampler') || ct.includes('SamplerCustom');
      });
    const primaryId = meta.primary_sampler_id || samplerIds[0] || '';

    samplerIds.forEach(sid => {
      const nd = graph[sid];
      if (!nd || !nd.inputs) return;
      const inp = nd.inputs;
      const isPrimary = String(sid) === String(primaryId);
      // 主采样器直接写 seed；二段采样器仅当 seed 发生变化或本来与主采样器同 seed 时同步更新
      if (isPrimary || Number(p.seed) < 0 || origSeed === null || origSeed === undefined || Number(inp.seed) === Number(origSeed) || Number(inp.noise_seed) === Number(origSeed)) {
        if (inp.seed !== undefined && !Array.isArray(inp.seed)) inp.seed = seed;
        if (inp.noise_seed !== undefined && !Array.isArray(inp.noise_seed)) inp.noise_seed = seed;
      }
      if (isPrimary) {
        const newSteps = Math.floor(Number(p.steps));
        if (Number.isFinite(newSteps) && newSteps >= 1 && newSteps !== Number(exactSpec.origSteps)) {
          if (inp.steps !== undefined && !Array.isArray(inp.steps)) inp.steps = newSteps;
        }
        const newCfg = Number(p.cfg);
        if (Number.isFinite(newCfg) && newCfg >= 0.5 && newCfg !== Number(exactSpec.origCfg)) {
          if (inp.cfg !== undefined && !Array.isArray(inp.cfg)) inp.cfg = newCfg;
        }
        if (p.sampler_name && p.sampler_name !== exactSpec.origSampler) {
          if (inp.sampler_name !== undefined && !Array.isArray(inp.sampler_name)) inp.sampler_name = p.sampler_name;
        }
        if (p.scheduler && p.scheduler !== exactSpec.origScheduler) {
          if (inp.scheduler !== undefined && !Array.isArray(inp.scheduler)) inp.scheduler = p.scheduler;
        }
      }
    });

    // 3. 宽高：仅当用户在工作台修改了宽高时覆写 Empty*LatentImage
    const w = Math.max(64, Math.round((Number(p.width) || Number(exactSpec.origWidth) || 896) / 16) * 16);
    const h = Math.max(64, Math.round((Number(p.height) || Number(exactSpec.origHeight) || 1184) / 16) * 16);
    if (w !== Number(exactSpec.origWidth) || h !== Number(exactSpec.origHeight)) {
      const latentIds = Array.isArray(meta.latent_node_ids) ? meta.latent_node_ids : [];
      latentIds.forEach(lid => {
        const nd = graph[lid];
        if (!nd || !nd.inputs) return;
        if (nd.inputs.width !== undefined && !Array.isArray(nd.inputs.width)) nd.inputs.width = w;
        if (nd.inputs.height !== undefined && !Array.isArray(nd.inputs.height)) nd.inputs.height = h;
      });
    }

    // 4. 正/负提示词：未修改时保留原图节点 100% 不动；若用户或 AI 修改过则精准替换编码节点文本
    const builtPositive = buildPositivePrompt(p);
    const origPos = String(exactSpec.origPositive || '').trim();
    const curPos = String(builtPositive || '').trim();
    if (curPos && curPos !== origPos && Array.isArray(meta.positive_encode_ids) && meta.positive_encode_ids.length) {
      const targetId = meta.positive_encode_ids[0];
      const nd = graph[targetId];
      if (nd && nd.inputs) {
        const ct = String(nd.class_type || '');
        if (ct.includes('MOSSImageLayoutPrompt') && nd.inputs.layout !== undefined) {
          nd.inputs.layout = curPos;
        } else if (nd.inputs.text !== undefined) {
          nd.inputs.text = curPos;
        } else if (nd.inputs.positive !== undefined) {
          nd.inputs.positive = curPos;
        }
      }
    }
    const origNeg = String(exactSpec.origNegative || '').trim();
    const curNeg = String(p.negative_prompt || '').trim();
    if (curNeg !== origNeg && Array.isArray(meta.negative_encode_ids) && meta.negative_encode_ids.length) {
      const targetId = meta.negative_encode_ids[0];
      const nd = graph[targetId];
      if (nd && nd.inputs) {
        if (nd.inputs.text !== undefined) nd.inputs.text = curNeg;
        else if (nd.inputs.negative !== undefined) nd.inputs.negative = curNeg;
      }
    }

    // 5. 确保至少有一个 SaveImage 节点供手机端稳定拉图（若有 PreviewImage 则升格为 SaveImage）
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    let hasSaveImage = false;
    Object.keys(graph).forEach(id => {
      const nd = graph[id];
      if (nd && nd.class_type === 'SaveImage') {
        hasSaveImage = true;
        if (nd.inputs) nd.inputs.filename_prefix = 'moss_mobile_exact_' + stamp;
      }
    });
    if (!hasSaveImage) {
      Object.keys(graph).forEach(id => {
        const nd = graph[id];
        if (!hasSaveImage && nd && nd.class_type === 'PreviewImage' && nd.inputs && nd.inputs.images) {
          nd.class_type = 'SaveImage';
          nd.inputs.filename_prefix = 'moss_mobile_exact_' + stamp;
          hasSaveImage = true;
        }
      });
    }

    const finalSteps = Number(p.steps) || Number(exactSpec.origSteps) || 20;
    const finalCfg = Number(p.cfg) || Number(exactSpec.origCfg) || 3.0;
    return {
      graph,
      seed,
      positiveText: curPos || origPos,
      width: w,
      height: h,
      steps: finalSteps,
      cfg: finalCfg,
      exactReplay: true
    };
  }

  async function submitPrompt(baseUrl, graph, clientId) {
    const base = normalizeUrl(baseUrl);
    const res = await postJson(base, '/prompt', {
      prompt: graph,
      client_id: clientId || ('moss_mobile_' + Date.now())
    }, 20000);
    if (!res || !res.prompt_id) {
      throw new Error('ComfyUI 未返回 prompt_id');
    }
    return res.prompt_id;
  }

  function extractImagesFromOutputs(outputs) {
    const images = [];
    const outObj = outputs && typeof outputs === 'object' ? outputs : {};
    Object.keys(outObj).forEach(nid => {
      const out = outObj[nid];
      if (!out) return;
      if (Array.isArray(out.images)) {
        out.images.forEach(img => { if (img && img.filename) images.push(img); });
      }
      if (Array.isArray(out.gifs)) {
        out.gifs.forEach(g => { if (g && g.filename) images.push(g); });
      }
      if (out.filename && typeof out.filename === 'string') {
        images.push({ filename: out.filename, subfolder: out.subfolder || '', type: out.type || 'output' });
      }
    });
    return images;
  }

  function extractHistoryError(status) {
    const msgs = status && Array.isArray(status.messages) ? status.messages : [];
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (Array.isArray(m) && m[0] === 'execution_error' && m[1]) {
        const info = m[1];
        const formatted = formatNodeError(
          info.node_id,
          info.node_type || '节点',
          info.exception_type || '',
          info.exception_message || '',
          info.traceback
        );
        if (formatted) return formatted;
      }
    }
    return msgs.length ? JSON.stringify(msgs).slice(0, 300) : '节点运行出错';
  }

  function buildWsUrl(baseUrl, clientId) {
    const base = normalizeUrl(baseUrl);
    if (!/^https?:\/\//i.test(base)) return '';
    const wsBase = base.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return wsBase + '/ws?clientId=' + encodeURIComponent(clientId || 'moss_mobile');
  }

  async function checkPromptOnce(baseUrl, promptId) {
    const base = normalizeUrl(baseUrl);
    const hist = await getJson(base, '/history/' + encodeURIComponent(promptId), 8000);
    const entry = hist && hist[promptId];
    if (!entry) {
      return { status: 'pending', images: [], error: '' };
    }
    const status = entry.status || {};
    if (status.status_str === 'error') {
      return { status: 'error', images: [], error: '远端执行失败: ' + extractHistoryError(status) };
    }
    const images = extractImagesFromOutputs(entry.outputs);
    const done = status.completed === true || status.status_str === 'success';
    if (images.length > 0 || done) {
      return { status: 'done', images, error: '', noImages: images.length === 0 };
    }
    return { status: 'running', images: [], error: '' };
  }

  async function waitForResult(baseUrl, promptId, onTick, isCancelledFn, options) {
    const base = normalizeUrl(baseUrl);
    const opts = options || {};
    const started = Date.now();
    const maxWaitMs = Number(opts.maxWaitMs) || (15 * 60 * 1000);
    const makeCancelErr = () => {
      const err = new Error('任务已取消');
      err.cancelled = true;
      return err;
    };

    let completedAt = 0;   // 首次看到 completed 的时间
    let lastImages = [];
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 10;
    const GRACE_MS = 12000; // completed 后再等这么久，等 outputs 里的 images 补齐
    let wsErrorMsg = '';
    let ws = null;

    if (opts.clientId && typeof WebSocket === 'function') {
      try {
        const useProxy = await ensureProxyMode();
        const wsUrl = useProxy ? '' : buildWsUrl(base, opts.clientId);
        if (wsUrl) {
          ws = new WebSocket(wsUrl);
          ws.onmessage = (evt) => {
            if (!evt || typeof evt.data !== 'string') return;
            try {
              const msg = JSON.parse(evt.data);
              const d = msg && msg.data;
              if (!d) return;
              if (d.prompt_id && d.prompt_id !== promptId) return;
              if (msg.type === 'progress' && typeof opts.onProgress === 'function') {
                const max = Number(d.max) || 0;
                const val = Number(d.value) || 0;
                opts.onProgress({
                  stage: 'sampling',
                  node: d.node || '',
                  value: val,
                  max,
                  percent: max > 0 ? Math.min(100, Math.round((val / max) * 100)) : 0
                });
              } else if (msg.type === 'executing' && typeof opts.onProgress === 'function') {
                opts.onProgress({
                  stage: d.node ? 'executing' : 'finishing',
                  node: d.node || '',
                  value: 0,
                  max: 0,
                  percent: d.node ? -1 : 100
                });
              } else if (msg.type === 'execution_error') {
                wsErrorMsg = '远端执行失败: ' + formatNodeError(
                  d.node_id,
                  d.node_type || '节点',
                  d.exception_type || '',
                  d.exception_message || '',
                  d.traceback
                );
              }
            } catch (_) {
              // ignore non-JSON or binary preview frames
            }
          };
          ws.onerror = () => {
            // 静默回退到 /history 轮询
          };
        }
      } catch (_) {
        ws = null;
      }
    }

    try {
      while (Date.now() - started < maxWaitMs) {
        if (typeof isCancelledFn === 'function' && isCancelledFn()) {
          throw makeCancelErr();
        }
        if (wsErrorMsg) {
          throw new Error(wsErrorMsg);
        }
        await new Promise(r => setTimeout(r, 1400));
        if (typeof isCancelledFn === 'function' && isCancelledFn()) {
          throw makeCancelErr();
        }
        if (wsErrorMsg) {
          throw new Error(wsErrorMsg);
        }
        try {
          const hist = await getJson(base, '/history/' + encodeURIComponent(promptId), 8000);
          consecutiveErrors = 0;
          const entry = hist && hist[promptId];
          if (entry) {
            const status = entry.status || {};
            if (status.status_str === 'error') {
              throw new Error('远端执行失败: ' + extractHistoryError(status));
            }
            const images = extractImagesFromOutputs(entry.outputs);
            if (images.length) lastImages = images;

            const done = status.completed === true || status.status_str === 'success';
            if (images.length > 0) {
              if (typeof isCancelledFn === 'function' && isCancelledFn()) throw makeCancelErr();
              return { images, elapsedSec: Math.round((Date.now() - started) / 1000) };
            }
            if (done) {
              if (!completedAt) completedAt = Date.now();
              // 已 completed 但还没 images：宽限期内继续轮询，过期则带着空数组返回
              if (Date.now() - completedAt < GRACE_MS) {
                if (typeof onTick === 'function') onTick(Math.round((Date.now() - started) / 1000));
                continue;
              }
              return { images: lastImages, elapsedSec: Math.round((Date.now() - started) / 1000), noImages: true };
            }
          }
        } catch (e) {
          if (e && e.cancelled) throw e;
          if (e && e.message && e.message.includes('远端执行失败')) throw e;
          if (isFatalPollError(e)) throw e;
          consecutiveErrors += 1;
          if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
            throw new Error('轮询出图连续失败 ' + consecutiveErrors + ' 次: ' + ((e && e.message) || e));
          }
        }
        if (typeof onTick === 'function') {
          onTick(Math.round((Date.now() - started) / 1000));
        }
      }
      throw new Error('等待出图超时（15 分钟）');
    } finally {
      if (ws) {
        try { ws.close(); } catch (_) { /* ignore */ }
      }
    }
  }

  async function uploadImage(baseUrl, blob, filename) {
    const base = normalizeUrl(baseUrl);
    const target = await buildRequestTarget(base, '/upload/image');
    const fd = new FormData();
    const fname = filename || ('ref_' + Date.now() + '.jpg');
    fd.append('image', blob, fname);
    fd.append('overwrite', 'true');
    fd.append('type', 'input');
    const resp = await fetchWithTimeout(
      target.url,
      {
        method: 'POST',
        headers: target.headers,
        body: fd
      },
      30000
    );
    const raw = await resp.text();
    if (!resp.ok) {
      throw new Error(parseComfy400Error(resp.status, raw));
    }
    const data = safeParseJson(raw, '上传图片');
    const name = data.name || fname;
    const subfolder = data.subfolder ? String(data.subfolder).replace(/^\/+|\/+$/g, '') : '';
    return {
      name,
      subfolder,
      type: data.type || 'input',
      imagePath: subfolder ? `${subfolder}/${name}` : name
    };
  }

  function extractTextFromOutputs(outputs) {
    if (!outputs || typeof outputs !== 'object') return '';
    const collected = [];
    Object.keys(outputs).forEach((nid) => {
      const out = outputs[nid];
      if (!out || typeof out !== 'object') return;
      ['text', 'string', 'strings', 'caption', 'tags'].forEach((key) => {
        const val = out[key];
        if (typeof val === 'string' && val.trim()) {
          collected.push(val.trim());
        } else if (Array.isArray(val)) {
          val.forEach((item) => {
            if (typeof item === 'string' && item.trim()) {
              collected.push(item.trim());
            } else if (Array.isArray(item)) {
              item.forEach((sub) => {
                if (typeof sub === 'string' && sub.trim()) collected.push(sub.trim());
              });
            }
          });
        }
      });
    });
    return collected.join('\n').trim();
  }

  async function waitForTextResult(baseUrl, promptId, onTick) {
    const base = normalizeUrl(baseUrl);
    const started = Date.now();
    const maxWaitMs = 5 * 60 * 1000;
    let consecutiveErrors = 0;
    const MAX_CONSECUTIVE_ERRORS = 8;

    while (Date.now() - started < maxWaitMs) {
      await new Promise(r => setTimeout(r, 1200));
      try {
        const hist = await getJson(base, '/history/' + encodeURIComponent(promptId), 8000);
        consecutiveErrors = 0;
        const entry = hist && hist[promptId];
        if (entry) {
          const status = entry.status || {};
          if (status.status_str === 'error') {
            throw new Error('远端执行失败: ' + extractHistoryError(status));
          }
          const text = extractTextFromOutputs(entry.outputs);
          if (text) {
            return { text, elapsedSec: Math.round((Date.now() - started) / 1000) };
          }
          if (status.completed) {
            throw new Error('远端执行完成但未返回反推文本');
          }
        }
      } catch (e) {
        if (e && e.message && (e.message.includes('远端执行失败') || e.message.includes('未返回反推文本'))) {
          throw e;
        }
        if (isFatalPollError(e)) throw e;
        consecutiveErrors += 1;
        if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
          throw new Error('轮询反推连续失败 ' + consecutiveErrors + ' 次: ' + ((e && e.message) || e));
        }
      }
      if (typeof onTick === 'function') {
        onTick(Math.round((Date.now() - started) / 1000));
      }
    }
    throw new Error('等待反推超时（5 分钟）');
  }

  async function fetchImageBlob(baseUrl, imgInfo) {
    const base = normalizeUrl(baseUrl);
    const tryTypes = [imgInfo.type || 'output', 'output', 'temp'].filter((v, i, a) => a.indexOf(v) === i);
    let lastErr = null;
    for (const t of tryTypes) {
      const qs = new URLSearchParams({
        filename: imgInfo.filename || '',
        subfolder: imgInfo.subfolder || '',
        type: t
      });
      try {
        const target = await buildRequestTarget(base, '/view?' + qs.toString());
        const resp = await fetchWithTimeout(target.url, { method: 'GET', headers: target.headers }, 30000);
        if (resp.ok) {
          const blob = await resp.blob();
          if (blob && blob.size > 0) return blob;
          lastErr = new Error('图片为空（type=' + t + '）');
        } else {
          lastErr = new Error('拉取图片失败: HTTP ' + resp.status + '（type=' + t + '）');
        }
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('拉取图片失败');
  }

  global.MossComfy = {
    BASE_MODEL_RULES,
    classifyBaseModel,
    formatNodeError,
    parseComfy400Error,
    extractHistoryError,
    normalizeUrl,
    safeParseJson,
    setTunnelConfig,
    isNativeCapacitor,
    ensureProxyMode,
    buildWsUrl,
    checkStatus,
    probeRouteLatency,
    fetchRemoteModels,
    checkRemoteNodeTypes,
    remapModelsToRemote,
    findBestMatch,
    findLooseMatch,
    looseTokens,
    buildPositivePrompt,
    buildWorkflowGraph,
    buildExactReplayGraph,
    uploadImage,
    submitPrompt,
    checkPromptOnce,
    interruptCurrent,
    clearRemoteQueue,
    waitForResult,
    waitForTextResult,
    fetchImageBlob
  };
})(window);
