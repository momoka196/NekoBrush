(function (global) {
  'use strict';

  const REMOTE_VLM_MODELS = [
    {
      id: 'ToriiGate 0.5（二次元专精）',
      label: 'ToriiGate 0.5（二次元专精 · 推荐）',
      supportsCustom: false
    },
    {
      id: 'Qwen3-VL-4B（显存小）',
      label: 'Qwen3-VL-4B（显存小 · 支持 MOSS 分框）',
      supportsCustom: true
    },
    {
      id: 'Qwen3-VL-8B（无审查）',
      label: 'Qwen3-VL-8B（无审查 · 支持 MOSS 分框）',
      supportsCustom: true
    },
    {
      id: 'JoyCaption Beta One（通用，描述细致）',
      label: 'JoyCaption Beta One（细节丰富）',
      supportsCustom: true
    }
  ];

  const REMOTE_TAGGER_MODELS = [
    { id: 'wd-eva02-large-tagger-v3', label: 'WD14 · eva02-large-v3（高准确）' },
    { id: 'pixai-tagger-v0.9', label: 'PixAI Tagger v0.9（二次元角色强）' },
    { id: 'wd-vit-tagger-v3', label: 'WD14 · vit-v3（极速省显存）' },
    { id: 'wd-swinv2-tagger-v3', label: 'WD14 · swinv2-v3' },
    { id: 'wd-vit-large-tagger-v3', label: 'WD14 · vit-large-v3' }
  ];

  const API_PRESETS = [
    {
      id: 'zhipu',
      name: '智谱 BigModel（新手推荐 · 免费额度）',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4v-flash',
      models: ['glm-4v-flash', 'glm-4v-plus', 'glm-4.5v', 'glm-4-flash'],
      hint: '国内直连且 GLM-4V-Flash 目前提供免费调用，适合手机随时快速反推，无需科学上网。'
    },
    {
      id: 'siliconflow',
      name: '硅基流动 SiliconFlow（国内直连 · Qwen-VL）',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen2.5-VL-72B-Instruct',
      models: ['Qwen/Qwen2.5-VL-72B-Instruct', 'Qwen/Qwen2.5-VL-32B-Instruct', 'Qwen/Qwen2-VL-72B-Instruct', 'deepseek-ai/DeepSeek-V3'],
      hint: '国内直连、稳定不贵，支持 Qwen2.5-VL 大参数模型，反推自然语言与 MOSS 分框准确率很高。'
    },
    {
      id: 'dashscope',
      name: '阿里云百炼 DashScope（Qwen-VL 官方）',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-vl-plus',
      models: ['qwen-vl-plus', 'qwen-vl-max', 'qwen2.5-vl-72b-instruct', 'qwen-plus'],
      hint: '阿里 Qwen 官方接口，兼容 OpenAI 格式，适合需要稳定结构化 JSON 输出的场景。'
    },
    {
      id: 'openrouter',
      name: 'OpenRouter（海外多模型 · Gemini/GPT）',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'google/gemini-2.5-flash',
      models: ['google/gemini-2.5-flash', 'google/gemini-2.5-pro', 'openai/gpt-4o-mini', 'openai/gpt-4o', 'anthropic/claude-sonnet-4'],
      hint: '聚合 Gemini / GPT-4o 等多种多模态模型（含部分 :free 免费模型），需要海外网络环境。'
    },
    {
      id: 'custom',
      name: '自定义 OpenAI 兼容接口（中转站）',
      baseUrl: '',
      model: '',
      models: [],
      hint: '支持任意兼容 /v1/chat/completions 与 /v1/models 的中转站或自建服务（Ollama / vLLM / OneAPI）。'
    }
  ];

  const MOSS_LAYOUT_INSTRUCTION = [
    'Analyze the image carefully and output ONLY a valid JSON object matching this exact MOSS-Image spatial layout schema (no markdown code fences, no extra explanation):',
    '{',
    '  "summary": { "canvas": "single", "caption": "Concise English overview of the overall scene, atmosphere, lighting, and artistic style." },',
    '  "items": [',
    '    { "label": "character", "bbox": [y1, x1, y2, x2], "caption": "Detailed English description of appearance, hair, expression, outfit, and pose." }',
    '  ],',
    '  "bbox_coord_space": "abs_centralized",',
    '  "bbox_format": "yxyx"',
    '}',
    'Rules:',
    '1. bbox uses integers in [-512, 512] where (0, 0) is image center, top-left is (-512, -512), bottom-right is (512, 512), ordered [y1, x1, y2, x2] with y1 < y2 and x1 < x2.',
    '2. Include one item per visible main subject/character (use label "character" or descriptive noun like "prop"/"object").',
    '3. Write all captions in clean natural English suitable for MOSS-Image generation.'
  ].join('\n');

  const MOSS_NATURAL_INSTRUCTION = [
    'Describe this image in one fluent English paragraph suitable for an AI image generation prompt (MOSS-Image style).',
    'Cover subject appearance, hairstyle, outfit details, pose, expression, camera angle, background environment, lighting, color palette, and rendering style.',
    'Do not include filler like "This image shows" or meaningless quality tags. Output only the English prompt.'
  ].join(' ');

  const MOSS_LAYOUT_SYSTEM = [
    'You are an image-to-MOSS-JSON converter. You convert a photo/illustration into a MOSS-Image spatial layout JSON object.',
    'You MUST reply with a single raw JSON object and nothing else: no markdown fences, no preamble, no trailing commentary.',
    'The output schema is fixed and must be obeyed exactly.'
  ].join(' ');

  const DANBOORU_TAG_INSTRUCTION = [
    'Extract accurate comma-separated Danbooru / Booru tags in English describing the subject count, appearance, clothing, pose, expression, background, and composition.',
    'Output ONLY lowercase tags separated by ", " without extra commentary or explanations.'
  ].join(' ');

  function isRemoteTaggerModel(modelId) {
    return REMOTE_TAGGER_MODELS.some(m => m.id === modelId);
  }

  function getApiPreset(id) {
    return API_PRESETS.find(p => p.id === id) || API_PRESETS[0];
  }

  function normalizeModelsUrl(baseUrl) {
    const raw = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!raw) return '';
    if (/\/chat\/completions$/i.test(raw)) {
      return raw.replace(/\/chat\/completions$/i, '/models');
    }
    if (/\/models$/i.test(raw)) return raw;
    return raw + '/models';
  }

  function isLikelyVisionModel(id) {
    return /(vl|vision|4v|gemini|gpt-4|gpt-5|claude|qwen|pixtral|llava|internvl|minicpm|grok|o3|o4)/i.test(String(id || ''));
  }

  async function fetchApiModels(apiCfg) {
    const cfg = apiCfg || {};
    const targetUrl = normalizeModelsUrl(cfg.baseUrl);
    if (!targetUrl) {
      throw new Error('请先填写 API Base URL');
    }
    const apiKey = String(cfg.apiKey || '').trim();
    const useProxy = await MossComfy.ensureProxyMode();
    const fetchUrl = useProxy ? '/__api_proxy__' : targetUrl;
    const headers = { 'Accept': 'application/json' };
    if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;
    if (useProxy) headers['X-Api-Target'] = targetUrl;
    if (targetUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://moss-studio.local';
      headers['X-Title'] = 'MOSS Studio Mobile';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let resp;
    let rawResp;
    try {
      resp = await fetch(fetchUrl, {
        method: 'GET',
        headers,
        signal: controller.signal
      });
      rawResp = await resp.text();
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      let errMsg = `HTTP ${resp.status}`;
      try {
        const errObj = JSON.parse(rawResp);
        const detail = (errObj.error && (errObj.error.message || errObj.error)) || errObj.message || errObj.msg;
        if (detail) errMsg += ': ' + String(detail);
      } catch (_) {
        if (rawResp) errMsg += ': ' + rawResp.slice(0, 180);
      }
      throw new Error(errMsg);
    }

    let data;
    try {
      data = JSON.parse(rawResp);
    } catch (_) {
      throw new Error('接口未返回有效 JSON 模型列表');
    }

    const rawList = Array.isArray(data)
      ? data
      : (Array.isArray(data && data.data)
          ? data.data
          : (Array.isArray(data && data.models) ? data.models : []));

    const seen = new Set();
    const ids = [];
    rawList.forEach((entry) => {
      const id = typeof entry === 'string'
        ? entry.trim()
        : String((entry && (entry.id || entry.name || entry.model)) || '').trim();
      if (!id || seen.has(id)) return;
      seen.add(id);
      ids.push(id);
    });

    ids.sort((a, b) => {
      const va = isLikelyVisionModel(a) ? 0 : 1;
      const vb = isLikelyVisionModel(b) ? 0 : 1;
      if (va !== vb) return va - vb;
      return a.localeCompare(b);
    });
    return ids;
  }

  function describeBboxPosition(bbox) {
    if (!Array.isArray(bbox) || bbox.length !== 4) return '居中';
    const y1 = Number(bbox[0]) || 0;
    const x1 = Number(bbox[1]) || 0;
    const y2 = Number(bbox[2]) || 0;
    const x2 = Number(bbox[3]) || 0;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const h = cx < -110 ? '左' : (cx > 110 ? '右' : '');
    const v = cy < -140 ? '上' : (cy > 140 ? '下' : '');
    if (h && v) return h + v;
    if (h) return h + '侧';
    if (v) return v + '方';
    return '居中';
  }

  function normalizeBbox(rawBbox) {
    if (Array.isArray(rawBbox) && rawBbox.length === 4) {
      const nums = rawBbox.map(n => Math.round(Number(n)));
      if (nums.every(n => Number.isFinite(n))) {
        const clamped = nums.map(n => Math.max(-512, Math.min(512, n)));
        if (clamped[0] < clamped[2] && clamped[1] < clamped[3]) return clamped;
      }
    }
    return [-360, -320, 340, 320];
  }

  function sanitizeJsonStringControls(str) {
    let out = '';
    let inStr = false;
    let esc = false;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inStr) {
        if (esc) {
          out += ch;
          esc = false;
        } else if (ch === '\\') {
          out += ch;
          esc = true;
        } else if (ch === '"') {
          out += ch;
          inStr = false;
        } else if (ch === '\n') {
          out += '\\n';
        } else if (ch === '\r') {
          out += '\\r';
        } else if (ch === '\t') {
          out += '\\t';
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    return out;
  }

  function extractJsonBlock(text) {
    let s = String(text || '').trim();
    if (!s) return null;

    // Strip ```json ... ``` fences if present
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence && fence[1]) {
      s = fence[1].trim();
    }

    const firstBrace = s.indexOf('{');
    if (firstBrace < 0) return null;

    let depth = 0;
    let inStr = false;
    let esc = false;
    let endIdx = -1;
    for (let i = firstBrace; i < s.length; i++) {
      const ch = s[i];
      if (inStr) {
        if (esc) {
          esc = false;
        } else if (ch === '\\') {
          esc = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          endIdx = i;
          break;
        }
      }
    }
    if (endIdx < 0) {
      // 输出被 max_tokens 截断：结构没闭合，depth 归不了零，endIdx 永远是 -1。
      // 这里补全引号和括号后再解析一次，否则整段 JSON 会原样糊在对话气泡里。
      let repaired = s.slice(firstBrace);
      const stack = [];
      let inS = false;
      let es2 = false;
      for (let i = 0; i < repaired.length; i++) {
        const ch = repaired[i];
        if (inS) {
          if (es2) es2 = false;
          else if (ch === '\\') es2 = true;
          else if (ch === '"') inS = false;
          continue;
        }
        if (ch === '"') inS = true;
        else if (ch === '{') stack.push('}');
        else if (ch === '[') stack.push(']');
        else if (ch === '}' || ch === ']') stack.pop();
      }
      if (inS) repaired += '"';
      repaired = repaired.replace(/,\s*"[^"]*"\s*$/, '').replace(/,\s*$/, '').replace(/\s*:\s*$/, '');
      while (stack.length) repaired += stack.pop();
      try {
        const objRepaired = JSON.parse(sanitizeJsonStringControls(repaired));
        if (objRepaired && typeof objRepaired === 'object') {
          return { obj: objRepaired, suffix: '', repaired: true };
        }
      } catch (_) {}
      // 仍不成立：至少把 reply 字段捞出来，别再让用户看到一坨 JSON
      const rm = s.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)/);
      if (rm) {
        let r = rm[1];
        try { r = JSON.parse('"' + r + '"'); } catch (_) {
          r = r.replace(/\\n/g, '\n').replace(/\\"/g, '"');
        }
        return { obj: { reply: r }, suffix: '', repaired: true, textOnly: true };
      }
      return null;
    }

    const jsonStr = s.slice(firstBrace, endIdx + 1);
    const tail = s.slice(endIdx + 1).replace(/^\s*,?\s*/, '').trim();
    try {
      const obj = JSON.parse(sanitizeJsonStringControls(jsonStr));
      return { obj, suffix: tail };
    } catch (_) {
      return null;
    }
  }

  function parseMossPrompt(rawText) {
    const cleanText = String(rawText || '').trim();
    const extracted = extractJsonBlock(cleanText);
    if (extracted && extracted.obj && typeof extracted.obj === 'object') {
      const obj = extracted.obj;
      const summary = obj.summary && typeof obj.summary === 'object'
        ? String(obj.summary.caption || '').trim()
        : String(obj.summary || '').trim();
      const rawItems = Array.isArray(obj.items) ? obj.items : [];
      if (summary || rawItems.length > 0) {
        const items = rawItems
          .map(it => {
            if (!it || typeof it !== 'object') return null;
            const caption = String(it.caption || it.description || '').trim();
            if (!caption) return null;
            return {
              label: String(it.label || 'character').trim() || 'character',
              bbox: normalizeBbox(it.bbox),
              caption
            };
          })
          .filter(Boolean);
        if (!items.length && summary) {
          items.push({ label: 'character', bbox: [-360, -320, 340, 320], caption: '' });
        }
        return {
          isMossLayout: true,
          rawText: cleanText,
          moss_layout: {
            summary,
            items,
            suffix: extracted.suffix || ''
          }
        };
      }
    }
    return {
      isMossLayout: false,
      rawText: cleanText,
      moss_layout: null
    };
  }

  function serializeMossLayout(layout) {
    const l = layout || {};
    const items = Array.isArray(l.items)
      ? l.items
          .filter(it => it && String(it.caption || '').trim())
          .map(it => ({
            label: String(it.label || 'character').trim() || 'character',
            bbox: normalizeBbox(it.bbox),
            caption: String(it.caption || '').trim()
          }))
      : [];
    const obj = {
      summary: { canvas: 'single', caption: String(l.summary || '').trim() },
      items,
      bbox_coord_space: 'abs_centralized',
      bbox_format: 'yxyx'
    };
    let text = JSON.stringify(obj, null, 2);
    const suffix = String(l.suffix || '').trim();
    if (suffix) {
      text += '\n' + (suffix.startsWith(',') ? suffix : (', ' + suffix));
    }
    return text;
  }

  function prepareImage(file, maxEdge, quality) {
    const limit = maxEdge || 1280;
    const q = quality || 0.9;
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = Math.max(img.width, img.height);
          const scale = maxDim > limit ? limit / maxDim : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          // Lightweight thumbnail for prompt vault
          const thumbLimit = 180;
          const tScale = maxDim > thumbLimit ? thumbLimit / maxDim : 1;
          const tCanvas = document.createElement('canvas');
          tCanvas.width = Math.max(1, Math.round(img.width * tScale));
          tCanvas.height = Math.max(1, Math.round(img.height * tScale));
          tCanvas.getContext('2d').drawImage(img, 0, 0, tCanvas.width, tCanvas.height);
          let thumbUrl = '';
          try {
            thumbUrl = tCanvas.toDataURL('image/webp', 0.8);
          } catch (_) {
            thumbUrl = tCanvas.toDataURL('image/jpeg', 0.8);
          }

          const dataUrl = canvas.toDataURL('image/jpeg', q);
          canvas.toBlob((blob) => {
            URL.revokeObjectURL(url);
            if (!blob) {
              reject(new Error('图片压缩失败'));
              return;
            }
            resolve({ blob, dataUrl, thumbUrl, width: w, height: h });
          }, 'image/jpeg', q);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('无法读取该图片格式'));
      };
      img.src = url;
    });
  }

  // ===== 通用流式请求器 =====
  // 一处收口：SSE 增量解析、非流式 JSON 回退、45s 空闲超时 / 240s 总上限、
  // finish_reason=length 或半途断流时自动续写（最多 2 次）、断流保留 partialText。
  // fetchImpl 可注入，单测可在 vm 沙箱里换掉 fetch。
  const STREAM_IDLE_MS = 45000;
  const STREAM_TOTAL_MS = 240000;
  const STREAM_MAX_CONTINUE = 2;

  function sseDeltaOf(obj) {
    // HTTP 200 但流内带 error 的情况（部分网关这么报错）：不能静默当空内容
    if (obj && obj.error) {
      const e = obj.error;
      const msg = (e && (e.message || e.type)) || e;
      return { delta: '', finish: null, error: String(msg || 'stream error').slice(0, 200) };
    }
    const ch = obj && obj.choices && obj.choices[0];
    if (!ch) return { delta: '', finish: null, error: null };
    const d = ch.delta || ch.message || {};
    let piece = '';
    if (typeof d.content === 'string') piece = d.content;
    else if (Array.isArray(d.content)) piece = d.content.map((c) => (c && c.text) ? c.text : '').join('');
    return { delta: piece, finish: ch.finish_reason || null, error: null };
  }

  function textOfContent(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map((c) => (c && c.text) ? c.text : '').join('');
    return '';
  }

  async function streamChatCompletion(fetchUrl, headers, payload, options) {
    const opt = options || {};
    const fetchImpl = opt.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    const notify = typeof opt.onProgress === 'function' ? opt.onProgress : () => {};
    const onDelta = typeof opt.onDelta === 'function' ? opt.onDelta : null;
    const idleMs = opt.idleMs || STREAM_IDLE_MS;
    const totalMs = opt.totalMs || STREAM_TOTAL_MS;
    const maxContinue = opt.maxContinue == null ? STREAM_MAX_CONTINUE : opt.maxContinue;
    const baseMessages = (payload && Array.isArray(payload.messages)) ? payload.messages.slice() : [];

    let interrupted = false;
    let streamedAny = false;
    const startedAt = Date.now();

    const emit = (text) => {
      if (!onDelta) return;
      try { onDelta(text); } catch (_) {}
    };

    const readOnce = async (msgs, wantStream, baseText) => {
      const body = Object.assign({}, payload, { messages: msgs });
      if (wantStream) body.stream = true;
      const controller = new AbortController();
      let idleTimer = null;
      const bumpIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          interrupted = true;
          try { controller.abort(); } catch (_) {}
        }, idleMs);
      };
      const remaining = Math.max(2000, totalMs - (Date.now() - startedAt));
      const totalTimer = setTimeout(() => {
        interrupted = true;
        try { controller.abort(); } catch (_) {}
      }, remaining);
      bumpIdle();

      let resp = null;
      try {
        resp = await fetchImpl(fetchUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal
        });
      } catch (e) {
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        if (interrupted) return { text: '', finish: null, streamed: false };
        throw e;
      }

      if (!resp || resp.ok === false) {
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        let raw = '';
        try { raw = await resp.text(); } catch (_) {}
        let errMsg = 'HTTP ' + (resp ? resp.status : '?');
        try {
          const errObj = JSON.parse(raw);
          const detail = (errObj.error && (errObj.error.message || errObj.error)) || errObj.message || errObj.msg;
          if (detail) errMsg += ': ' + String(detail);
        } catch (_) {
          if (raw) errMsg += ': ' + String(raw).slice(0, 220);
        }
        throw new Error(errMsg);
      }

      const ctype = String((resp.headers && typeof resp.headers.get === 'function' && resp.headers.get('content-type')) || '');
      const isSse = /text\/event-stream/i.test(ctype);

      if (!isSse) {
        let raw = '';
        try {
          raw = await resp.text();
        } catch (e) {
          clearTimeout(idleTimer);
          clearTimeout(totalTimer);
          if (interrupted) return { text: '', finish: null, streamed: false };
          throw e;
        }
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        let data = null;
        try {
          data = JSON.parse(raw);
        } catch (_) {
          throw new Error('API 返回无法解析为 JSON');
        }
        const ch = data && data.choices && data.choices[0];
        const text = textOfContent(ch && ch.message ? ch.message.content : '');
        if (text) emit((baseText || '') + text);
        return { text: text, finish: (ch && ch.finish_reason) || null, streamed: false };
      }

      streamedAny = true;
      const reader = (resp.body && typeof resp.body.getReader === 'function') ? resp.body.getReader() : null;
      let text = '';
      let finish = null;
      let streamErr = null;

      const takeLine = (line) => {
        if (line.indexOf('data:') !== 0) return;
        const chunk = line.slice(5).trim();
        if (!chunk) return;
        if (chunk === '[DONE]') { finish = finish || 'stop'; return; }
        let obj = null;
        try { obj = JSON.parse(chunk); } catch (_) { return; }
        const r = sseDeltaOf(obj);
        if (r.error) { streamErr = r.error; return; }
        if (r.delta) {
          text += r.delta;
          emit((baseText || '') + text);
        }
        if (r.finish) finish = r.finish;
      };

      if (!reader) {
        let raw = '';
        try { raw = await resp.text(); } catch (_) {}
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        String(raw || '').split(/\r?\n/).forEach(takeLine);
        return { text: text, finish: finish, streamed: true };
      }

      const decoder = new TextDecoder('utf-8');
      let buf = '';
      try {
        for (;;) {
          const step = await reader.read();
          if (step.done) break;
          bumpIdle();
          buf += decoder.decode(step.value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, idx).replace(/\r$/, '');
            buf = buf.slice(idx + 1);
            takeLine(line);
          }
        }
        if (buf) takeLine(buf.replace(/\r$/, ''));
      } catch (e) {
        clearTimeout(idleTimer);
        clearTimeout(totalTimer);
        // 已收到部分文本：当作半途断流，保留下来交给上层续写，不整段丢弃
        if (text) return { text: text, finish: null, streamed: true };
        if (!interrupted) throw e;
        return { text: '', finish: null, streamed: true };
      }
      clearTimeout(idleTimer);
      clearTimeout(totalTimer);
      if (streamErr) {
        // 流内报错：一个字的正文都没收到才算真失败；有正文就按断流处理，交给上层续写
        if (!text) throw new Error('流内报错: ' + streamErr);
        return { text: text, finish: null, streamed: true };
      }
      return { text: text, finish: finish, streamed: true };
    };

    let msgs = baseMessages.slice();
    let res = await readOnce(msgs, true);

    // 服务端不认 stream（返回 200 但既没流也没内容）：退回整包一次
    if (!res.text && !res.streamed && !interrupted) {
      res = await readOnce(msgs, false);
    }

    let full = res.text || '';
    let finishReason = res.finish || null;
    let lastStreamed = Boolean(res.streamed);
    let continuations = 0;

    // 收窄判定：只有 length，或「SSE 流没见到结束标志就断了」，才续写。
    // content_filter / 其它明确原因、以及非流式返回的 finish_reason 缺失，都算正常结束。
    const looksCut = () => {
      if (finishReason === 'length') return true;
      if (finishReason) return false;
      if (!String(full).trim()) return false;
      return interrupted || lastStreamed;
    };

    while (looksCut() && continuations < maxContinue) {
      continuations++;
      notify('输出未闭合，自动续写第 ' + continuations + ' 次...');
      msgs = msgs.concat([
        { role: 'assistant', content: full },
        { role: 'user', content: 'Continue exactly where you left off. Do not repeat what was already written, do not add any preamble or explanation.' }
      ]);
      let next = null;
      try {
        // 带上已生成的正文，进度字数才不会从 0 重来
        next = await readOnce(msgs, true, full);
      } catch (e) {
        interrupted = true;
        break;
      }
      if (!next || !next.text) { interrupted = true; break; }
      full += next.text;
      finishReason = next.finish || null;
      lastStreamed = Boolean(next.streamed);
      emit(full);
    }

    const done = !looksCut();
    return {
      text: full,
      finishReason: finishReason,
      interrupted: interrupted || !done,
      partialText: full,
      streamed: streamedAny,
      continuations: continuations
    };
  }

  async function runRemote5050(baseUrl, file, opts, onProgress) {
    const o = opts || {};
    const notify = (msg) => {
      if (typeof onProgress === 'function') onProgress(msg);
    };

    notify('压缩并上传图片...');
    const prepared = await prepareImage(file, 1280, 0.92);
    const cleanName = (file && file.name ? file.name.replace(/\.[^.]+$/, '') : 'ref') + '.jpg';
    const uploaded = await MossComfy.uploadImage(baseUrl, prepared.blob, cleanName);

    let modelId = o.model || 'ToriiGate 0.5（二次元专精）';
    const wantMossLayout = o.format === 'moss_layout';
    let note = '';

    const graph = {
      '1': {
        class_type: 'LoadImage',
        inputs: { image: uploaded.imagePath }
      }
    };

    let formatTag = 'natural';
    if (isRemoteTaggerModel(modelId)) {
      formatTag = 'tags';
      graph['2'] = {
        class_type: 'WWYTagger',
        inputs: {
          '图像': ['1', 0],
          '模型': modelId,
          '通用阈值': 0.35,
          '角色阈值': 0.85,
          '转义括号': false
        }
      };
    } else {
      // 5050 / WWYCaption 路径：o.format 若是下拉框原始中文标签，视作「非 JSON」
      let instructionPreset = o.format || 'MOSS 官方风格（通用 / 练人物，保留图中文字）';
      let customInstr = '';
      if (o.format === 'moss_layout' || wantMossLayout) {
        formatTag = 'moss_layout';
        instructionPreset = '自定义';
        customInstr = MOSS_LAYOUT_INSTRUCTION;
        if (modelId.includes('ToriiGate')) {
          modelId = 'Qwen3-VL-4B（显存小）';
          note = 'ToriiGate 仅支持预设格式，已自动切换至 Qwen3-VL-4B 输出 MOSS 分框 JSON';
        }
      }
      graph['2'] = {
        class_type: 'WWYCaption',
        inputs: {
          '图像': ['1', 0],
          '模型': modelId,
          '指令': instructionPreset,
          '自定义指令': customInstr,
          'ToriiGate长短': '长',
          '不描述画风': Boolean(o.noStyle),
          '识别角色名': false,
          '最多字数': wantMossLayout ? 1024 : 640,
          '温度': wantMossLayout ? 0.35 : 0.6,
          '精度': o.lowVram === false ? '自动' : '4bit 量化（显存小）',
          '用完释放显存': true
        }
      };
    }

    graph['3'] = {
      class_type: 'PreviewAny',
      inputs: { source: ['2', 0] }
    };

    notify(note ? note : '已提交 5050，等待反推结果...');
    const promptId = await MossComfy.submitPrompt(baseUrl, graph);
    const result = await MossComfy.waitForTextResult(baseUrl, promptId, (sec) => {
      notify(`5050 反推中 (${sec}s)...`);
    });

    const parsed = parseMossPrompt(result.text);
    const effectiveFormat = parsed.isMossLayout ? 'moss_layout' : formatTag;

    return {
      text: parsed.isMossLayout ? serializeMossLayout(parsed.moss_layout) : parsed.rawText,
      rawText: parsed.rawText,
      format: effectiveFormat,
      moss_layout: parsed.moss_layout,
      thumbUrl: prepared.thumbUrl,
      sourceLabel: '5050 · ' + modelId.split('（')[0],
      elapsedSec: result.elapsedSec,
      note
    };
  }

  async function runVisionApi(apiCfg, file, opts, onProgress) {
    const cfg = apiCfg || {};
    const o = opts || {};
    const notify = (msg) => {
      if (typeof onProgress === 'function') onProgress(msg);
    };

    const rawBase = String(cfg.baseUrl || '').trim().replace(/\/+$/, '');
    const apiKey = String(cfg.apiKey || '').trim();
    const model = String(cfg.model || '').trim();
    if (!rawBase) throw new Error('请填写外部 API 的 Base URL');
    if (!apiKey) throw new Error('请填写外部 API Key');
    if (!model) throw new Error('请填写外部视觉模型名称');

    const targetUrl = rawBase.endsWith('/chat/completions')
      ? rawBase
      : (rawBase + '/chat/completions');

    notify('压缩图片并准备请求...');
    const prepared = await prepareImage(file, 1024, 0.88);
    const fmt = o.format || 'moss_layout';
    let userInstruction = MOSS_LAYOUT_INSTRUCTION;
    let systemInstruction = MOSS_LAYOUT_SYSTEM;
    if (fmt === 'natural' || fmt === 'natural_short') {
      userInstruction = MOSS_NATURAL_INSTRUCTION;
      systemInstruction = 'You are an image captioning engine. Reply with the requested English prompt text only.';
    } else if (fmt === 'tags') {
      userInstruction = DANBOORU_TAG_INSTRUCTION;
      systemInstruction = 'You are a Danbooru tagger. Reply with comma-separated lowercase tags only.';
    }

    const visionMessages = [
      {
        role: 'system',
        content: (global.MossPersona && typeof global.MossPersona.composeSystem === 'function')
          ? global.MossPersona.composeSystem(o.personaConfig || null, systemInstruction)
          : systemInstruction
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: userInstruction },
          { type: 'image_url', image_url: { url: prepared.dataUrl } }
        ]
      }
    ];

    const payload = {
      model,
      temperature: fmt === 'moss_layout' ? 0.2 : 0.6,
      max_tokens: fmt === 'moss_layout' ? 4096 : 2048,
      messages: visionMessages
    };

    const useProxy = await MossComfy.ensureProxyMode();
    const fetchUrl = useProxy ? '/__api_proxy__' : targetUrl;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey
    };
    if (useProxy) {
      headers['X-Api-Target'] = targetUrl;
    }
    if (targetUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://moss-studio.local';
      headers['X-Title'] = 'MOSS Studio Mobile';
    }

    notify(`请求 ${model} 中...`);
    const started = Date.now();
    const streamRes = await streamChatCompletion(fetchUrl, headers, payload, {
      fetchImpl: typeof fetch === 'function' ? fetch : null,
      onProgress: notify,
      onDelta: (t) => notify(`已接收 ${t.length} 字...`)
    });
    const rawText = String(streamRes.text || '').trim();
    if (!rawText) {
      throw new Error(streamRes.interrupted ? 'AI 输出中断，未收到内容（可重试）' : 'API 返回成功但内容为空');
    }

    const parsed = parseMossPrompt(rawText);
    const effectiveFormat = parsed.isMossLayout ? 'moss_layout' : fmt;
    return {
      text: parsed.isMossLayout ? serializeMossLayout(parsed.moss_layout) : parsed.rawText,
      rawText: parsed.rawText,
      format: effectiveFormat,
      moss_layout: parsed.moss_layout,
      thumbUrl: prepared.thumbUrl,
      sourceLabel: 'API · ' + model.split('/').pop(),
      elapsedSec: Math.max(1, Math.round((Date.now() - started) / 1000)),
      note: ''
    };
  }

  function escapeRegExp(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function cleanKeywordsFromText(text, keywordList) {
    let out = String(text || '');
    if (!out.trim() || !Array.isArray(keywordList) || !keywordList.length) {
      return { text: out.trim(), hits: 0 };
    }
    let hits = 0;
    keywordList.forEach((kw) => {
      const clean = String(kw || '').trim();
      if (!clean) return;
      const re = /^[a-z0-9_ .-]+$/i.test(clean)
        ? new RegExp('(?:^|(?<=[^a-z0-9_]))' + escapeRegExp(clean) + '(?:s|\'s)?(?=$|[^a-z0-9_])', 'gi')
        : new RegExp(escapeRegExp(clean), 'gi');
      if (re.test(out)) {
        hits++;
        out = out.replace(re, ' ');
      }
    });
    out = out
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([,.;:!?])/g, '$1')
      .replace(/,\s*,+/g, ', ')
      .replace(/^[,\s]+|[,\s]+$/g, '')
      .trim();
    return { text: out, hits };
  }

  function isCharacterTag(tag) {
    const t = String(tag || '').trim().toLowerCase().replace(/_/g, ' ');
    if (!t) return false;
    if (/^\d+(girl|girls|boy|boys)$|^solo$|^multiple (girls|boys)$/.test(t)) return true;
    if (/\([^)]*(?:blue archive|genshin|honkai|star rail|arknights|fate|zenless|wuthering|azur lane|touhou|vocaloid|hololive|idolmaster|umamusume|love live|pokemon|persona|nier|overwatch|valorant|Original)\)/i.test(t)) return true;
    if (/(?:^|\s)(hair|eyes|pupils|bangs|sidelocks|ahoge|twintails|ponytail|braid|bun|hairband|hairpin|hair ornament|hair ribbon|halo|wings|horns|tail|animal ears|cat ears|fox ears|rabbit ears|dog ears|wolf ears|pointy ears|blush|breasts|cleavage|thighs|midriff|navel|collarbone|bare shoulders|dress|skirt|pleated skirt|shirt|blouse|jacket|coat|hoodie|sweater|cardigan|uniform|school uniform|serafuku|sailor collar|necktie|ribbon|bow|bowtie|choker|bikini|swimsuit|leotard|bodysuit|kimono|yukata|maid|armband|thighhighs|stockings|pantyhose|kneehighs|socks|gloves|fingerless gloves|shoes|boots|loafers|heels|sandals|hat|beret|cap|glasses|sunglasses|earrings|necklace|bracelet)$/.test(t)) return true;
    if (/^(blonde|brunette|redhead|ginger|albino|hime cut|bob cut)$/.test(t)) return true;
    if (/^(blonde|silver|white|black|brown|red|pink|blue|green|purple|violet|orange|grey|gray|aqua|cyan|golden|multicolored|two-tone|short|long|medium|very long|wavy|curly|messy|straight|spiky|bob|hime) .*(hair|locks|ponytail|twintails|braid|bun|bangs|eyes|iris|pupils|skin|ears|tail|wings|halo|horns|skirt|dress|shirt|jacket|coat|hoodie|sweater|ribbon|bow|tie|stockings|thighhighs|socks|gloves|shoes|boots|hat|cap|beret)\b/.test(t)) return true;
    return false;
  }

  function stripCharacterLocal(opts) {
    const o = opts || {};
    const mode = o.promptMode === 'moss' ? 'moss' : 'raw';
    const keywords = String(o.keywords || '')
      .split(/[,，\n\r;；]+/)
      .map(s => s.trim())
      .filter(Boolean);
    const keepBbox = o.keepBboxPlaceholder !== false;
    const replaceChar = String(o.replaceWithCharPrompt || '').trim();
    const isCharLabel = (lbl) => /^(character|person|girl|boy|woman|man|subject|人物|角色)/i.test(String(lbl || '').trim());

    const itemActions = o.itemActions && typeof o.itemActions === 'object' ? o.itemActions : null;

    if (mode === 'moss') {
      const origItems = Array.isArray(o.mossItems) ? o.mossItems : [];
      let removedCount = 0;
      const sumCleaned = cleanKeywordsFromText(o.mossSummary || '', keywords);
      removedCount += sumCleaned.hits;

      let nextItems = [];
      let replacedPrimary = false;
      origItems.forEach((it, idx) => {
        if (!it || typeof it !== 'object') return;
        const label = String(it.label || 'character').trim() || 'character';
        const bbox = Array.isArray(it.bbox) && it.bbox.length === 4 ? it.bbox.slice() : [-360, -320, 340, 320];
        const actSpec = itemActions ? itemActions[idx] : null;
        if (actSpec && typeof actSpec === 'object') {
          const act = String(actSpec.action || 'keep');
          if (act === 'drop') {
            removedCount++;
            return;
          }
          if (act === 'clear') {
            removedCount++;
            nextItems.push({ label, bbox, caption: '' });
            return;
          }
          if (act === 'replace') {
            removedCount++;
            nextItems.push({ label, bbox, caption: String(actSpec.replacePrompt || '').trim() });
            return;
          }
          // keep
          const cleanedKeep = cleanKeywordsFromText(it.caption || '', keywords);
          removedCount += cleanedKeep.hits;
          nextItems.push({ label, bbox, caption: cleanedKeep.text });
          return;
        }
        if (isCharLabel(label)) {
          removedCount++;
          if (replaceChar && !replacedPrimary) {
            replacedPrimary = true;
            nextItems.push({ label, bbox, caption: replaceChar });
          } else if (keepBbox && !replacedPrimary) {
            replacedPrimary = true;
            nextItems.push({ label, bbox, caption: '' });
          }
          // additional character boxes are dropped when no per-character action map is given
          return;
        }
        const cleanedObj = cleanKeywordsFromText(it.caption || '', keywords);
        removedCount += cleanedObj.hits;
        nextItems.push({ label, bbox, caption: cleanedObj.text });
      });

      if (!nextItems.length) {
        nextItems.push({ label: 'character', bbox: [-360, -320, 340, 320], caption: replaceChar });
      }
      const note = itemActions
        ? '已按逐人物设置完成处理并保留对应 bbox 站位；如总体描述(summary)里仍有原角色细节，可点「AI 对话改词」进一步洗净。'
        : (sumCleaned.text
            ? '已清理角色框并保留原 bbox 构图与环境框；如总体描述(summary)里仍有原角色外貌/姓名，可点「AI 精准洗稿」进一步洗净。'
            : '已清理角色框并保留原 bbox 与物体框。');
      return {
        mode: 'moss',
        summary: sumCleaned.text,
        items: nextItems,
        removedCount,
        note
      };
    }

    // Raw mode
    const raw = String(o.rawPrompt || '').trim();
    const kwCleaned = cleanKeywordsFromText(raw, keywords);
    let nextRaw = kwCleaned.text;
    let removedCount = kwCleaned.hits;
    const parts = nextRaw.split(',').map(s => s.trim()).filter(Boolean);
    const avgLen = parts.length ? parts.reduce((acc, s) => acc + s.length, 0) / parts.length : 0;

    let note = '';
    if (parts.length >= 4 && avgLen <= 40) {
      const kept = [];
      parts.forEach((t) => {
        if (isCharacterTag(t)) {
          removedCount++;
        } else {
          kept.push(t);
        }
      });
      if (replaceChar) {
        nextRaw = [replaceChar].concat(kept).join(', ');
      } else {
        nextRaw = kept.join(', ');
      }
      note = `已本地过滤约 ${removedCount} 个角色外貌/服饰/身份标签，保留了画风、构图与背景词。`;
    } else {
      if (replaceChar) {
        nextRaw = nextRaw ? (replaceChar + ', ' + nextRaw) : replaceChar;
      }
      note = keywords.length
        ? `已剔除指定关键词（${removedCount} 处）；当前是长句自然语言，推荐点「AI 精准洗稿」自动抹除原角色细节并保留光影构图。`
        : '当前是长句自然语言描述，建议点「AI 精准洗稿」自动剔除原角色姓名/外貌/衣着，或先填入要删掉的角色英文名/关键词再本地剔除。';
    }
    return {
      mode: 'raw',
      rawPrompt: nextRaw,
      removedCount,
      note
    };
  }

  async function stripCharacterWithApi(opts, onProgress) {
    const o = opts || {};
    const notify = typeof onProgress === 'function' ? onProgress : () => {};
    const baseUrlRaw = String(o.apiBaseUrl || '').trim();
    const apiKey = String(o.apiKey || '').trim();
    const model = String(o.apiModel || '').trim();
    if (!apiKey) {
      throw new Error('请先在「工具 → 图片反推设置」填写任意兼容 OpenAI 的 API Key（如智谱免费 GLM-4V-Flash），或直接使用左侧「本地极速剔除」。');
    }
    if (!baseUrlRaw || !model) {
      throw new Error('请先在「工具 → 图片反推设置」完善 API Base URL 与模型名称');
    }
    const rawBase = baseUrlRaw.replace(/\/+$/, '');
    const targetUrl = /\/chat\/completions$/i.test(rawBase) ? rawBase : (rawBase + '/chat/completions');
    const mode = o.promptMode === 'moss' ? 'moss' : 'raw';
    const keywords = String(o.keywords || '').trim();
    const replaceChar = String(o.replaceWithCharPrompt || '').trim();

    const itemActions = o.itemActions && typeof o.itemActions === 'object' ? o.itemActions : null;

    let instruction = '';
    if (mode === 'moss') {
      const origItems = Array.isArray(o.mossItems) ? o.mossItems : [];
      const payloadObj = {
        summary: String(o.mossSummary || '').trim(),
        items: origItems
      };
      const perItemRules = [];
      if (itemActions) {
        origItems.forEach((it, idx) => {
          const spec = itemActions[idx];
          if (!spec || typeof spec !== 'object') return;
          const pos = describeBboxPosition(it && it.bbox);
          if (spec.action === 'keep') {
            perItemRules.push(`- Item #${idx} (${pos}, label="${it.label || 'character'}"): KEEP this character/object and its bbox intact.`);
          } else if (spec.action === 'drop') {
            perItemRules.push(`- Item #${idx} (${pos}, label="${it.label || 'character'}"): REMOVE this item completely from items[] and remove mentions of this person from summary.`);
          } else if (spec.action === 'replace' && spec.replacePrompt) {
            perItemRules.push(`- Item #${idx} (${pos}, label="${it.label || 'character'}"): KEEP its exact bbox, REPLACE its character identity/appearance with: ${spec.replacePrompt} (and update summary accordingly).`);
          } else if (spec.action === 'clear') {
            perItemRules.push(`- Item #${idx} (${pos}, label="${it.label || 'character'}"): KEEP its exact bbox and label, scrub all character appearance/identity to "" (empty string) and make mentions in summary neutral.`);
          }
        });
      }
      instruction = [
        'You are a prompt-engineering assistant for MOSS Image.',
        perItemRules.length
          ? 'Task: Edit the MOSS layout JSON according to the exact per-item instructions below while STRICTLY preserving camera angle, framing, lighting, color palette, atmosphere, scene/background, and untouched items.'
          : 'Task: Remove the original character identity, proper name, hair/eye colors, specific hairstyle, clothing, and personal accessories from the prompt below, while STRICTLY preserving 100% of the camera angle, framing, lighting, color palette, atmosphere, scene/background, action/composition flow, and non-character objects.',
        perItemRules.length ? ('Per-item instructions:\n' + perItemRules.join('\n')) : '',
        keywords ? ('Explicitly remove or scrub any mention of: ' + keywords) : '',
        !perItemRules.length && replaceChar
          ? ('Replace the removed character description with this new character description: ' + replaceChar)
          : (!perItemRules.length
              ? 'For character item(s), keep their exact label and bbox unchanged, and either leave caption minimal/neutral ("a character matching the pose and lighting") or empty "" so a user character card can be inserted cleanly. In summary, refer neutrally to "a figure" / "the subject" without any hair color, eye color, name, or outfit.'
              : ''),
        'Return ONLY valid JSON with exact shape {"summary":"...","items":[{"label":"...","bbox":[y1,x1,y2,x2],"caption":"..."}]} and NO markdown code fence or explanation.',
        'Input JSON:',
        JSON.stringify(payloadObj)
      ].filter(Boolean).join('\n\n');
    } else {
      instruction = [
        'You are an image prompt editor.',
        'Task: Rewrite the following image generation prompt to completely remove the original character identity, name, hair/eye colors, hairstyle, outfit, and personal traits, while STRICTLY preserving quality tags, artist/style tags, camera angle, composition, lighting, color palette, mood, and environment/background.',
        keywords ? ('Explicitly remove: ' + keywords) : '',
        replaceChar
          ? ('Substitute the removed character with: ' + replaceChar)
          : 'Leave the prompt focused cleanly on scene, lighting, composition, style, and camera (or neutral silhouette/pose placeholder if needed for composition).',
        'Output ONLY the cleaned prompt text with no explanations or markdown.',
        'Input prompt:',
        String(o.rawPrompt || '').trim()
      ].filter(Boolean).join('\n\n');
    }

    const payload = {
      model,
      temperature: 0.25,
      max_tokens: 4096,
      messages: [
        {
          role: 'system',
          content: (global.MossPersona && typeof global.MossPersona.composeSystem === 'function')
            ? global.MossPersona.composeSystem(o.personaConfig || null,
                'You are an image prompt editor. Follow the user instruction exactly. Return only the requested output, no explanations.')
            : 'You are an image prompt editor. Follow the user instruction exactly. Return only the requested output, no explanations.'
        },
        { role: 'user', content: instruction }
      ]
    };

    const useProxy = await MossComfy.ensureProxyMode();
    const fetchUrl = useProxy ? '/__api_proxy__' : targetUrl;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey
    };
    if (useProxy) headers['X-Api-Target'] = targetUrl;
    if (targetUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://moss-studio.local';
      headers['X-Title'] = 'MOSS Studio Mobile';
    }

    notify(`正在调用 ${model} 剔除原角色...`);
    const streamRes = await streamChatCompletion(fetchUrl, headers, payload, {
      fetchImpl: typeof fetch === 'function' ? fetch : null,
      onProgress: notify,
      onDelta: (t) => notify(`已接收 ${t.length} 字...`)
    });
    const outText = String(streamRes.text || '').trim();
    if (!outText) {
      throw new Error(streamRes.interrupted ? 'AI 输出中断，未收到内容（可重试）' : 'AI 返回内容为空');
    }

    if (mode === 'moss') {
      const extracted = extractJsonBlock(outText);
      if (!extracted || !extracted.obj || typeof extracted.obj !== 'object' || extracted.textOnly) {
        throw new Error('AI 未返回有效 JSON 格式，可重试或改用本地剔除');
      }
      const parsed = extracted.obj;
      const origItems = Array.isArray(o.mossItems) ? o.mossItems : [];
      const rawResItems = Array.isArray(parsed.items) ? parsed.items : [];
      const preserveIndexBbox = !itemActions && rawResItems.length === origItems.length;
      const mergedItems = rawResItems.length
        ? rawResItems.map((it, idx) => ({
            label: String((it && it.label) || (origItems[idx] && origItems[idx].label) || 'character'),
            bbox: preserveIndexBbox && origItems[idx] && Array.isArray(origItems[idx].bbox) && origItems[idx].bbox.length === 4
              ? origItems[idx].bbox.slice()
              : (Array.isArray(it && it.bbox) && it.bbox.length === 4
                  ? normalizeBbox(it.bbox)
                  : ((origItems[idx] && Array.isArray(origItems[idx].bbox) && origItems[idx].bbox.length === 4)
                      ? origItems[idx].bbox.slice()
                      : [-360, -320, 340, 320])),
            caption: String((it && it.caption) || '').trim()
          }))
        : origItems.map(it => ({ ...it }));
      const nextSum = typeof parsed.summary === 'string'
        ? parsed.summary.trim()
        : (parsed.summary && parsed.summary.caption ? String(parsed.summary.caption).trim() : String(o.mossSummary || ''));
      return { mode: 'moss', summary: nextSum, items: mergedItems };
    }

    return {
      mode: 'raw',
      rawPrompt: outText.replace(/^```(?:\w+)?\s*/i, '').replace(/\s*```$/i, '').trim()
    };
  }

  // ===== 英文触发词锁 =====
  // 只保护「原提示词里确实出现过的」触发词 / 画师串 / 权重 token，绝不把未出现在提示词里的 LoRA 文件名塞进来误判；
  // 且绝不把用户要求改成中文的新内容强行回退成原英文，只在触发词真丢了时把漏掉的触发词补在前面。
  function collectProtectedTokens(text, extra) {
    const s = String(text || '');
    const lowS = s.toLowerCase();
    const out = [];
    const push = (t, requireInOrig) => {
      const tok = String(t == null ? '' : t).trim().replace(/^[,(【\[]+/, '').replace(/[),.。】\]]+$/, '');
      if (!tok || tok.length < 2) return;
      if (!/[A-Za-z]/.test(tok)) return;
      if (requireInOrig && lowS.indexOf(tok.toLowerCase()) < 0) return;
      if (!out.some((x) => x.toLowerCase() === tok.toLowerCase())) out.push(tok);
    };
    (s.match(/@[A-Za-z0-9_\-]+/g) || []).forEach((t) => push(t, false));
    let m;
    const wRe = /\(([^():]{1,80}):[0-9.]+\)/g;
    while ((m = wRe.exec(s))) push(m[1], false);
    (s.match(/[A-Za-z0-9_\-]+/g) || []).forEach((t) => {
      if (/[0-9_]/.test(t) && /[A-Za-z]/.test(t)) push(t, false);
    });
    (Array.isArray(extra) ? extra : []).forEach((t) => String(t || '').split(/[,，]/).forEach((x) => push(x, true)));
    return out;
  }

  function guardEnglishField(origText, newText, extraTokens) {
    const cur = String(newText == null ? '' : newText).trim();
    if (!cur) return { text: '', restored: 0, reverted: false, empty: true };
    const orig = collectProtectedTokens(origText, extraTokens);
    if (!orig.length) return { text: cur, restored: 0, reverted: false, empty: false };
    const low = cur.toLowerCase();
    const missing = orig.filter((t) => low.indexOf(t.toLowerCase()) < 0);
    if (!missing.length) return { text: cur, restored: 0, reverted: false, empty: false };
    // 把漏掉的原英文触发词/画师串补在最前面，保留 AI 改写后的正文（不再整段回退成原英文）
    return { text: missing.join(', ') + ', ' + cur, restored: missing.length, reverted: false, empty: false };
  }

  async function chatEditPrompt(opts, onProgress) {
    const o = opts || {};
    const notify = typeof onProgress === 'function' ? onProgress : () => {};
    const baseUrlRaw = String(o.apiBaseUrl || '').trim();
    const apiKey = String(o.apiKey || '').trim();
    const model = String(o.apiModel || '').trim();
    if (!baseUrlRaw) {
      throw new Error('请先在「工具 → 外部 API」填写 API Base URL');
    }
    if (!apiKey) {
      throw new Error('请先在「工具 → 外部 API」填写 API Key');
    }
    if (!model) {
      throw new Error('请先在「工具 → 外部 API」选择或填写模型名称');
    }
    const userMessage = String(o.userMessage || '').trim();
    if (!userMessage) {
      throw new Error('请输入你想修改的内容或提问');
    }

    const rawBase = baseUrlRaw.replace(/\/+$/, '');
    const targetUrl = /\/chat\/completions$/i.test(rawBase) ? rawBase : (rawBase + '/chat/completions');
    const mode = o.promptMode === 'moss' ? 'moss' : 'raw';
    const origItems = Array.isArray(o.mossItems) ? o.mossItems : [];

    const charLines = Array.isArray(o.characters) && o.characters.length
      ? o.characters.map((c, idx) => {
          const isAct = o.activeCharId && c.id === o.activeCharId;
          return `${idx + 1}. "${c.name}"${isAct ? ' [当前选中]' : ''}: ${String(c.prompt || '').trim()}`;
        }).join('\n')
      : '(用户当前未保存角色卡)';

    let currentPromptBlock = '';
    if (mode === 'moss') {
      const annotatedItems = origItems.map((it, idx) => ({
        index: idx + 1,
        position_hint: describeBboxPosition(it && it.bbox),
        label: String((it && it.label) || 'character'),
        bbox: Array.isArray(it && it.bbox) && it.bbox.length === 4 ? it.bbox : [-360, -320, 340, 320],
        caption: String((it && it.caption) || '')
      }));
      currentPromptBlock = JSON.stringify({
        mode: 'moss',
        summary: String(o.mossSummary || '').trim(),
        items: annotatedItems,
        suffix: String(o.mossSuffix || '').trim()
      }, null, 2);
    } else {
      currentPromptBlock = JSON.stringify({
        mode: 'raw',
        raw_prompt: String(o.rawPrompt || '').trim()
      }, null, 2);
    }

    const taskRules = [
      'You are an expert interactive AI image prompt assistant inside MOSS Studio Mobile (supporting MOSS spatial bbox JSON and natural/Danbooru prompts).',
      'Always communicate with the user in concise, friendly Simplified Chinese in the "reply" field.',
      'RULE 0 — TRIGGER-WORD LOCK: LoRA trigger words, artist handles (anything starting with @), character/series tags (e.g. "ibuki \\(blue archive\\)"), style tags with underscores/digits (e.g. "saltywwww_style"), and weight syntax like "(token:1.25)" MUST stay verbatim in English. When the user asks to rewrite the prompt into Chinese ("帮我改成中文"), DO rewrite the descriptive natural-language prose concisely into Chinese while keeping those English trigger/tag tokens untouched — do NOT append "(English)" duplicates after every Chinese phrase (that doubles output length and causes token truncation). Only set "applied":false when the user explicitly asks to translate for reading only without modifying the prompt.',
      'RULE A — MINIMAL PATCH: unless the user explicitly asks to rewrite the whole prompt, change ONLY the fields the user names (e.g. only the hand pose → only that caption/suffix fragment) and return every other field byte-identical to the input. Rewriting the entire prompt burns the output token budget and gets truncated, which loses the whole edit.',

      'IMPORTANT — MOSS mode is the default. In "summary", "items[].caption" and "suffix", write natural-language prose sentences that describe what is visible (who, what pose, what clothing, what light, what space), NOT a pile of comma-separated Danbooru tags. Tags-only phrasing belongs only to "raw" mode.',
      'Write the MOSS prose fields in English natural language by default (MOSS renders English better), unless the user explicitly asks for Chinese.',
      'Current workbench prompt state:',
      currentPromptBlock,
      'User saved character cards (when user asks to substitute a character by name or "当前角色卡", copy that character card prompt faithfully):',
      charLines,
      'Output format rules:',
      'Respond with ONLY a single valid JSON object (no markdown fences, no extra prose outside JSON):',
      mode === 'moss'
        ? '{"reply":"用简洁中文回答或说明改了哪些位置","applied":true,"mode":"moss","summary":"updated summary","items":[{"label":"character","bbox":[y1,x1,y2,x2],"caption":"..."}],"suffix":"..."}'
        : '{"reply":"用简洁中文回答或说明改了哪些位置","applied":true,"mode":"raw","raw_prompt":"updated full prompt"}',
      'Important rules:',
      '0. SUBJECT-SWITCH DETECTION (highest priority): if the user asks for a DIFFERENT subject/scene than what the current workbench state describes (different character name, different person, different setting, "画XX", "换成XX", "重新来一张"), treat it as a REBUILD, not an edit. In that case discard the old mood / pose / clothing / sexual tone / camera entirely and author a fresh prompt for the new subject. Carrying over the previous explicit content when the user changed subject is a critical error.',
      '1. If the user is only asking a question or asking for analysis/advice (not asking to modify the prompt yet), set "applied": false and explain clearly in "reply".',
      '2. When "applied": true in "moss" mode, preserve untouched characters, objects, lighting, and exact bbox coordinates [-512..512] unless the user asks to remove/add/move someone OR rule 0 applies. For multi-character scenes, carefully target ONLY the specific person the user mentions (e.g., left vs right, girl vs man, #1 vs #2).',
      '3. When "applied": true in "raw" mode, output the COMPLETE ready-to-use revised prompt in "raw_prompt", never placeholders like "...rest unchanged...".',
      '4. Never assume the previous conversation implies the user still wants explicit/NSFW content. Explicit content persists ONLY if the current request itself asks for it. A new clean subject request means a clean prompt.',
      '5. TRIGGER-WORD / TAG LOCK (overrides any translation request). LoRA trigger words, @artist handles, character/series tags, style tags with underscores/digits, and weight syntax such as (tag:1.2) MUST stay in their original English, byte for byte. When the user says 翻译成中文 / 改成中文 / 用中文写, translate ONLY the natural-language descriptive prose into concise Chinese without duplicating every sentence in parentheses (to avoid hitting token limits), and keep all trigger words and tags intact in English.'
    ].join('\n\n');

    // 人设卡 + 技能包注入：放在格式规则之前，保证输出格式约束仍然压在最上层
    const systemPrompt = (global.MossPersona && typeof global.MossPersona.composeSystem === 'function')
      ? global.MossPersona.composeSystem(o.personaConfig || null, taskRules)
      : taskRules;

    const messages = [{ role: 'system', content: systemPrompt }];
    if (Array.isArray(o.history)) {
      // 只带最近 6 条；早期的 assistant 消息（常是整段 JSON）截到 500 字，避免上下文膨胀
      const recent = o.history.slice(-6);
      recent.forEach((m) => {
        if (!m || !m.role || !m.content) return;
        if (m.role === 'user' || m.role === 'assistant') {
          let text = String(m.content);
          if (m.role === 'assistant' && text.length > 500) {
            text = text.slice(0, 500) + '…（已截断）';
          }
          messages.push({ role: m.role, content: text });
        }
      });
    }
    messages.push({ role: 'user', content: userMessage });

    const payload = {
      model,
      temperature: 0.35,
      max_tokens: 8192,
      messages
    };

    const useProxy = await MossComfy.ensureProxyMode();
    const fetchUrl = useProxy ? '/__api_proxy__' : targetUrl;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + apiKey
    };
    if (useProxy) headers['X-Api-Target'] = targetUrl;
    if (targetUrl.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://moss-studio.local';
      headers['X-Title'] = 'MOSS Studio Mobile';
    }

    notify(`正在调用 ${model} 思考与改词...`);
    const streamRes = await streamChatCompletion(fetchUrl, headers, payload, {
      fetchImpl: typeof fetch === 'function' ? fetch : null,
      onProgress: notify,
      onDelta: (t) => {
        const n = t.length;
        const brace = t.indexOf('{');
        if (brace >= 0) {
          // JSON 阶段：别把半截 JSON 糊到屏幕上，只报进度
          const rm = /"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(t);
          if (rm) {
            const partial = rm[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
            notify(`已生成 ${n} 字 · ${partial.slice(-40)}`);
          } else {
            notify(`已生成 ${n} 字...`);
          }
        } else {
          notify(`已生成 ${n} 字...`);
        }
      }
    });
    const outText = String(streamRes.text || '').trim();
    if (!outText) {
      throw new Error(streamRes.interrupted ? 'AI 输出中断，未收到内容（可重试）' : 'AI 返回内容为空');
    }

    const extracted = extractJsonBlock(outText);
    if (extracted && extracted.obj && typeof extracted.obj === 'object' && !extracted.textOnly) {
      const obj = extracted.obj;
      let reply = String(obj.reply || obj.message || obj.explanation || '').trim() || '已按你的要求完成修改，请查看下方预览。';
      const truncated = Boolean(extracted.repaired) || Boolean(streamRes.interrupted);
      if (truncated) {
        // 半截 JSON 只做「待确认方案」展示，绝不自动写回；用户点「应用到首页」才生效。
        reply = '⚠️ 输出可能被截断（模型 token 用尽），下面是按已生成部分恢复的方案，'
          + '末尾可能不完整，请核对预览后再点「应用到首页」。\n' + reply;
      }
      const hasMossPayload = Array.isArray(obj.items) || (typeof obj.summary === 'string' && obj.summary.trim().length > 0) || (obj.summary && obj.summary.caption);
      const hasRawPayload = typeof obj.raw_prompt === 'string' && obj.raw_prompt.trim().length > 0;
      const applied = obj.applied === false ? false : Boolean(obj.applied || hasMossPayload || hasRawPayload);

      if (!applied) {
        return { reply, applied: false, mode, rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null };
      }

      if (obj.applied === false) {
        return { reply: reply || outText, applied: false, mode, rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null };
      }
      const outMode = (obj.mode === 'moss' || (!obj.mode && mode === 'moss' && hasMossPayload)) ? 'moss' : 'raw';
      if (outMode === 'moss') {
        const nextItems = Array.isArray(obj.items)
          ? obj.items
              .filter(it => it && typeof it === 'object')
              .map((it, idx) => ({
                label: String(it.label || (origItems[idx] && origItems[idx].label) || 'character').trim() || 'character',
                bbox: Array.isArray(it.bbox) && it.bbox.length === 4
                  ? normalizeBbox(it.bbox)
                  : ((origItems[idx] && Array.isArray(origItems[idx].bbox) && origItems[idx].bbox.length === 4)
                      ? origItems[idx].bbox.slice()
                      : [-360, -320, 340, 320]),
                caption: String(it.caption || '').trim()
              }))
          : origItems.map(it => ({ ...it }));
        const nextSum = typeof obj.summary === 'string'
          ? obj.summary.trim()
          : (obj.summary && obj.summary.caption ? String(obj.summary.caption).trim() : String(o.mossSummary || '').trim());
        const nextSuffix = obj.suffix !== undefined ? String(obj.suffix || '').trim() : String(o.mossSuffix || '').trim();
        const extra = Array.isArray(o.protectedTokens) ? o.protectedTokens : [];
        let restoredN = 0;
        let revertedN = 0;
        const gSum = guardEnglishField(String(o.mossSummary || ''), nextSum, extra);
        restoredN += gSum.restored; if (gSum.reverted) revertedN++;
        const guardedItems = nextItems.map((it, idx) => {
          const origCap = String((origItems[idx] && origItems[idx].caption) || '');
          const g = guardEnglishField(origCap, it.caption, extra);
          restoredN += g.restored; if (g.reverted) revertedN++;
          return Object.assign({}, it, { caption: g.text });
        });
        const gSuf = guardEnglishField(String(o.mossSuffix || ''), nextSuffix, extra);
        restoredN += gSuf.restored; if (gSuf.reverted) revertedN++;
        let finalReply = reply || '';
        if (restoredN) {
          finalReply = (revertedN
            ? '⚠️ AI 把提示词整段译成了中文，已保留英文原文（' + restoredN + ' 个触发词/标签没被翻掉）\n'
            : '已自动补回 ' + restoredN + ' 个被译成中文的英文触发词/标签\n') + finalReply;
        }
        return {
          reply: finalReply,
          applied: true,
          mode: 'moss',
          summary: gSum.text,
          items: guardedItems,
          suffix: gSuf.text,
          restoredTokens: restoredN,
          rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null
        };
      }

      const rawCandidate = String(obj.raw_prompt || obj.prompt || '').trim();
      if (!rawCandidate) {
        return {
          reply: (truncated
            ? '⚠️ 模型输出被截断，尚未生成完整的新提示词，请把提示词拆短一点或重试一次。\n\n'
            : '⚠️ AI 未返回新的提示词正文，已保留原提示词未动。\n\n') + (reply || ''),
          applied: false,
          mode: 'raw',
          rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null
        };
      }
      const rawExtra = Array.isArray(o.protectedTokens) ? o.protectedTokens : [];
      const gRaw = guardEnglishField(String(o.rawPrompt || ''), rawCandidate, rawExtra);
      let rawReply = reply || '';
      if (gRaw.restored) {
        rawReply = '已自动补回 ' + gRaw.restored + ' 个原英文触发词/标签\n' + rawReply;
      }
      return {
        reply: rawReply,
        applied: true,
        mode: 'raw',
        rawPrompt: gRaw.text,
        restoredTokens: gRaw.restored,
        rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null
      };
    }

    return {
      reply: outText,
      applied: false,
      mode,
      rawAssistantText: outText, interrupted: Boolean(streamRes.interrupted), partialText: outText, finishReason: streamRes.finishReason || null
    };
  }

  global.MossInterrogate = {
    REMOTE_VLM_MODELS,
    REMOTE_TAGGER_MODELS,
    API_PRESETS,
    getApiPreset,
    normalizeModelsUrl,
    fetchApiModels,
    describeBboxPosition,
    isRemoteTaggerModel,
    parseMossPrompt,
    serializeMossLayout,
    prepareImage,
    streamChatCompletion,
    sseDeltaOf,
    runRemote5050,
    runVisionApi,
    stripCharacterLocal,
    stripCharacterWithApi,
    chatEditPrompt,
    guardEnglishField,
    collectProtectedTokens
  };
})(window);
