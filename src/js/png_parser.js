(function (global) {
  'use strict';

  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) >>> 0) +
      (bytes[offset + 1] << 16) +
      (bytes[offset + 2] << 8) +
      bytes[offset + 3]
    );
  }

  function decodeLatin1(bytes) {
    let s = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return s;
  }

  function decodeUtf8(bytes) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  async function inflateBytes(compressed) {
    if (typeof DecompressionStream === 'undefined') {
      return null;
    }
    try {
      const ds = new DecompressionStream('deflate');
      const stream = new Blob([compressed]).stream().pipeThrough(ds);
      const buf = await new Response(stream).arrayBuffer();
      return new Uint8Array(buf);
    } catch (e) {
      try {
        const ds2 = new DecompressionStream('deflate-raw');
        const stream2 = new Blob([compressed]).stream().pipeThrough(ds2);
        const buf2 = await new Response(stream2).arrayBuffer();
        return new Uint8Array(buf2);
      } catch (_) {
        return null;
      }
    }
  }

  async function readPngChunks(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length < 8) throw new Error('文件过小，不是有效的 PNG');
    for (let i = 0; i < 8; i++) {
      if (bytes[i] !== PNG_SIG[i]) throw new Error('文件头不匹配，不是有效的 PNG');
    }
    const textChunks = {};
    let width = 0;
    let height = 0;
    let offset = 8;

    while (offset + 12 <= bytes.length) {
      const len = readUint32BE(bytes, offset);
      const type = String.fromCharCode(
        bytes[offset + 4],
        bytes[offset + 5],
        bytes[offset + 6],
        bytes[offset + 7]
      );
      const dataStart = offset + 8;
      const dataEnd = dataStart + len;
      if (dataEnd > bytes.length) break;
      const data = bytes.subarray(dataStart, dataEnd);

      if (type === 'IHDR' && len >= 8) {
        width = readUint32BE(data, 0);
        height = readUint32BE(data, 4);
      } else if (type === 'tEXt') {
        const nul = data.indexOf(0);
        if (nul > 0) {
          const key = decodeLatin1(data.subarray(0, nul));
          const valBytes = data.subarray(nul + 1);
          let val = decodeUtf8(valBytes);
          if (val.includes('\uFFFD')) val = decodeLatin1(valBytes);
          textChunks[key] = val;
        }
      } else if (type === 'zTXt') {
        const nul = data.indexOf(0);
        if (nul > 0 && nul + 2 <= data.length) {
          const key = decodeLatin1(data.subarray(0, nul));
          const compMethod = data[nul + 1];
          if (compMethod === 0) {
            const inflated = await inflateBytes(data.subarray(nul + 2));
            if (inflated) {
              textChunks[key] = decodeUtf8(inflated);
            }
          }
        }
      } else if (type === 'iTXt') {
        const nul1 = data.indexOf(0);
        if (nul1 > 0 && nul1 + 3 <= data.length) {
          const key = decodeLatin1(data.subarray(0, nul1));
          const compFlag = data[nul1 + 1];
          const compMethod = data[nul1 + 2];
          let idx = nul1 + 3;
          const nul2 = data.indexOf(0, idx);
          if (nul2 >= 0) {
            idx = nul2 + 1;
            const nul3 = data.indexOf(0, idx);
            if (nul3 >= 0) {
              const payload = data.subarray(nul3 + 1);
              if (compFlag === 1 && compMethod === 0) {
                const inflated = await inflateBytes(payload);
                if (inflated) textChunks[key] = decodeUtf8(inflated);
              } else {
                textChunks[key] = decodeUtf8(payload);
              }
            }
          }
        }
      } else if (type === 'IEND') {
        break;
      }
      offset = dataEnd + 4;
    }
    return { width, height, textChunks };
  }

  function tryParseMossPrompt(text) {
    if (!text || typeof text !== 'string') return null;
    const s = text.trim();
    let searchFrom = 0;
    while (searchFrom < s.length) {
      const startIdx = s.indexOf('{', searchFrom);
      if (startIdx < 0) return null;
      let depth = 0;
      let inStr = false;
      let esc = false;
      let endIdx = -1;
      for (let i = startIdx; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
        } else {
          if (ch === '"') inStr = true;
          else if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              endIdx = i;
              break;
            }
          }
        }
      }
      if (endIdx < 0) return null;
      try {
        const obj = JSON.parse(s.slice(startIdx, endIdx + 1));
        if (obj && typeof obj === 'object' && obj.summary && Array.isArray(obj.items)) {
          const prefix = s.slice(0, startIdx).replace(/[\s,]+$/g, '').trim();
          const tail = s.slice(endIdx + 1).replace(/^[\s,]+/g, '').trim();
          const suffix = [prefix, tail].filter(Boolean).join(', ');
          return {
            summary: (obj.summary && obj.summary.caption) ? String(obj.summary.caption) : '',
            canvas: (obj.summary && Array.isArray(obj.summary.canvas)) ? obj.summary.canvas : null,
            items: obj.items.map(it => ({
              label: String((it && it.label) || 'character'),
              bbox: Array.isArray(it && it.bbox) ? it.bbox : [0, 0, 1000, 1000],
              caption: String((it && it.caption) || '')
            })),
            suffix
          };
        }
      } catch (_) {
        // try next '{'
      }
      searchFrom = startIdx + 1;
    }
    return null;
  }

  function mapConcatSeparator(raw) {
    if (raw === null || raw === undefined) return ', ';
    const s = String(raw);
    if (s === '逗号+空格') return ', ';
    if (s === '逗号') return ',';
    if (s === '换行') return '\n';
    if (s === '空格') return ' ';
    if (s === '无' || s === '空') return '';
    return s;
  }

  function isLink(v) {
    return Array.isArray(v) && v.length === 2 && (typeof v[0] === 'string' || typeof v[0] === 'number') && typeof v[1] === 'number';
  }

  function parseComfyPromptGraph(graph, imgW, imgH) {
    const result = {
      source: 'comfyui',
      pipeline: 'moss',
      positive: '',
      negative: '',
      moss_layout: null,
      unet_name: '',
      ckpt_name: '',
      clip_name: '',
      clip_type: '',
      vae_name: '',
      dmd_enabled: false,
      dmd_lora: '',
      dmd_strength: 1.0,
      loras: [],
      steps: null,
      cfg: null,
      sampler_name: '',
      scheduler: '',
      seed: null,
      width: imgW || null,
      height: imgH || null,
      aura_shift: null,
      note: ''
    };

    const nodes = graph || {};
    const nodeIds = Object.keys(nodes);

    function resolveValue(val, depth) {
      if (depth > 25) return '';
      if (val === null || val === undefined) return '';
      if (!isLink(val)) return val;
      const nid = String(val[0]);
      const slot = val[1];
      const node = nodes[nid];
      if (!node || typeof node !== 'object') return '';
      const ct = String(node.class_type || '');
      const inp = node.inputs || {};

      // Conditional switch (e.g. ComfySwitchNode)
      if ('switch' in inp && ('on_true' in inp || 'on_false' in inp)) {
        const swVal = resolveValue(inp.switch, depth + 1);
        const branch = swVal ? inp.on_true : inp.on_false;
        return resolveValue(branch, depth + 1);
      }

      // ShowText|pysssss / PreviewAny often cache the evaluated final text in text_0
      if (ct === 'ShowText|pysssss' || ct.includes('ShowText') || ct === 'PreviewAny') {
        if (typeof inp.text_0 === 'string' && inp.text_0.trim()) return inp.text_0;
        if (inp.text !== undefined) return resolveValue(inp.text, depth + 1);
        if (inp.source !== undefined) return resolveValue(inp.source, depth + 1);
      }

      // MOSSImageLayoutPromptAdvance / MOSSImageLayoutPrompt: slot 0=prompt, 1=width, 2=height
      if (ct === 'MOSSImageLayoutPromptAdvance' || ct.includes('MOSSImageLayoutPrompt')) {
        if (slot === 1) return resolveValue(inp.width ?? 0, depth + 1);
        if (slot === 2) return resolveValue(inp.height ?? 0, depth + 1);

        const layoutRaw = String(resolveValue(inp.layout ?? '', depth + 1) || '');
        if (layoutRaw.trim().startsWith('{')) {
          try {
            const lobj = JSON.parse(layoutRaw);
            if (lobj && typeof lobj === 'object') {
              const items = Array.isArray(lobj.items) ? lobj.items : [];
              if (items.length) return layoutRaw;
              const cap = (lobj.summary && typeof lobj.summary === 'object') ? lobj.summary.caption : '';
              if (typeof cap === 'string' && cap.trim()) return cap.trim();
            }
          } catch (_) {
            // fall through to field-by-field parsing
          }
          if (layoutRaw.trim()) return layoutRaw;
        }

        const summary = resolveValue(inp.summary_caption || inp.summary || inp.caption || '', depth + 1);
        const suffix = resolveValue(inp.suffix || inp.style_suffix || '', depth + 1);
        const items = [];
        for (let i = 1; i <= 8; i++) {
          const cap = resolveValue(inp['item_' + i + '_caption'] || inp['caption_' + i] || '', depth + 1);
          if (cap && String(cap).trim()) {
            items.push({
              label: String(resolveValue(inp['item_' + i + '_label'] || 'character', depth + 1) || 'character'),
              bbox: [-360, -320, 340, 320],
              caption: String(cap).trim()
            });
          }
        }
        if (summary || items.length) {
          const obj = {
            summary: { canvas: 'single', caption: String(summary || '') },
            items,
            bbox_coord_space: 'abs_centralized',
            bbox_format: 'yxyx'
          };
          return JSON.stringify(obj) + (suffix ? ', ' + String(suffix) : '');
        }
      }

      // ZmlPowerLoraLoader slot 5 emits trigger words from enabled entries
      if (ct === 'ZmlPowerLoraLoader' && slot === 5) {
        try {
          const zdata = JSON.parse(inp.lora_loader_data || '{}');
          const entries = Array.isArray(zdata.entries) ? zdata.entries : [];
          const triggers = entries
            .filter(e => e && typeof e === 'object' && e.item_type === 'lora' && e.enabled === true)
            .map(e => String(e.custom_text || '').trim())
            .filter(Boolean);
          return triggers.join(', ');
        } catch (_) {
          return '';
        }
      }

      // ResolutionPreset: slot 0 = width, slot 1 = height
      if (ct === 'ResolutionPreset' || (typeof inp.resolution_json === 'string' && inp.resolution_json.trim().startsWith('{'))) {
        try {
          const rj = JSON.parse(inp.resolution_json);
          if (rj && typeof rj === 'object') {
            if (slot === 1 && rj.height) return Number(rj.height);
            if (rj.width) return Number(rj.width);
          }
        } catch (_) {
          // ignore
        }
      }

      if (
        ct === 'StringConcatenate' ||
        ct === 'Text Concatenate' ||
        ct === 'DanbooruTextConcat' ||
        ct.includes('Concatenate') ||
        ct.includes('TextConcat')
      ) {
        const sepRaw = inp.delimiter !== undefined
          ? resolveValue(inp.delimiter, depth + 1)
          : (inp.separator !== undefined ? resolveValue(inp.separator, depth + 1) : ', ');
        const delim = mapConcatSeparator(sepRaw);
        const parts = [];
        const keys = Object.keys(inp)
          .filter(k => /^(string|text|str)_?[a-z0-9]+$/i.test(k))
          .sort((a, b) => {
            const ma = a.match(/(\d+)$/);
            const mb = b.match(/(\d+)$/);
            if (ma && mb) return Number(ma[1]) - Number(mb[1]);
            return a.localeCompare(b);
          });
        keys.forEach(k => {
          const v = resolveValue(inp[k], depth + 1);
          if (v !== null && v !== undefined && String(v).trim()) parts.push(String(v).trim());
        });
        return parts.join(delim);
      }

      if (ct.includes('List of strings') || ct.includes('StringList')) {
        const delimRaw = resolveValue(inp.delimiter ?? ',', depth + 1);
        const delim = typeof delimRaw === 'string' ? delimRaw : ',';
        const parts = [];
        for (let i = 1; i <= 16; i++) {
          const k = 'string_' + i;
          if (k in inp) {
            const v = resolveValue(inp[k], depth + 1);
            if (v !== null && v !== undefined && String(v).trim()) parts.push(String(v).trim());
          }
        }
        return parts.join(delim);
      }

      if (ct === 'ComfySwitchNode' || ct.includes('Switch')) {
        const sel = Number(resolveValue(inp.select || inp.index || 1, depth + 1)) || 1;
        const candidate = inp['input' + sel] || inp['on_true'] || inp['text_a'] || inp['string_a'];
        if (candidate !== undefined) return resolveValue(candidate, depth + 1);
      }

      if (ct === 'easy seed' || ct.includes('Seed')) {
        const s = inp.seed !== undefined ? inp.seed : (inp.value !== undefined ? inp.value : inp.noise_seed);
        if (s !== undefined) return resolveValue(s, depth + 1);
      }

      const directKeys = ['text_0', 'text', 'string', 'value', 'prompt', 'positive', 'negative', 'seed', 'noise_seed', 'width', 'height', 'steps', 'cfg'];
      for (const k of directKeys) {
        if (inp[k] !== undefined) {
          const resolved = resolveValue(inp[k], depth + 1);
          if (resolved !== '' && resolved !== null && resolved !== undefined) return resolved;
        }
      }
      if (slot === 0 && inp.a !== undefined) return resolveValue(inp.a, depth + 1);
      return '';
    }

    function traceConditioning(val, isNegative, depth) {
      if (depth > 25 || !isLink(val)) return '';
      const node = nodes[String(val[0])];
      if (!node || typeof node !== 'object') return '';
      const slot = Number(val[1]) || 0;
      const ct = String(node.class_type || '');
      const inp = node.inputs || {};

      if (ct === 'ConditioningZeroOut') return '';

      if ('switch' in inp && ('on_true' in inp || 'on_false' in inp)) {
        const swVal = resolveValue(inp.switch, depth + 1);
        const branch = swVal ? inp.on_true : inp.on_false;
        return traceConditioning(branch, isNegative, depth + 1);
      }

      if (ct === 'BSKMultimodalRefEncode' || ('prompt' in inp && !('conditioning' in inp))) {
        if (slot === 1 || isNegative) {
          const negVal = inp.negative_prompt || inp.negative || '';
          return negVal ? String(resolveValue(negVal, depth + 1) || '').trim() : '';
        }
        return String(resolveValue(inp.prompt ?? '', depth + 1) || '').trim();
      }

      if (
        ct.includes('CLIPTextEncode') ||
        ct.includes('TextEncode') ||
        ct.includes('Multimodal') ||
        ct === 'easy positive' ||
        ct === 'easy negative'
      ) {
        const field = inp.text !== undefined ? inp.text : (inp.prompt !== undefined ? inp.prompt : (inp.positive !== undefined ? inp.positive : inp.negative));
        if (field !== undefined) {
          const t = resolveValue(field, depth + 1);
          if (typeof t === 'string' && t.trim()) return t.trim();
        }
      }

      for (const k of ['conditioning', 'conditioning_1', 'conditioning_to', 'positive', 'negative', 'cond']) {
        if (isLink(inp[k])) {
          const t = traceConditioning(inp[k], isNegative, depth + 1);
          if (t) return t;
        }
      }
      return '';
    }

    const lorasSeen = new Set();
    function pushLora(name, sm, sc) {
      if (!name || typeof name !== 'string') return;
      const clean = name.trim();
      if (!clean || clean.toLowerCase() === 'none') return;
      const smNum = Number.isFinite(Number(sm)) ? Number(sm) : 1.0;
      const scNum = Number.isFinite(Number(sc)) ? Number(sc) : smNum;
      const key = clean + '|' + smNum + '|' + scNum;
      if (lorasSeen.has(key)) return;
      lorasSeen.add(key);
      if (/dmd/i.test(clean)) {
        result.dmd_enabled = true;
        result.dmd_lora = clean;
        result.dmd_strength = smNum;
      } else {
        result.loras.push({
          name: clean,
          strength_model: smNum,
          strength_clip: scNum,
          enabled: true
        });
      }
    }

    for (const id of nodeIds) {
      const node = nodes[id];
      if (!node || typeof node !== 'object') continue;
      const ct = String(node.class_type || '');
      const inp = node.inputs || {};

      if (ct === 'UNETLoader' || ct === 'UnetLoaderGGUF' || ct.includes('UNETLoader')) {
        if (inp.unet_name && !result.unet_name) result.unet_name = String(inp.unet_name);
      } else if (ct === 'CheckpointLoaderSimple' || ct.includes('CheckpointLoader')) {
        if (inp.ckpt_name && !result.ckpt_name) {
          result.ckpt_name = String(inp.ckpt_name);
          if (!result.unet_name) result.pipeline = 'checkpoint';
        }
      } else if (ct === 'CLIPLoader' || ct === 'DualCLIPLoader' || ct.includes('CLIPLoader')) {
        if (inp.clip_name && !result.clip_name) result.clip_name = String(inp.clip_name);
        if (inp.type && !result.clip_type) result.clip_type = String(inp.type);
      } else if (ct === 'VAELoader') {
        if (inp.vae_name && !result.vae_name) result.vae_name = String(inp.vae_name);
      } else if (ct === 'ModelSamplingAuraFlow') {
        if (inp.shift !== undefined) result.aura_shift = Number(resolveValue(inp.shift, 0));
      } else if (ct === 'LoraLoaderModelOnly') {
        pushLora(inp.lora_name, inp.strength_model ?? 1.0, 0);
      } else if (ct === 'LoraLoader') {
        pushLora(inp.lora_name, inp.strength_model ?? 1.0, inp.strength_clip ?? inp.strength_model ?? 1.0);
      } else if (ct === 'Power Lora Loader (rgthree)' || ct === 'Lora Loader Stack (rgthree)') {
        Object.keys(inp).forEach(k => {
          const v = inp[k];
          if (v && typeof v === 'object' && v.on && v.lora) {
            pushLora(v.lora, v.strength ?? 1.0, v.strengthTwo ?? v.strength ?? 1.0);
          }
        });
      } else if (ct === 'Lora Loader (LoraManager)' || ct.includes('LoraManager')) {
        const lorasObj = inp.loras;
        const entries = Array.isArray(lorasObj)
          ? lorasObj
          : (lorasObj && typeof lorasObj === 'object' && Array.isArray(lorasObj.__value__) ? lorasObj.__value__ : null);
        if (entries && entries.length) {
          entries.forEach(e => {
            if (!e || typeof e !== 'object') return;
            if (e.active === false) return;
            const nm = e.name || e.lora || e.lora_name;
            if (nm) {
              const sm = e.strength ?? e.weight ?? 1.0;
              const sc = e.clipStrength ?? e.clip_weight ?? sm;
              pushLora(String(nm), sm, sc);
            }
          });
        } else if (typeof inp.text === 'string') {
          const re = /<lora:([^:>]+):([0-9.-]+)(?::([0-9.-]+))?>/gi;
          let m;
          while ((m = re.exec(inp.text)) !== null) {
            pushLora(m[1], Number(m[2]) || 1.0, Number(m[3] || m[2]) || 1.0);
          }
        }
      } else if (ct === 'ZmlPowerLoraLoader' || ct.includes('PowerLoraLoader')) {
        const dataRaw = inp.lora_loader_data;
        if (dataRaw !== undefined && !isLink(dataRaw) && typeof dataRaw === 'string' && dataRaw.trim().startsWith('{')) {
          try {
            const zdata = JSON.parse(dataRaw);
            const entries = Array.isArray(zdata.entries) ? zdata.entries : [];
            entries.forEach(e => {
              if (!e || typeof e !== 'object') return;
              if (e.item_type === 'lora' && e.enabled === true && e.lora_name) {
                const sm = Number(e.weight ?? e.strength_model ?? e.strength ?? 1.0);
                const sc = Number(e.clip_weight ?? e.strength_clip ?? sm);
                pushLora(String(e.lora_name), sm, sc);
              }
            });
          } catch (_) {
            // fall through
          }
        }
        Object.keys(inp).forEach(k => {
          const v = inp[k];
          if (v && typeof v === 'object' && !Array.isArray(v) && (v.on || v.enabled) && (v.lora || v.name)) {
            pushLora(v.lora || v.name, v.strength ?? v.strength_model ?? 1.0, v.strength_clip ?? v.strength ?? 1.0);
          }
        });
        for (let i = 1; i <= 20; i++) {
          const on = inp['lora_' + i + '_on'] ?? inp['enable_' + i] ?? inp['on_' + i];
          const nm = inp['lora_' + i + '_name'] ?? inp['lora_name_' + i] ?? inp['lora_' + i];
          if (on && typeof nm === 'string') {
            const sm = inp['lora_' + i + '_strength'] ?? inp['strength_model_' + i] ?? inp['strength_' + i] ?? 1.0;
            const sc = inp['lora_' + i + '_clip_strength'] ?? inp['strength_clip_' + i] ?? sm;
            pushLora(nm, sm, sc);
          }
        }
      } else if (ct === 'EmptyFlux2LatentImage' || ct === 'EmptySD3LatentImage' || ct === 'EmptyLatentImage') {
        const w = Number(resolveValue(inp.width, 0));
        const h = Number(resolveValue(inp.height, 0));
        if (w > 0 && h > 0) {
          result.width = w;
          result.height = h;
        }
      }
    }

    // Parse sampler nodes prioritizing full-denoise base generation pass over hires-fix pass
    // 扫描二阶段 LatentUpscaleBy 放大参数
    let hiresScale = null;
    let hiresMethod = '';
    for (const id of nodeIds) {
      const node = nodes[id];
      if (!node || typeof node !== 'object') continue;
      if (String(node.class_type || '') === 'LatentUpscaleBy') {
        const inp = node.inputs || {};
        const sc = Number(resolveValue(inp.scale_by, 0));
        if (Number.isFinite(sc) && sc > 1.0) hiresScale = sc;
        if (inp.upscale_method) hiresMethod = String(resolveValue(inp.upscale_method, 0));
      }
    }

    const samplerNodes = nodeIds
      .map(id => ({ id, node: nodes[id] }))
      .filter(({ node }) => node && typeof node === 'object' && (String(node.class_type || '').includes('KSampler') || String(node.class_type || '').includes('SamplerCustom')))
      .sort((a, b) => {
        const da = Number(resolveValue((a.node.inputs || {}).denoise ?? 1.0, 0));
        const db = Number(resolveValue((b.node.inputs || {}).denoise ?? 1.0, 0));
        const pa = Number.isFinite(da) && da >= 0.99 ? 0 : 1;
        const pb = Number.isFinite(db) && db >= 0.99 ? 0 : 1;
        if (pa !== pb) return pa - pb;
        return (Number(a.id) || 0) - (Number(b.id) || 0);
      });
    let primarySamplerSeen = false;
    let primarySamplerId = '';
    const positiveEncodeIds = [];
    const negativeEncodeIds = [];
    const collectCondNodeIds = (ref, out, visited, depth) => {
      if (!isLink(ref) || depth > 10) return;
      const nid = String(ref[0]);
      if (visited.has(nid)) return;
      visited.add(nid);
      const nd = nodes[nid];
      if (!nd || typeof nd !== 'object') return;
      const ct = String(nd.class_type || '');
      const inp = nd.inputs || {};
      if (ct === 'CLIPTextEncode' || ct === 'BSKMultimodalRefEncode' || ct.includes('CLIPTextEncode') || ct === 'MOSSImageLayoutPromptAdvance' || ct.includes('MOSSImageLayoutPrompt')) {
        if (out.indexOf(nid) < 0) out.push(nid);
        return;
      }
      ['conditioning', 'conditioning_1', 'conditioning_2', 'positive', 'negative', 'cond'].forEach(k => {
        if (isLink(inp[k])) collectCondNodeIds(inp[k], out, visited, depth + 1);
      });
    };
    for (const { id, node } of samplerNodes) {
      const inp = node.inputs || {};
      const dn = Number(resolveValue(inp.denoise ?? 1.0, 0));
      const isSecondPass = primarySamplerSeen && Number.isFinite(dn) && dn < 0.99;
      if (isSecondPass && !result.hires) {
        result.hires = {
          enabled: true,
          scale_by: hiresScale || 1.3,
          upscale_method: hiresMethod || 'nearest-exact',
          steps: inp.steps !== undefined ? Number(resolveValue(inp.steps, 0)) : 10,
          cfg: inp.cfg !== undefined ? Number(resolveValue(inp.cfg, 0)) : result.cfg,
          sampler_name: inp.sampler_name ? String(resolveValue(inp.sampler_name, 0)) : '',
          scheduler: inp.scheduler ? String(resolveValue(inp.scheduler, 0)) : '',
          denoise: dn
        };
        continue;
      }
      if (!primarySamplerSeen) primarySamplerId = String(id);
      primarySamplerSeen = true;
      if (result.steps === null && inp.steps !== undefined) result.steps = Number(resolveValue(inp.steps, 0));
      if (result.cfg === null && inp.cfg !== undefined) result.cfg = Number(resolveValue(inp.cfg, 0));
      if (!result.sampler_name && inp.sampler_name) result.sampler_name = String(resolveValue(inp.sampler_name, 0));
      if (!result.scheduler && inp.scheduler) result.scheduler = String(resolveValue(inp.scheduler, 0));
      const rawSeed = inp.seed !== undefined ? inp.seed : inp.noise_seed;
      if (result.seed === null && rawSeed !== undefined) result.seed = Number(resolveValue(rawSeed, 0));
      if (!result.positive && isLink(inp.positive)) result.positive = traceConditioning(inp.positive, false, 0);
      if (!result.negative && isLink(inp.negative)) result.negative = traceConditioning(inp.negative, true, 0);
      if (isLink(inp.positive)) collectCondNodeIds(inp.positive, positiveEncodeIds, new Set(), 0);
      if (isLink(inp.negative)) collectCondNodeIds(inp.negative, negativeEncodeIds, new Set(), 0);
    }
    if ((result.unet_name && /anima/i.test(result.unet_name)) || result.clip_type === 'lumina2') {
      result.pipeline = 'anima';
    }

    // Fallback if positive wasn't linked via KSampler
    if (!result.positive) {
      for (const id of nodeIds) {
        const node = nodes[id];
        if (!node || typeof node !== 'object') continue;
        const ct = String(node.class_type || '');
        const inp = node.inputs || {};
        if (ct === 'easy positive' && inp.positive) {
          result.positive = String(resolveValue(inp.positive, 0)).trim();
          break;
        }
        if ((ct === 'MOSSImageLayoutPromptAdvance' || ct.includes('MOSSImageLayoutPrompt')) && typeof inp.layout === 'string' && inp.layout.trim().startsWith('{')) {
          result.positive = inp.layout.trim();
          break;
        }
        if ((ct === 'CLIPTextEncode' || ct === 'BSKMultimodalRefEncode') && inp.text) {
          const txt = String(resolveValue(inp.text, 0)).trim();
          if (!txt) continue;
          if (/worst quality|low quality|bad anatomy/i.test(txt)) {
            if (!result.negative) result.negative = txt;
          } else if (txt.length > result.positive.length) {
            result.positive = txt;
          }
        }
      }
    }

    if (result.unet_name && /anima/i.test(result.unet_name)) {
      result.pipeline = 'anima';
    } else if (!result.unet_name && result.ckpt_name) {
      result.pipeline = 'checkpoint';
    }

    if (result.positive) {
      result.moss_layout = tryParseMossPrompt(result.positive);
    }
    // 保留原图完整 ComfyUI API 工作流及关键节点索引，用于 1:1 原图直跑模式
    const uniqNodeTypes = [];
    const latentIds = [];
    const saveIds = [];
    nodeIds.forEach(id => {
      const nd = nodes[id];
      if (!nd || typeof nd !== 'object' || !nd.class_type) return;
      const ct = String(nd.class_type);
      if (uniqNodeTypes.indexOf(ct) < 0) uniqNodeTypes.push(ct);
      if (ct.includes('Empty') && ct.includes('Latent')) latentIds.push(String(id));
      if (ct === 'SaveImage' || ct === 'PreviewImage') saveIds.push(String(id));
    });
    result.raw_graph = JSON.parse(JSON.stringify(nodes));
    result.raw_graph_meta = {
      node_count: nodeIds.length,
      node_types: uniqNodeTypes,
      primary_sampler_id: primarySamplerId,
      sampler_ids: samplerNodes.map(x => String(x.id)),
      positive_encode_ids: positiveEncodeIds,
      negative_encode_ids: negativeEncodeIds,
      latent_node_ids: latentIds,
      save_node_ids: saveIds
    };
    if (!result.positive && !result.unet_name && !result.ckpt_name) {
      result.note = '检测到 ComfyUI 工作流，但未包含生图提示词或采样节点（可能是纯放大/后处理图）。';
    }
    return result;
  }

  function parseA1111Parameters(raw, imgW, imgH) {
    const text = String(raw || '').trim();
    const result = {
      source: 'a1111',
      pipeline: 'checkpoint',
      positive: '',
      negative: '',
      moss_layout: null,
      unet_name: '',
      ckpt_name: '',
      clip_name: '',
      clip_type: '',
      vae_name: '',
      dmd_enabled: false,
      dmd_lora: '',
      dmd_strength: 1.0,
      loras: [],
      steps: null,
      cfg: null,
      sampler_name: '',
      scheduler: '',
      seed: null,
      width: imgW || null,
      height: imgH || null,
      aura_shift: null,
      note: ''
    };

    const stepsIdx = text.search(/(?:^|\n|,\s*)Steps:\s*\d+/i);
    let head = stepsIdx >= 0 ? text.slice(0, stepsIdx) : text;
    const tail = stepsIdx >= 0 ? text.slice(stepsIdx).replace(/^[,\s]+/, '') : '';

    const negMatch = head.match(/(?:^|\n)Negative prompt:\s*/i);
    if (negMatch) {
      result.positive = head.slice(0, negMatch.index).trim();
      result.negative = head.slice(negMatch.index + negMatch[0].length).trim();
    } else {
      result.positive = head.trim();
    }

    // Extract inline <lora:name:weight>
    const loraRe = /<lora:([^:>]+):([0-9.-]+)(?::([0-9.-]+))?>/gi;
    let m;
    while ((m = loraRe.exec(result.positive)) !== null) {
      result.loras.push({
        name: m[1].trim() + (m[1].endsWith('.safetensors') ? '' : '.safetensors'),
        strength_model: Number(m[2]) || 1.0,
        strength_clip: Number(m[3] || m[2]) || 1.0,
        enabled: true
      });
    }

    const kv = {};
    tail.split(/,\s*(?=[A-Za-z0-9 _-]+:)/).forEach(part => {
      const idx = part.indexOf(':');
      if (idx > 0) {
        kv[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
      }
    });
    if (kv.steps) result.steps = Number(kv.steps);
    if (kv['cfg scale']) result.cfg = Number(kv['cfg scale']);
    if (kv.sampler) result.sampler_name = kv.sampler;
    if (kv['schedule type']) result.scheduler = kv['schedule type'];
    if (kv.seed) result.seed = Number(kv.seed);
    if (kv.model) result.ckpt_name = kv.model;
    if (kv.size && /^\d+x\d+$/.test(kv.size)) {
      const [w, h] = kv.size.split('x').map(Number);
      result.width = w;
      result.height = h;
    }
    result.moss_layout = tryParseMossPrompt(result.positive);
    return result;
  }

  function parseNovelAI(chunks, imgW, imgH) {
    try {
      const comment = JSON.parse(chunks.Comment);
      return {
        source: 'novelai',
        pipeline: 'moss',
        positive: String(comment.prompt || chunks.Description || '').trim(),
        negative: String(comment.uc || '').trim(),
        moss_layout: null,
        unet_name: '',
        ckpt_name: '',
        clip_name: '',
        clip_type: '',
        vae_name: '',
        dmd_enabled: false,
        dmd_lora: '',
        dmd_strength: 1.0,
        loras: [],
        steps: Number(comment.steps) || null,
        cfg: Number(comment.scale) || null,
        sampler_name: String(comment.sampler || ''),
        scheduler: '',
        seed: comment.seed !== undefined ? Number(comment.seed) : null,
        width: Number(comment.width) || imgW || null,
        height: Number(comment.height) || imgH || null,
        aura_shift: null,
        note: ''
      };
    } catch (_) {
      return null;
    }
  }

  async function parsePngFile(fileOrBuffer) {
    const buf = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
    const { width, height, textChunks } = await readPngChunks(buf);

    if (textChunks.prompt) {
      try {
        const graph = JSON.parse(textChunks.prompt);
        if (graph && typeof graph === 'object') {
          return parseComfyPromptGraph(graph, width, height);
        }
      } catch (_) {
        // fall through
      }
    }

    if (textChunks.parameters) {
      return parseA1111Parameters(textChunks.parameters, width, height);
    }

    if (textChunks.Comment) {
      const nai = parseNovelAI(textChunks, width, height);
      if (nai) return nai;
    }

    if (textChunks.workflow) {
      return {
        source: 'comfyui_ui_only',
        pipeline: 'moss',
        positive: '',
        negative: '',
        moss_layout: null,
        unet_name: '',
        ckpt_name: '',
        clip_name: '',
        clip_type: '',
        vae_name: '',
        dmd_enabled: false,
        dmd_lora: '',
        dmd_strength: 1.0,
        loras: [],
        steps: null,
        cfg: null,
        sampler_name: '',
        scheduler: '',
        seed: null,
        width,
        height,
        aura_shift: null,
        note: '该图片仅含 ComfyUI UI 连线（workflow）而缺少 API prompt，无法自动提取完整提示词。'
      };
    }

    return {
      source: 'none',
      pipeline: 'moss',
      positive: '',
      negative: '',
      moss_layout: null,
      unet_name: '',
      ckpt_name: '',
      clip_name: '',
      clip_type: '',
      vae_name: '',
      dmd_enabled: false,
      dmd_lora: '',
      dmd_strength: 1.0,
      loras: [],
      steps: null,
      cfg: null,
      sampler_name: '',
      scheduler: '',
      seed: null,
      width,
      height,
      aura_shift: null,
      note: '该 PNG 未嵌入任何生成元数据（可能经过聊天软件压缩或二次保存）。'
    };
  }

  global.MossPngParser = {
    parsePngFile,
    tryParseMossPrompt
  };
})(window);
