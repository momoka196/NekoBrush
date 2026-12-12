(function (global) {
  'use strict';

  const KEYS = {
    CONFIG: 'moss_mobile_config_v1',
    CHARS: 'moss_mobile_chars_v1',
    WORKBENCH: 'moss_mobile_workbench_v1',
    VISION_API: 'moss_mobile_vision_api_v1',
    SEED_PHOEBE: 'moss_mobile_seeded_phoebe_v1',
    ACTIVE_JOBS: 'moss_mobile_active_jobs_v1'
  };

  const DB_NAME = 'moss_studio_mobile_db';
  const DB_VERSION = 2;
  const STORE_GALLERY = 'gallery';
  const STORE_PROMPTS = 'prompts';

  const FALLBACK_CONFIG = {
    remote: {
      name: 'RTX 5050 算力机',
      comfy_url: 'http://192.168.1.100:8188',
      tunnel_url: '',
      tunnel_key: '',
      active_mode: 'lan',
      auto_fallback: true,
      terminal_url: ''
    },
    default_preset_id: 'moss_c_group_8step',
    presets: [
      {
        id: 'moss_c_group_8step',
        name: 'MOSS C组 · 8步DMD极速',
        pipeline: 'moss',
        unet_name: 'moss_image_sft_int8_convrot.safetensors',
        weight_dtype: 'default',
        clip_name: 'qwen3.5_9b_w4a8_gptq.safetensors',
        clip_type: 'moss_image',
        vae_name: 'flux2-vae.safetensors',
        ckpt_name: '',
        dmd_enabled: true,
        dmd_lora: 'moss_image_sft_8steps_dmd_lora.safetensors',
        dmd_strength: 1.0,
        loras: [],
        steps: 8,
        cfg: 1.0,
        sampler_name: 'euler',
        scheduler: 'simple',
        aura_shift: 3.0,
        width: 896,
        height: 1184
      }
    ],
    lora_combos: []
  };

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function normalizeConfig(raw) {
    const base = deepClone(FALLBACK_CONFIG);
    if (!raw || typeof raw !== 'object') return base;
    const remote = Object.assign({}, base.remote, raw.remote || {});
    if (typeof raw.comfy_url === 'string' && raw.comfy_url.trim()) {
      remote.comfy_url = raw.comfy_url.trim();
    }
    remote.comfy_url = String(remote.comfy_url || 'http://192.168.1.100:8188').trim().replace(/\/+$/, '');
    remote.tunnel_url = String(remote.tunnel_url || '').trim().replace(/\/+$/, '');
    remote.tunnel_key = String(remote.tunnel_key || '').trim();
    remote.terminal_url = String(remote.terminal_url || '').trim().replace(/\/+$/, '');
    remote.active_mode = remote.active_mode === 'tunnel' ? 'tunnel' : 'lan';
    remote.auto_fallback = remote.auto_fallback !== false;
    return {
      remote,
      auto_save_gallery: Boolean(raw.auto_save_gallery),
      default_preset_id: raw.default_preset_id || base.default_preset_id,
      presets: Array.isArray(raw.presets) && raw.presets.length ? raw.presets : base.presets,
      lora_combos: Array.isArray(raw.lora_combos) ? raw.lora_combos : []
    };
  }

  // 内置收藏与本地收藏合并：内置为准（改名、新增立即生效），本地自建的追加在后面。
  function mergeBuiltinCombos(localCfg, builtinCfg) {
    const builtin = Array.isArray(builtinCfg.lora_combos) ? builtinCfg.lora_combos : [];
    const local = Array.isArray(localCfg.lora_combos) ? localCfg.lora_combos : [];
    const builtinIds = new Set(builtin.map((c) => (c && (c.id || c.name)) || ''));
    const out = builtin.filter((c) => c && (c.id || c.name)).map((c) => deepClone(c));
    local.forEach((c) => {
      const key = (c && (c.id || c.name)) || '';
      if (key && !builtinIds.has(key)) out.push(c);
    });
    return out;
  }

  async function loadConfig() {
    let localRaw = null;
    try {
      const cached = localStorage.getItem(KEYS.CONFIG);
      if (cached) localRaw = JSON.parse(cached);
    } catch (e) {
      console.warn('loadConfig localStorage failed:', e);
    }
    let builtinRaw = null;
    try {
      const resp = await fetch('data/default_config.json', { cache: 'no-store' });
      if (resp.ok) builtinRaw = await resp.json();
    } catch (e) {
      console.warn('loadConfig default_config.json failed:', e);
    }
    if (localRaw) {
      try {
        const cfg = normalizeConfig(localRaw);
        if (builtinRaw) {
          cfg.lora_combos = mergeBuiltinCombos(cfg, builtinRaw);
          if (!cfg.default_preset_id && builtinRaw.default_preset_id) {
            cfg.default_preset_id = builtinRaw.default_preset_id;
          }
        }
        saveConfig(cfg);
        return cfg;
      } catch (e) {
        console.warn('loadConfig merge failed, fallback to local:', e);
        try { return normalizeConfig(localRaw); } catch (e2) { /* fall through */ }
      }
    }
    if (builtinRaw) {
      try {
        const cfg = normalizeConfig(builtinRaw);
        saveConfig(cfg);
        return cfg;
      } catch (e) {
        console.warn('loadConfig builtin failed:', e);
      }
    }
    const fallback = normalizeConfig(null);
    try { saveConfig(fallback); } catch (e) { /* ignore */ }
    return fallback;
  }

  function saveConfig(cfg) {
    const normalized = normalizeConfig(cfg);
    localStorage.setItem(KEYS.CONFIG, JSON.stringify(normalized));
    return normalized;
  }

  function mergeDesktopConfig(currentCfg, importedRaw) {
    const cur = normalizeConfig(currentCfg);
    if (!importedRaw || typeof importedRaw !== 'object') {
      throw new Error('无效的 JSON 配置文件');
    }
    const impRemote = importedRaw.remote && typeof importedRaw.remote === 'object' ? importedRaw.remote : {};
    ['name', 'comfy_url', 'tunnel_url', 'tunnel_key', 'terminal_url'].forEach((k) => {
      if (typeof impRemote[k] === 'string' && impRemote[k].trim()) {
        cur.remote[k] = impRemote[k].trim().replace(/\/+$/, '');
      }
    });
    if (impRemote.active_mode === 'lan' || impRemote.active_mode === 'tunnel') {
      cur.remote.active_mode = impRemote.active_mode;
    }
    if (typeof impRemote.auto_fallback === 'boolean') {
      cur.remote.auto_fallback = impRemote.auto_fallback;
    }
    if (Array.isArray(importedRaw.presets) && importedRaw.presets.length) {
      cur.presets = importedRaw.presets;
    }
    if (Array.isArray(importedRaw.lora_combos) && importedRaw.lora_combos.length) {
      const byId = new Map();
      cur.lora_combos.forEach(c => byId.set(c.id || c.name, c));
      importedRaw.lora_combos.forEach(c => byId.set(c.id || c.name, c));
      cur.lora_combos = Array.from(byId.values());
    }
    if (importedRaw.default_preset_id) {
      cur.default_preset_id = importedRaw.default_preset_id;
    }
    const impApi = importedRaw.vision_api && typeof importedRaw.vision_api === 'object' ? importedRaw.vision_api : null;
    if (impApi) {
      const nextApi = Object.assign({}, loadVisionApiConfig() || {});
      ['engine', 'apiPreset', 'apiBaseUrl', 'apiModel', 'apiKey', 'apiFormat'].forEach((k) => {
        if (typeof impApi[k] === 'string' && impApi[k].trim()) nextApi[k] = impApi[k].trim();
      });
      saveVisionApiConfig(nextApi);
    }
    return saveConfig(cur);
  }

  const PHOEBE_CHAR_CARD = {
    id: 'char_phoebe_blonde',
    name: '菲比（黄毛）',
    trigger: '金发 · 紫瞳 · 蓝帽',
    prompt: 'Phoebe, a porcelain-skinned anime girl with very long wavy pale champagne-blonde hair, thick blunt bangs, and a neat side braid, wearing a small bright cyan five-petal flower hairclip. She has half-lidded violet-purple eyes with soft magenta-pink lower gradients and a serene, dreamy expression. She wears a wide-brimmed dark slate-blue hat with a matching ribbon bow, a high-neck black satin bodice with gold collar trim, a cobalt-blue flame brooch with gold filigree and thin silver chains, a crisp white long-sleeve blouse with wide gold-trimmed buttoned cuffs, a scalloped lace-trimmed white skirt over subtle cream-gold damask fabric, and white floral-lace thigh-high stockings.'
  };

  function loadCharacters() {
    let arr = [];
    try {
      const raw = localStorage.getItem(KEYS.CHARS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) arr = parsed;
      }
    } catch (e) {
      arr = [];
    }
    try {
      if (!localStorage.getItem(KEYS.SEED_PHOEBE)) {
        const exists = arr.some(c => c && (c.id === PHOEBE_CHAR_CARD.id || c.name === PHOEBE_CHAR_CARD.name));
        if (!exists) {
          arr.unshift(Object.assign({}, PHOEBE_CHAR_CARD, { created_at: Date.now() }));
          saveCharacters(arr);
        }
        localStorage.setItem(KEYS.SEED_PHOEBE, '1');
      }
    } catch (e) {
      // ignore storage errors
    }
    return arr;
  }

  function saveCharacters(list) {
    const clean = Array.isArray(list) ? list : [];
    localStorage.setItem(KEYS.CHARS, JSON.stringify(clean));
    return clean;
  }

  function decodeBase64Utf8(b64Str) {
    const cleaned = b64Str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = cleaned.length % 4;
    const padded = pad ? cleaned + '='.repeat(4 - pad) : cleaned;
    const binStr = atob(padded);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  function extractCharEntry(key, val) {
    if (!val) return null;
    if (typeof val === 'string') {
      return {
        id: 'char_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        name: String(key || '未命名角色').trim(),
        trigger: '',
        prompt: val.trim(),
        created_at: Date.now()
      };
    }
    if (typeof val === 'object') {
      const name = String(val.name || val.display_name || val.title || key || '未命名角色').trim();
      const prompt = String(
        val.prompt || val.caption || val.appearance || val.base || val.desc || val.description || ''
      ).trim();
      const trigger = String(val.trigger || val.alias || val.tag || val.note || '').trim();
      if (!name && !prompt) return null;
      return {
        id: String(val.id || ('char_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7))),
        name: name || '未命名角色',
        trigger,
        prompt,
        created_at: Date.now()
      };
    }
    return null;
  }

  function parseCharacterFile(text, filename) {
    let content = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!content) throw new Error('文件内容为空');

    let parsed = null;
    const lower = String(filename || '').toLowerCase();
    const looksJson = content.startsWith('{') || content.startsWith('[');
    if (!looksJson || lower.endsWith('.b64')) {
      try {
        const decoded = decodeBase64Utf8(content);
        parsed = JSON.parse(decoded);
      } catch (e) {
        if (looksJson) {
          parsed = JSON.parse(content);
        } else {
          throw new Error('无法解析 .b64 / JSON 角色卡文件：' + e.message);
        }
      }
    } else {
      parsed = JSON.parse(content);
    }

    const results = [];
    if (Array.isArray(parsed)) {
      parsed.forEach((item, idx) => {
        const entry = extractCharEntry('角色 ' + (idx + 1), item);
        if (entry && entry.prompt) results.push(entry);
      });
    } else if (parsed && typeof parsed === 'object') {
      const listField = parsed.characters || parsed.items || parsed.cards;
      if (Array.isArray(listField)) {
        listField.forEach((item, idx) => {
          const entry = extractCharEntry('角色 ' + (idx + 1), item);
          if (entry && entry.prompt) results.push(entry);
        });
      } else if (listField && typeof listField === 'object') {
        Object.keys(listField).forEach(k => {
          const entry = extractCharEntry(k, listField[k]);
          if (entry && entry.prompt) results.push(entry);
        });
      } else if (typeof parsed.prompt === 'string' || typeof parsed.caption === 'string') {
        const entry = extractCharEntry(parsed.name || filename, parsed);
        if (entry && entry.prompt) results.push(entry);
      } else {
        Object.keys(parsed).forEach(k => {
          const entry = extractCharEntry(k, parsed[k]);
          if (entry && entry.prompt) results.push(entry);
        });
      }
    }

    if (!results.length) {
      throw new Error('文件中未识别到有效角色卡条目（需要包含 name 与 prompt/caption/base 字段）');
    }
    return results;
  }

  function saveWorkbenchState(state) {
    try {
      localStorage.setItem(KEYS.WORKBENCH, JSON.stringify(state));
    } catch (e) {
      // ignore quota errors
    }
  }

  function loadWorkbenchState() {
    try {
      const raw = localStorage.getItem(KEYS.WORKBENCH);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveVisionApiConfig(cfg) {
    try {
      localStorage.setItem(KEYS.VISION_API, JSON.stringify(cfg || {}));
    } catch (e) {
      // ignore quota errors
    }
    return cfg || {};
  }

  function loadVisionApiConfig() {
    try {
      const raw = localStorage.getItem(KEYS.VISION_API);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  // IndexedDB Gallery & Prompt Vault
  let _dbPromise = null;

  function openGalleryDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_GALLERY)) {
          const store = db.createObjectStore(STORE_GALLERY, { keyPath: 'id' });
          store.createIndex('created_at', 'created_at', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_PROMPTS)) {
          const pStore = db.createObjectStore(STORE_PROMPTS, { keyPath: 'id' });
          pStore.createIndex('created_at', 'created_at', { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          _dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        reject(req.error);
      };
      req.onblocked = () => {
        _dbPromise = null;
        reject(new Error('本地数据库升级被阻塞，请关闭其他标签页后刷新'));
      };
    });
    return _dbPromise;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  function makeThumbnail(blob, maxWidth) {
    const limit = maxWidth || 360;
    return new Promise((resolve) => {
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = img.width > limit ? limit / img.width : 1;
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          let dataUrl = '';
          try {
            dataUrl = canvas.toDataURL('image/webp', 0.82);
          } catch (e) {
            dataUrl = canvas.toDataURL('image/jpeg', 0.82);
          }
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(url);
          resolve('');
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve('');
      };
      img.src = url;
    });
  }

  async function addGalleryItem(item) {
    const db = await openGalleryDB();
    const record = Object.assign(
      {
        id: 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        created_at: Date.now(),
        favorite: false
      },
      item
    );
    if (record.blob instanceof Blob && !record.thumb) {
      record.thumb = await makeThumbnail(record.blob, 360);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readwrite');
      tx.objectStore(STORE_GALLERY).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listGalleryItems() {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readonly');
      const req = tx.objectStore(STORE_GALLERY).getAll();
      req.onsuccess = () => {
        const rows = req.result || [];
        rows.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  }

  // 轻量画廊摘要：列表态不把全部原图 Blob 留在 JS 内存中，点击看大图/存相册时再按 id 懒加载原图
  async function listGallerySummaries() {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readonly');
      const store = tx.objectStore(STORE_GALLERY);
      const rows = [];
      const req = store.openCursor();
      req.onsuccess = (ev) => {
        const cursor = ev.target.result;
        if (!cursor) {
          rows.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
          resolve(rows);
          return;
        }
        const it = cursor.value;
        if (it && typeof it === 'object') {
          rows.push({
            id: it.id,
            created_at: it.created_at || 0,
            favorite: Boolean(it.favorite),
            thumb: it.thumb || '',
            hasBlob: it.blob instanceof Blob,
            filename: it.filename || '',
            prompt: it.prompt || '',
            negative: it.negative || '',
            seed: it.seed,
            width: it.width,
            height: it.height,
            steps: it.steps,
            cfg: it.cfg,
            unet_name: it.unet_name || '',
            params: it.params || null
          });
        }
        cursor.continue();
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function updateGalleryThumb(id, thumbDataUrl) {
    if (!id || !thumbDataUrl) return null;
    const item = await getGalleryItem(id);
    if (!item) return null;
    item.thumb = thumbDataUrl;
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readwrite');
      tx.objectStore(STORE_GALLERY).put(item);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getGalleryItem(id) {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readonly');
      const req = tx.objectStore(STORE_GALLERY).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function toggleGalleryFavorite(id) {
    const item = await getGalleryItem(id);
    if (!item) return null;
    item.favorite = !item.favorite;
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readwrite');
      tx.objectStore(STORE_GALLERY).put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteGalleryItem(id) {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_GALLERY, 'readwrite');
      tx.objectStore(STORE_GALLERY).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function addSavedPrompt(item) {
    const db = await openGalleryDB();
    const record = {
      id: (item && item.id) || ('pmt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
      title: String((item && item.title) || '未命名提示词').trim(),
      prompt: String((item && item.prompt) || ''),
      negative: String((item && item.negative) || ''),
      format: String((item && item.format) || 'natural'),
      moss_layout: (item && item.moss_layout) ? deepClone(item.moss_layout) : null,
      source_label: String((item && item.source_label) || ''),
      thumb: String((item && item.thumb) || ''),
      starred: Boolean(item && item.starred),
      created_at: Number((item && item.created_at) || Date.now())
    };
    if (item && item.blob instanceof Blob && !record.thumb) {
      record.thumb = await makeThumbnail(item.blob, 180);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROMPTS, 'readwrite');
      tx.objectStore(STORE_PROMPTS).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function listSavedPrompts() {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROMPTS, 'readonly');
      const req = tx.objectStore(STORE_PROMPTS).getAll();
      req.onsuccess = () => {
        const rows = req.result || [];
        rows.sort((a, b) => {
          const starDiff = (b.starred ? 1 : 0) - (a.starred ? 1 : 0);
          if (starDiff !== 0) return starDiff;
          return (b.created_at || 0) - (a.created_at || 0);
        });
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function updateSavedPrompt(id, patch) {
    const db = await openGalleryDB();
    const existing = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROMPTS, 'readonly');
      const req = tx.objectStore(STORE_PROMPTS).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!existing) return null;
    const updated = Object.assign({}, existing, patch || {});
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROMPTS, 'readwrite');
      tx.objectStore(STORE_PROMPTS).put(updated);
      tx.oncomplete = () => resolve(updated);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteSavedPrompt(id) {
    const db = await openGalleryDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROMPTS, 'readwrite');
      tx.objectStore(STORE_PROMPTS).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  function dataUrlToBlob(dataUrl, fallbackType) {
    const str = String(dataUrl || '');
    const comma = str.indexOf(',');
    if (comma < 0) return null;
    const header = str.slice(0, comma);
    const b64 = str.slice(comma + 1);
    const m = header.match(/data:([^;]+);base64/i);
    const mime = (m && m[1]) || fallbackType || 'image/png';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  async function exportFullBackup(opts) {
    const includeGallery = Boolean(opts && opts.includeGallery);
    const lsData = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('moss_mobile_')) {
          lsData[k] = localStorage.getItem(k);
        }
      }
    } catch (e) {
      console.warn('exportFullBackup localStorage read failed:', e);
    }

    let prompts = [];
    try {
      prompts = await listSavedPrompts();
    } catch (e) {
      console.warn('exportFullBackup prompts read failed:', e);
    }

    const gallery = [];
    if (includeGallery) {
      try {
        const rows = await listGalleryItems();
        for (let i = 0; i < rows.length; i++) {
          const it = rows[i];
          if (!it || typeof it !== 'object') continue;
          const rec = Object.assign({}, it);
          if (rec.blob instanceof Blob) {
            rec.blob_type = rec.blob.type || 'image/png';
            rec.blob_data_url = await blobToDataUrl(rec.blob);
            delete rec.blob;
          }
          gallery.push(rec);
        }
      } catch (e) {
        console.warn('exportFullBackup gallery read failed:', e);
      }
    }

    return {
      format: 'moss_mobile_full_backup',
      version: 1,
      exported_at: new Date().toISOString(),
      include_gallery: includeGallery,
      localStorage: lsData,
      prompts,
      gallery
    };
  }

  async function importFullBackup(backupObj) {
    if (!backupObj || typeof backupObj !== 'object') {
      throw new Error('备份文件格式无效');
    }
    const isFull = backupObj.format === 'moss_mobile_full_backup'
      || (backupObj.localStorage && typeof backupObj.localStorage === 'object')
      || Array.isArray(backupObj.prompts)
      || Array.isArray(backupObj.gallery);
    if (!isFull) {
      throw new Error('不是有效的 MOSS 全量备份文件');
    }

    let lsCount = 0;
    if (backupObj.localStorage && typeof backupObj.localStorage === 'object') {
      Object.keys(backupObj.localStorage).forEach((k) => {
        if (!k || !k.startsWith('moss_mobile_')) return;
        const v = backupObj.localStorage[k];
        if (typeof v === 'string') {
          localStorage.setItem(k, v);
          lsCount++;
        }
      });
    }

    let promptCount = 0;
    if (Array.isArray(backupObj.prompts) && backupObj.prompts.length) {
      const db = await openGalleryDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_PROMPTS, 'readwrite');
        const store = tx.objectStore(STORE_PROMPTS);
        backupObj.prompts.forEach((p) => {
          if (p && typeof p === 'object' && p.id) {
            store.put(p);
            promptCount++;
          }
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    }

    let galleryCount = 0;
    if (Array.isArray(backupObj.gallery) && backupObj.gallery.length) {
      const db = await openGalleryDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_GALLERY, 'readwrite');
        const store = tx.objectStore(STORE_GALLERY);
        backupObj.gallery.forEach((g) => {
          if (!g || typeof g !== 'object' || !g.id) return;
          const rec = Object.assign({}, g);
          if (rec.blob_data_url) {
            const blob = dataUrlToBlob(rec.blob_data_url, rec.blob_type);
            if (blob) rec.blob = blob;
            delete rec.blob_data_url;
            delete rec.blob_type;
          }
          store.put(rec);
          galleryCount++;
        });
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    }

    return { lsCount, promptCount, galleryCount };
  }

  function loadActiveJobs() {
    try {
      const raw = localStorage.getItem(KEYS.ACTIVE_JOBS);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveActiveJobs(list) {
    try {
      const clean = (Array.isArray(list) ? list : [])
        .filter((j) => j && j.promptId)
        .slice(0, 20)
        .map((j) => ({
          id: j.id || ('job_' + Date.now()),
          promptId: String(j.promptId),
          baseUrl: String(j.baseUrl || ''),
          title: String(j.title || ''),
          previewPrompt: String(j.previewPrompt || ''),
          positiveText: String(j.positiveText || ''),
          builtMeta: j.builtMeta || null,
          params: j.params || null,
          createdAt: Number(j.createdAt) || Date.now()
        }));
      localStorage.setItem(KEYS.ACTIVE_JOBS, JSON.stringify(clean));
    } catch (e) {
      console.warn('saveActiveJobs failed:', e);
    }
  }

  function buildShareableRecipe(combo) {
    const c = combo || {};
    const unet = String(c.unet_name || '').trim();
    const family = c.family || c.pipeline || (/anima/i.test(unet) ? 'anima' : 'moss');
    return {
      schema: 'moss-recipe/1',
      name: String(c.name || '未命名配方').trim(),
      desc: String(c.desc || '').trim(),
      family,
      badge: String(c.badge || (family === 'anima' ? 'Anima' : 'MOSS')).trim(),
      base: {
        pipeline: c.pipeline || family,
        unet_name: unet,
        clip_name: c.clip_name || '',
        clip_type: c.clip_type || '',
        vae_name: c.vae_name || ''
      },
      dmd_enabled: c.dmd_enabled !== false,
      dmd_lora: c.dmd_lora || '',
      dmd_strength: Number(c.dmd_strength ?? 1.0),
      loras: Array.isArray(c.loras) ? deepClone(c.loras) : [],
      sampler: {
        steps: Number(c.steps) || (c.dmd_enabled !== false ? 8 : 20),
        cfg: c.cfg !== undefined ? Number(c.cfg) : (c.dmd_enabled !== false ? 1.0 : 3.5),
        sampler_name: c.sampler_name || 'euler',
        scheduler: c.scheduler || 'simple',
        aura_shift: c.aura_shift !== undefined ? Number(c.aura_shift) : 3.0
      },
      moss_suffix: String(c.moss_suffix || '').trim(),
      trigger_hint: String(c.trigger_hint || '').trim(),
      hires: c.hires_enabled ? {
        enabled: true,
        scale: Number(c.hires_scale) || 1.3,
        steps: Number(c.hires_steps) || 10,
        denoise: Number(c.hires_denoise) || 0.45,
        sampler: c.hires_sampler || '',
        method: c.hires_method || 'nearest-exact'
      } : null,
      tags: Array.isArray(c.tags) ? c.tags.slice() : []
    };
  }

  function parseShareableRecipe(raw) {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') {
      throw new Error('配方 JSON 格式无效');
    }
    if (obj.schema && !String(obj.schema).startsWith('moss-recipe/')) {
      throw new Error('不支持的配方 schema: ' + obj.schema);
    }
    const base = obj.base && typeof obj.base === 'object' ? obj.base : obj;
    const smp = obj.sampler && typeof obj.sampler === 'object' ? obj.sampler : obj;
    const hires = obj.hires && typeof obj.hires === 'object' ? obj.hires : null;
    const unetName = String(base.unet_name || base.unet || obj.unet_name || '').trim();
    const family = obj.family || base.pipeline || obj.pipeline || (/anima/i.test(unetName) ? 'anima' : 'moss');
    const loras = Array.isArray(obj.loras)
      ? obj.loras.filter((l) => l && (l.name || l.lora_name)).map((l) => ({
          name: String(l.name || l.lora_name),
          strength_model: Number(l.strength_model ?? l.model ?? 1.0),
          strength_clip: Number(l.strength_clip ?? l.clip ?? l.strength_model ?? l.model ?? 1.0),
          trigger: String(l.trigger || '').trim(),
          enabled: l.enabled !== false
        }))
      : [];
    if (!obj.name && !unetName && !loras.length) {
      throw new Error('配方缺少名称、底模或 LoRA 信息');
    }
    const combo = {
      id: 'recipe_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: String(obj.name || '导入配方').trim(),
      desc: String(obj.desc || '').trim(),
      family,
      badge: String(obj.badge || '').trim(),
      pipeline: base.pipeline || family,
      unet_name: unetName,
      clip_name: String(base.clip_name || base.clip || obj.clip_name || '').trim(),
      clip_type: String(base.clip_type || obj.clip_type || '').trim(),
      vae_name: String(base.vae_name || base.vae || obj.vae_name || '').trim(),
      dmd_enabled: obj.dmd_enabled !== undefined ? Boolean(obj.dmd_enabled) : true,
      dmd_lora: String(obj.dmd_lora || '').trim(),
      dmd_strength: Number(obj.dmd_strength ?? 1.0),
      steps: Number(smp.steps) || 8,
      cfg: smp.cfg !== undefined ? Number(smp.cfg) : 1.0,
      sampler_name: String(smp.sampler_name || smp.sampler || 'euler'),
      scheduler: String(smp.scheduler || 'simple'),
      aura_shift: smp.aura_shift !== undefined ? Number(smp.aura_shift) : 3.0,
      moss_suffix: String(obj.moss_suffix || obj.prompt_prefix || '').trim(),
      trigger_hint: String(obj.trigger_hint || '').trim(),
      loras
    };
    if (hires && hires.enabled) {
      combo.hires_enabled = true;
      combo.hires_scale = Number(hires.scale) || 1.3;
      combo.hires_steps = Number(hires.steps) || 10;
      combo.hires_denoise = Number(hires.denoise) || 0.45;
      combo.hires_sampler = String(hires.sampler || '');
      combo.hires_method = String(hires.method || 'nearest-exact');
    }
    return combo;
  }

  global.MossStorage = {
    loadConfig,
    saveConfig,
    mergeDesktopConfig,
    loadCharacters,
    saveCharacters,
    parseCharacterFile,
    saveWorkbenchState,
    loadWorkbenchState,
    saveVisionApiConfig,
    loadVisionApiConfig,
    loadActiveJobs,
    saveActiveJobs,
    buildShareableRecipe,
    parseShareableRecipe,
    blobToDataUrl,
    dataUrlToBlob,
    makeThumbnail,
    addGalleryItem,
    listGalleryItems,
    listGallerySummaries,
    updateGalleryThumb,
    getGalleryItem,
    toggleGalleryFavorite,
    deleteGalleryItem,
    addSavedPrompt,
    listSavedPrompts,
    updateSavedPrompt,
    deleteSavedPrompt,
    exportFullBackup,
    importFullBackup
  };
})(window);
