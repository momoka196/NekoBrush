(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const state = {
    config: null,
    characters: [],
    remoteModels: {
      synced: false,
      unets: [],
      clips: [],
      clip_types: ['moss_image', 'qwen_image', 'sdxl', 'flux'],
      vaes: [],
      loras: [],
      checkpoints: [],
      samplers: ['euler', 'euler_ancestral', 'dpmpp_2m', 'dpmpp_2m_sde', 'res_multistep', 'uni_pc'],
      schedulers: ['simple', 'normal', 'karras', 'beta', 'sgm_uniform'],
      hasAuraFlowSampling: false,
      hasFlux2Latent: true
    },
    nodeStatus: { online: false, vramUsed: 0, vramTotal: 0, error: '' },
    activeTab: 'create',
    activeComboId: '',
    activeCharId: '',
    manageCombosMode: false,
    comboFamilyFilter: 'all',
    promptMode: 'moss',
    batchCount: 1,
    loras: [],
    mossItems: [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }],
    queue: [],
    queueProcessing: false,
    clientId: 'moss_mobile_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    recoveringJobs: false,
    galleryItems: [],
    galleryFiltered: [],
    galleryFilter: 'all',
    gallerySearch: '',
    galleryPageSize: 24,
    galleryVisibleLimit: 24,
    galleryCardUrls: [],
    gallerySelectMode: false,
    gallerySelectedIds: new Set(),
    lightboxIndex: -1,
    lightboxUrl: '',
    lastParsed: null,
    lastRemap: null,
    exactGraph: null,
    toastTimer: null,
    statusTimer: null,
    promptUndoStack: [],
    savedPrompts: [],
    interrogateEngine: '5050',
    interrogateFile: null,
    interrogatePreviewUrl: '',
    interrogateRunning: false,
    lastInterrogateRecordId: '',
    vaultFilter: 'all',
    vaultSearch: '',
    autoSwitchedToTunnel: false,
    apiModelsList: [],
    aiChatHistory: [],
    aiChatSending: false
  };

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, durationMs) {
    const el = $('toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.classList.remove('hidden');
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs || 2400);
  }

  function activeRemoteRoute() {
    const r = (state.config && state.config.remote) || {};
    const mode = (r.active_mode === 'tunnel' && r.tunnel_url) ? 'tunnel' : 'lan';
    const url = mode === 'tunnel'
      ? MossComfy.normalizeUrl(r.tunnel_url)
      : MossComfy.normalizeUrl(r.comfy_url);
    return { mode, url };
  }

  function currentComfyUrl() {
    return activeRemoteRoute().url;
  }

  function syncRemoteSettingsUI() {
    const r = (state.config && state.config.remote) || {};
    const mode = r.active_mode === 'tunnel' ? 'tunnel' : 'lan';
    $$('#remote-mode-seg .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.rmode === mode);
    });
    if ($('inp-comfy-url')) $('inp-comfy-url').value = r.comfy_url || 'http://192.168.1.100:8188';
    if ($('inp-tunnel-url')) $('inp-tunnel-url').value = r.tunnel_url || '';
    if ($('inp-tunnel-key')) $('inp-tunnel-key').value = r.tunnel_key || '';
    if ($('chk-auto-fallback')) $('chk-auto-fallback').checked = r.auto_fallback !== false;
    if ($('inp-terminal-url')) $('inp-terminal-url').value = r.terminal_url || '';
    if ($('chk-auto-save-gallery')) $('chk-auto-save-gallery').checked = Boolean(state.config && state.config.auto_save_gallery);
    MossComfy.setTunnelConfig(r.tunnel_url || '', r.tunnel_key || '');
  }

  // 供词库页存卡后刷新角色条
  window.MOSS_APP_REFRESH_CHARS = function () {
    state.characters = MossStorage.loadCharacters() || [];
    renderCharacterStrip();
  };

  // ================= Navigation =================
  function switchTab(tab) {
    state.activeTab = tab;
    $$('.page').forEach((p) => p.classList.remove('active'));
    const target = $('page-' + tab);
    if (target) target.classList.add('active');
    $$('.tab-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    $('gen-bar').classList.toggle('hidden', tab !== 'create');
    if (tab === 'gallery') renderGallery();
    if (tab === 'tools') renderQueue();
    if (tab === 'forge' && window.MossForge) window.MossForge.onShow();
  }

  // ================= Select Population =================
  function fillSelect(selectEl, items, currentValue, extraLabel) {
    if (!selectEl) return;
    const list = Array.isArray(items) ? items.slice() : [];
    const cur = String(currentValue || selectEl.value || '').trim();
    if (cur && !list.includes(cur)) { 
      list.unshift(cur);
    }
    selectEl.innerHTML = '';
    if (extraLabel) {
      const opt0 = document.createElement('option');
      opt0.value = '';
      opt0.textContent = extraLabel;
      selectEl.appendChild(opt0);
    }
    list.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      selectEl.appendChild(opt);
    });
    if (cur) selectEl.value = cur;
  }

  function isMossAccelLora(name) {
    return /\bmoss\b|moss_image|heal_8step_turbo/i.test(String(name || ''));
  }

  function isAnimaAccelLora(name) {
    const s = String(name || '');
    return /anima/i.test(s) && !/moss[-_ ]?anima[-_ ]?style/i.test(s);
  }

  function filterAccelLorasForPipe(loras, pipe) {
    const list = Array.isArray(loras) ? loras : [];
    if (pipe === 'anima') {
      const animaList = list.filter((n) => !isMossAccelLora(n));
      // 优先把 anima-turbo / turbo / step / dmd 排在最前面
      return animaList.slice().sort((a, b) => {
        const sa = /anima.*(turbo|dmd|step|fast|lcm|light)/i.test(a) ? 0 : (/anima/i.test(a) ? 1 : 2);
        const sb = /anima.*(turbo|dmd|step|fast|lcm|light)/i.test(b) ? 0 : (/anima/i.test(b) ? 1 : 2);
        if (sa !== sb) return sa - sb;
        return a.localeCompare(b);
      });
    }
    if (pipe === 'moss') {
      const mossList = list.filter((n) => !isAnimaAccelLora(n));
      return mossList.slice().sort((a, b) => {
        const sa = /(dmd|heal_8step_turbo|8_?steps?)/i.test(a) ? 0 : (/moss/i.test(a) ? 1 : 2);
        const sb = /(dmd|heal_8step_turbo|8_?steps?)/i.test(b) ? 0 : (/moss/i.test(b) ? 1 : 2);
        if (sa !== sb) return sa - sb;
        return a.localeCompare(b);
      });
    }
    return list;
  }

  function pickDefaultAnimaTurbo(loras) {
    const list = Array.isArray(loras) ? loras : [];
    return list.find((n) => /anima.*(turbo|8step|dmd|fast)/i.test(n)) || '';
  }

  function pickDefaultMossDmd(loras) {
    const list = Array.isArray(loras) ? loras : [];
    return list.find((n) => /MOSS_Image_Base_8_steps_dmd/i.test(n))
      || list.find((n) => /moss_image_sft_8steps_dmd/i.test(n))
      || list.find((n) => /heal_8step_turbo/i.test(n))
      || '';
  }

  function syncPipelineUi(pipe) {
    const p = pipe || ($('sel-pipeline') && $('sel-pipeline').value) || 'moss';
    const auraField = $('field-aura-shift');
    if (auraField) auraField.classList.toggle('hidden', p !== 'moss');
    const dmdSwitch = $('wrap-dmd-switch');
    const dmdField = $('field-dmd-lora');
    if (dmdSwitch) dmdSwitch.classList.toggle('hidden', p === 'checkpoint');
    if (dmdField) dmdField.classList.toggle('hidden', p === 'checkpoint');
    const lblSw = $('lbl-dmd-switch');
    if (lblSw) lblSw.textContent = p === 'anima' ? '8步 Anima Turbo 加速' : '8步 DMD 加速';
    const lblLora = $('lbl-dmd-lora');
    if (lblLora) lblLora.textContent = p === 'anima' ? 'Anima 加速 LoRA' : 'DMD 加速 LoRA';
  }

  function renderExactGraphBanner() {
    const banner = $('exact-graph-banner');
    const sum = $('exact-graph-summary');
    if (!banner) return;
    if (!state.exactGraph) {
      banner.classList.add('hidden');
      return;
    }
    banner.classList.remove('hidden');
    if (sum) {
      const eg = state.exactGraph;
      sum.textContent = `${eg.sourceLabel || 'PNG'} · 共 ${eg.nodeCount || 0} 节点（1:1 原图节点直跑，改词/改种子/多张照常生效）`;
    }
  }

  function clearExactGraph(silent) {
    if (!state.exactGraph) return;
    state.exactGraph = null;
    renderExactGraphBanner();
    if (!silent) showToast('已退出 1:1 原图直跑模式，切回常规工作流');
  }

  function refreshModelSelects(keepValues) {
    const rm = state.remoteModels;
    const pipe = $('sel-pipeline').value || 'moss';
    const baseList = pipe === 'checkpoint' ? rm.checkpoints : rm.unets;
    fillSelect($('sel-unet'), baseList, keepValues ? keepValues.unet_name : $('sel-unet').value, baseList.length ? '' : '（未同步远端底模）');
    fillSelect($('sel-clip'), rm.clips, keepValues ? keepValues.clip_name : $('sel-clip').value, rm.clips.length ? '' : '（未同步远端 CLIP）');
    fillSelect($('sel-vae'), rm.vaes, keepValues ? keepValues.vae_name : $('sel-vae').value, rm.vaes.length ? '' : '（未同步远端 VAE）');

    const accelList = filterAccelLorasForPipe(rm.loras, pipe);
    let desiredAccel = keepValues && keepValues.dmd_lora !== undefined ? keepValues.dmd_lora : $('sel-dmd-lora').value;
    if (pipe === 'anima' && isMossAccelLora(desiredAccel)) {
      desiredAccel = pickDefaultAnimaTurbo(accelList);
    } else if (pipe === 'moss' && isAnimaAccelLora(desiredAccel)) {
      desiredAccel = pickDefaultMossDmd(accelList);
    } else if (pipe === 'anima' && !desiredAccel) {
      desiredAccel = pickDefaultAnimaTurbo(accelList);
    }
    const emptyAccelLabel = pipe === 'anima' ? '（不挂载 Anima 加速 LoRA）' : '（不挂载 DMD LoRA）';
    fillSelect($('sel-dmd-lora'), accelList, desiredAccel, emptyAccelLabel);

    fillSelect($('sel-sampler'), rm.samplers, keepValues ? keepValues.sampler_name : ($('sel-sampler').value || 'euler'));
    fillSelect($('sel-scheduler'), rm.schedulers, keepValues ? keepValues.scheduler : ($('sel-scheduler').value || 'simple'));
    if ($('sel-hires-sampler')) {
      fillSelect($('sel-hires-sampler'), rm.samplers, keepValues && keepValues.hires_sampler !== undefined ? keepValues.hires_sampler : ($('sel-hires-sampler').value || ''), '（同主采样器）');
    }
    syncPipelineUi(pipe);
    renderLoraList();
  }

  // ================= Remote Node & Models =================
  async function refreshNodeStatus(silent) {
    const r = (state.config && state.config.remote) || {};
    let { mode, url } = activeRemoteRoute();
    const pill = $('btn-node-pill');
    const text = $('node-pill-text');
    let res = null;

    // 局域网优先：若先前因局域网离线被自动切到了外网穿透，定期快探局域网是否恢复
    if (mode === 'tunnel' && r.auto_fallback !== false && state.autoSwitchedToTunnel) {
      const lanRaw = r.comfy_url;
      if (lanRaw && String(lanRaw).trim()) {
        const lanUrl = MossComfy.normalizeUrl(lanRaw);
        if (lanUrl && lanUrl !== url) {
          const lanRes = await MossComfy.checkStatus(lanUrl, 2200);
          if (lanRes.online) {
            mode = 'lan';
            url = lanUrl;
            res = lanRes;
            r.active_mode = 'lan';
            state.autoSwitchedToTunnel = false;
            MossStorage.saveConfig(state.config);
            syncRemoteSettingsUI();
            state.remoteModels.synced = false;
            showToast('检测到局域网已恢复，已自动切回局域网直连');
          }
        }
      }
    }

    if (!res) {
      res = await MossComfy.checkStatus(url);
    }

    // 若当前路线离线且开启了自动切换，探测另一条路线
    if (!res.online && r.auto_fallback !== false) {
      const altMode = mode === 'tunnel' ? 'lan' : 'tunnel';
      const altRaw = altMode === 'tunnel' ? r.tunnel_url : r.comfy_url;
      if (altRaw && String(altRaw).trim()) {
        const altUrl = MossComfy.normalizeUrl(altRaw);
        if (altUrl && altUrl !== url) {
          const altRes = await MossComfy.checkStatus(altUrl);
          if (altRes.online) {
            mode = altMode;
            url = altUrl;
            res = altRes;
            r.active_mode = altMode;
            state.autoSwitchedToTunnel = (altMode === 'tunnel');
            MossStorage.saveConfig(state.config);
            syncRemoteSettingsUI();
            state.remoteModels.synced = false;
            showToast(altMode === 'tunnel' ? '局域网不可达，已自动切换至外网穿透' : '已自动切换回局域网直连');
          }
        }
      }
    }

    state.nodeStatus = res;
    const modeTag = mode === 'tunnel' ? '穿透' : '局域网';
    const vramWrap = $('node-vram-wrap');
    const vramFill = $('node-vram-fill');
    const vramText = $('node-vram-text');
    if (res.online) {
      pill.classList.remove('offline');
      pill.classList.add('online');
      const vram = res.vramTotal > 0 ? ` ${res.vramUsed}/${res.vramTotal}G` : '';
      text.textContent = `5050 ${modeTag}${vram}`;
      $('node-detail-info').textContent = `[${modeTag}] 已连接 ${url} · ${res.deviceName}${vram} · 远端运行中 ${res.queueRunning} / 排队 ${res.queuePending}`;
      if (vramWrap && vramFill && vramText && res.vramTotal > 0) {
        const pct = Math.min(100, Math.max(0, Math.round((res.vramUsed / res.vramTotal) * 100)));
        vramWrap.classList.remove('hidden');
        vramFill.style.width = pct + '%';
        vramText.textContent = `${res.vramUsed} / ${res.vramTotal} GB (${pct}%)`;
      } else if (vramWrap) {
        vramWrap.classList.add('hidden');
      }
      if (!state.remoteModels.synced) {
        syncRemoteModels(true);
      }
    } else {
      pill.classList.remove('online');
      pill.classList.add('offline');
      text.textContent = '5050 离线';
      $('node-detail-info').textContent = `[${modeTag}] 无法连接 ${url}：${res.error || '请确认局域网或 Cloudflare Tunnel 已开启'}`;
      if (vramWrap) vramWrap.classList.add('hidden');
      if (!silent) showToast('5050 离线：' + (res.error || '连接失败'));
    }
  }

  async function probeDualRoutes() {
    const r = (state.config && state.config.remote) || {};
    const lanUrl = String(($('inp-comfy-url') && $('inp-comfy-url').value) || r.comfy_url || '').trim();
    const tunUrl = String(($('inp-tunnel-url') && $('inp-tunnel-url').value) || r.tunnel_url || '').trim();
    const tunKey = String(($('inp-tunnel-key') && $('inp-tunnel-key').value) || r.tunnel_key || '').trim();
    MossComfy.setTunnelConfig(tunUrl, tunKey);
    const box = $('route-ping-result');
    if (box) {
      box.classList.remove('hidden');
      box.textContent = '正在并发测速局域网与外网穿透...';
    }
    const tasks = [];
    if (lanUrl) tasks.push(MossComfy.probeRouteLatency(lanUrl, 4000).then(x => ({ label: '局域网', res: x })));
    if (tunUrl) tasks.push(MossComfy.probeRouteLatency(tunUrl, 5000).then(x => ({ label: '穿透', res: x })));
    if (!tasks.length) {
      if (box) box.textContent = '未配置可用地址';
      return;
    }
    const results = await Promise.all(tasks);
    const lines = results.map(({ label, res }) => {
      if (res.online) {
        return `${label}: ✅ ${res.latencyMs}ms（排队 ${res.queueRunning}/${res.queuePending}）`;
      }
      return `${label}: ❌ 离线（${res.latencyMs}ms，${res.error || '超时'}）`;
    });
    if (box) box.textContent = lines.join(' ｜ ');
  }

  async function syncRemoteModels(silent) {
    const url = currentComfyUrl();
    try {
      const rm = await MossComfy.fetchRemoteModels(url);
      if (rm.synced) {
        state.remoteModels = rm;
        refreshModelSelects();
        $('node-detail-info').textContent = `已同步 ${url}：UNET ${rm.unets.length} · CLIP ${rm.clips.length} · VAE ${rm.vaes.length} · LoRA ${rm.loras.length}`;
        if (!silent) showToast(`已同步远端模型（${rm.unets.length} 底模 / ${rm.loras.length} LoRA）`);
        if (state.lastParsed) renderParseResult(state.lastParsed);
      } else if (!silent) {
        showToast('未获取到远端模型列表');
      }
    } catch (e) {
      if (!silent) showToast('同步失败：' + (e.message || e));
    }
  }

  // ================= Favorite Combos =================
  function formatComboStats(c) {
    const loraCount = Array.isArray(c.loras) ? c.loras.filter((x) => x.enabled !== false).length : 0;
    const dmdTag = c.dmd_enabled ? `${c.steps || 8}步 DMD` : `${c.steps || 20}步原生`;
    return `${dmdTag} · ${loraCount} LoRA`;
  }

  function comboFamilyOf(c) {
    if (!c) return 'moss';
    if (c.family) return String(c.family).toLowerCase();
    if (c.pipeline) return String(c.pipeline).toLowerCase();
    return MossComfy.classifyBaseModel(c.unet_name);
  }

  function renderComboPickerList() {
    const list = $('combo-picker-list');
    if (!list) return;
    const allCombos = (state.config && state.config.lora_combos) || [];
    const familyFilter = state.comboFamilyFilter || 'all';
    const combos = familyFilter === 'all'
      ? allCombos
      : allCombos.filter((c) => comboFamilyOf(c) === familyFilter);
    const countBadge = $('picker-combo-count');
    if (countBadge) countBadge.textContent = `${combos.length} / ${allCombos.length} 套`;

    list.innerHTML = '';
    if (!combos.length) {
      list.innerHTML = allCombos.length
        ? '<div class="sub-hint">当前筛选下没有匹配的画风组合</div>'
        : '<div class="sub-hint">暂无收藏画风，可在「工具」页导入或点击右上角「导入配方」</div>';
      return;
    }

    combos.forEach((c) => {
      const opt = document.createElement('button');
      opt.type = 'button';
      const isAct = c.id === state.activeComboId;
      const fam = comboFamilyOf(c);
      const famBadge = c.badge || (fam === 'anima' ? 'Anima' : 'MOSS');
      opt.className = 'combo-option' + (isAct ? ' active' : '');
      opt.innerHTML = `
        <div class="combo-current-top">
          <div class="combo-current-title-wrap">
            ${isAct ? '<span class="combo-active-dot" aria-hidden="true"></span>' : ''}
            <div class="combo-title">${escapeHtml(c.name || '未命名画风')}</div>
          </div>
          <div class="row-gap">
            <span class="badge muted">${escapeHtml(famBadge)}</span>
            ${isAct && !state.manageCombosMode ? '<span class="badge">当前使用</span>' : ''}
            <span class="badge muted" data-share-combo="1">分享</span>
            ${state.manageCombosMode ? '<span class="badge err" data-del-combo="1">删除</span>' : '<span class="badge ok" data-add-combo="1">叠加</span>'}
          </div>
        </div>
        ${c.desc || c.unet_name ? `<div class="combo-option-desc">${escapeHtml(c.desc || c.unet_name || '')}</div>` : ''}
        <div class="combo-current-meta">
          <span>${escapeHtml(formatComboStats(c))}</span>
          <span class="sub-hint">${escapeHtml(c.unet_name || '')}</span>
        </div>
      `;
      opt.addEventListener('click', (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.shareCombo) {
          ev.stopPropagation();
          const recipe = MossStorage.buildShareableRecipe(c);
          copyTextToClipboard(JSON.stringify(recipe, null, 2), `已复制配方「${recipe.name}」(moss-recipe/1)`);
          return;
        }
        if (state.manageCombosMode && ev.target && ev.target.dataset && ev.target.dataset.delCombo) {
          ev.stopPropagation();
          deleteCombo(c.id);
          return;
        }
        if (!state.manageCombosMode && ev.target && ev.target.dataset && ev.target.dataset.addCombo) {
          ev.stopPropagation();
          applyCombo(c, false, 'append');
          closeComboPicker();
          return;
        }
        applyCombo(c);
        closeComboPicker();
      });
      list.appendChild(opt);
    });
  }

  function closeComboPicker() {
    const modal = $('modal-combo-picker');
    if (modal) modal.classList.add('hidden');
    if (state.manageCombosMode) {
      state.manageCombosMode = false;
      const btn = $('btn-manage-combos');
      if (btn) btn.textContent = '管理';
    }
  }

  function renderCombos() {
    const card = $('btn-current-combo');
    const totalBadge = $('combo-total-badge');
    const combos = (state.config && state.config.lora_combos) || [];
    if (totalBadge) totalBadge.textContent = `${combos.length} 套`;
    if (!card) return;

    const active = combos.find((c) => c.id === state.activeComboId) || null;
    card.classList.toggle('has-active', Boolean(active));

    if (!combos.length) {
      card.innerHTML = `
        <div class="combo-current-top">
          <div class="combo-title">暂无收藏画风</div>
          <span class="combo-switch-pill">导入</span>
        </div>
        <div class="combo-current-desc">可在「工具」页导入桌面端 config.json 同步收藏画风组合</div>
      `;
    } else if (active) {
      card.innerHTML = `
        <div class="combo-current-top">
          <div class="combo-current-title-wrap">
            <span class="combo-active-dot" aria-hidden="true"></span>
            <div class="combo-title">${escapeHtml(active.name || '未命名画风')}</div>
          </div>
          <span class="combo-switch-pill">切换 ▾</span>
        </div>
        <div class="combo-current-desc">${escapeHtml(active.desc || active.unet_name || '')}</div>
        <div class="combo-current-meta">
          <span>${escapeHtml(formatComboStats(active))}</span>
          <span class="sub-hint">${escapeHtml(active.unet_name || '')}</span>
        </div>
      `;
    } else {
      card.innerHTML = `
        <div class="combo-current-top">
          <div class="combo-title">当前为自定义 / 未匹配组合</div>
          <span class="combo-switch-pill">选择画风 ▾</span>
        </div>
        <div class="combo-current-desc">点击从 ${combos.length} 套收藏画风组合中选择切换</div>
      `;
    }

    renderComboPickerList();
  }

  /**
   * mode = 'replace'（默认，整组替换）| 'append'（叠加：保留现有 LoRA，同名的取权重较高者）
   * 收藏里没有 unet/steps 时（如「外挂」类），append 也不会覆盖底模与采样参数。
   */
  function applyCombo(combo, silent, mode) {
    if (!combo) return;
    const isAppend = mode === 'append';
    state.activeComboId = isAppend ? state.activeComboId : (combo.id || '');

    // 官方触发词自动带上：LoRA 元数据里的 trigger（@wetgloss / @glossywet / @fineglam / muqiu）
    const triggerTokens = [];
    (Array.isArray(combo.loras) ? combo.loras : []).forEach((l) => {
      String((l && l.trigger) || '').split(/[,，]/).forEach((t) => {
        const tok = t.trim();
        if (tok && !triggerTokens.some((x) => x.toLowerCase() === tok.toLowerCase())) triggerTokens.push(tok);
      });
    });
    const mergeTriggers = (base) => {
      let out = String(base == null ? '' : base).trim();
      triggerTokens.forEach((tok) => {
        if (out.toLowerCase().indexOf(tok.toLowerCase()) < 0) {
          out = out ? (out.replace(/[,\s]+$/, '') + ', ' + tok) : tok;
        }
      });
      return out;
    };

    if (!isAppend) {
      const pipe = combo.pipeline || ((combo.unet_name || '').toLowerCase().includes('anima') ? 'anima' : 'moss');
      $('sel-pipeline').value = pipe;
      const dmdOn = combo.dmd_enabled !== false;
      $('chk-dmd').checked = dmdOn;
      $('inp-steps').value = combo.steps || (dmdOn ? 8 : 20);
      $('inp-cfg').value = combo.cfg !== undefined ? combo.cfg : (dmdOn ? 1.0 : 3.5);
      if (combo.clip_type) $('inp-clip-type').value = combo.clip_type;
      if (combo.aura_shift !== undefined) $('inp-aura-shift').value = combo.aura_shift;
      // 收藏自带 suffix 时替换，否则保留用户当前 suffix；两种情况都把官方触发词补上
      const sufBase = (combo.moss_suffix !== undefined && String(combo.moss_suffix).trim())
        ? combo.moss_suffix
        : $('inp-moss-suffix').value;
      $('inp-moss-suffix').value = mergeTriggers(sufBase);
      // 收藏自带二阶段放大参数时一并恢复，避免切画风后 Hires 被静默关掉
      if (combo.hires_enabled !== undefined && $('chk-hires')) {
        $('chk-hires').checked = Boolean(combo.hires_enabled);
        if ($('hires-params-wrap')) $('hires-params-wrap').classList.toggle('hidden', !$('chk-hires').checked);
        if (combo.hires_scale && $('inp-hires-scale')) $('inp-hires-scale').value = combo.hires_scale;
        if (combo.hires_steps && $('inp-hires-steps')) $('inp-hires-steps').value = combo.hires_steps;
        if (combo.hires_denoise && $('inp-hires-denoise')) $('inp-hires-denoise').value = combo.hires_denoise;
        if (combo.hires_method && $('sel-hires-method')) $('sel-hires-method').value = combo.hires_method;
      }
    }

    const incoming = Array.isArray(combo.loras)
      ? combo.loras.map((l) => ({
          name: l.name,
          strength_model: Number(l.strength_model ?? 1.0),
          strength_clip: Number(l.strength_clip ?? l.strength_model ?? 1.0),
          trigger: String(l.trigger || '').trim(),
          enabled: l.enabled !== false
        }))
      : [];

    if (isAppend) {
      // 叠加 LoRA 会改变工作流，必须退出 1:1 原图直跑（直跑模式忽略 params.loras）
      clearExactGraph(true);
      const cur = Array.isArray(state.loras) ? state.loras.slice() : [];
      let added = 0;
      let bumped = 0;
      incoming.forEach((inc) => {
        const idx = cur.findIndex((x) => x.name === inc.name);
        if (idx >= 0) {
          // 同名：取较大的权重，但不打断已启用的状态
          if (inc.strength_model > cur[idx].strength_model) {
            cur[idx] = Object.assign({}, cur[idx], {
              strength_model: inc.strength_model,
              strength_clip: Math.max(inc.strength_clip, cur[idx].strength_clip || 0)
            });
            bumped += 1;
          }
        } else {
          cur.push(inc);
          added += 1;
        }
      });
      state.loras = cur;
      // 外挂类收藏若带触发词后缀，追加进去（叠加模式同样补官方触发词）
      if ($('inp-moss-suffix')) {
        const curSuf = String($('inp-moss-suffix').value || '');
        const withSuf = combo.moss_suffix && curSuf.indexOf(combo.moss_suffix) < 0
          ? (curSuf ? (curSuf.replace(/,\s*$/, '') + ', ' + combo.moss_suffix) : combo.moss_suffix)
          : curSuf;
        $('inp-moss-suffix').value = mergeTriggers(withSuf);
      }
      renderCombos();
      updateAdvSummary();
      persistWorkbench();
      if (!silent) {
        showToast(`已叠加「${combo.name || '未命名'}」：新增 ${added} 个 LoRA${bumped ? `，提权 ${bumped} 个` : ''}`);
      }
      return;
    }

    clearExactGraph(true);
    state.loras = incoming;
    const missingLoraCount = incoming.filter((l) => l.name && !(state.remoteModels.loras || []).includes(l.name)).length;

    refreshModelSelects({
      unet_name: combo.unet_name || '',
      clip_name: combo.clip_name || 'qwen3.5_9b_w4a8_gptq.safetensors',
      vae_name: combo.vae_name || 'flux2-vae.safetensors',
      dmd_lora: combo.dmd_lora || 'moss_image_sft_8steps_dmd_lora.safetensors',
      sampler_name: combo.sampler_name || $('sel-sampler').value || 'euler',
      scheduler: combo.scheduler || 'simple'
    });

    renderCombos();
    updateAdvSummary();
    persistWorkbench();
    if (!silent) {
      showToast('已切换画风：' + (combo.name || '未命名')
        + (missingLoraCount ? `（${missingLoraCount} 个 LoRA 在 5050 缺失）` : ''));
    }
  }

  function deleteCombo(id) {
    if (!state.config || !Array.isArray(state.config.lora_combos)) return;
    state.config.lora_combos = state.config.lora_combos.filter((c) => c.id !== id);
    if (state.activeComboId === id) state.activeComboId = '';
    MossStorage.saveConfig(state.config);
    renderCombos();
    showToast('已删除收藏画风');
  }

  function saveCurrentAsCombo() {
    const name = $('inp-combo-name').value.trim();
    if (!name) {
      showToast('请输入画风名称');
      return;
    }
    const desc = $('inp-combo-desc').value.trim();
    const params = collectWorkbenchParams();
    const newCombo = {
      id: 'custom_' + Date.now(),
      name,
      desc,
      pipeline: params.pipeline,
      unet_name: params.unet_name,
      clip_name: params.clip_name,
      clip_type: params.clip_type,
      vae_name: params.vae_name,
      dmd_enabled: params.dmd_enabled,
      dmd_lora: params.dmd_lora,
      dmd_strength: params.dmd_strength,
      steps: params.steps,
      cfg: params.cfg,
      sampler_name: params.sampler_name,
      scheduler: params.scheduler,
      aura_shift: params.aura_shift,
      moss_suffix: params.moss_suffix,
      width: params.width,
      height: params.height,
      negative_prompt: params.negative_prompt,
      moss_items: params.moss_items,
      hires_enabled: params.hires_enabled,
      hires_scale: params.hires_scale,
      hires_steps: params.hires_steps,
      hires_denoise: params.hires_denoise,
      hires_sampler: params.hires_sampler,
      hires_method: params.hires_method,
      loras: params.loras
    };
    state.config.lora_combos.unshift(newCombo);
    MossStorage.saveConfig(state.config);
    state.activeComboId = newCombo.id;
    $('modal-combo').classList.add('hidden');
    $('inp-combo-name').value = '';
    $('inp-combo-desc').value = '';
    renderCombos();
    showToast('已保存收藏画风：' + name);
  }

  // ================= Character Cards (Empty Shell + User Import) =================
  function renderCharacterStrip() {
    const strip = $('char-strip');
    const badge = $('char-count-badge');
    const preview = $('char-active-preview');
    badge.textContent = `${state.characters.length} 张`;

    strip.innerHTML = '';
    const noneBtn = document.createElement('button');
    noneBtn.type = 'button';
    noneBtn.className = 'chip' + (!state.activeCharId ? ' active' : '');
    noneBtn.textContent = '不使用';
    noneBtn.addEventListener('click', () => {
      state.activeCharId = '';
      renderCharacterStrip();
      persistWorkbench();
    });
    strip.appendChild(noneBtn);

    let activeChar = null;
    state.characters.forEach((ch) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isAct = ch.id === state.activeCharId;
      if (isAct) activeChar = ch;
      btn.className = 'chip' + (isAct ? ' active' : '');
      btn.textContent = ch.name;
      btn.addEventListener('click', () => {
        state.activeCharId = ch.id;
        renderCharacterStrip();
        persistWorkbench();
      });
      strip.appendChild(btn);
    });

    if (activeChar) {
      preview.classList.remove('hidden');
      const snippet = activeChar.prompt.length > 90 ? activeChar.prompt.slice(0, 90) + '...' : activeChar.prompt;
      preview.textContent = `已选角色「${activeChar.name}」：${snippet}`;
    } else {
      preview.classList.add('hidden');
      preview.textContent = '';
    }
  }

  function renderCharModalList() {
    const box = $('char-mgr-list');
    box.innerHTML = '';
    if (!state.characters.length) {
      box.innerHTML = '<div class="sub-hint">当前还没有角色卡。点击上方「导入 .json / .b64」或「手动新建」添加。</div>';
      return;
    }
    state.characters.forEach((ch) => {
      const row = document.createElement('div');
      row.className = 'char-row';
      row.innerHTML = `
        <div class="row-between">
          <div>
            <strong>${escapeHtml(ch.name)}</strong>
            ${ch.trigger ? `<span class="badge muted">${escapeHtml(ch.trigger)}</span>` : ''}
          </div>
          <div class="row-gap">
            <button type="button" class="btn-mini" data-use="1">选用</button>
            <button type="button" class="btn-danger" data-del="1">删除</button>
          </div>
        </div>
        <div class="sub-hint mt-8">${escapeHtml(ch.prompt.slice(0, 120))}${ch.prompt.length > 120 ? '...' : ''}</div>
      `;
      row.querySelector('[data-use]').addEventListener('click', () => {
        state.activeCharId = ch.id;
        renderCharacterStrip();
        persistWorkbench();
        $('modal-chars').classList.add('hidden');
        showToast('已选用角色：' + ch.name);
      });
      row.querySelector('[data-del]').addEventListener('click', () => {
        state.characters = state.characters.filter((x) => x.id !== ch.id);
        if (state.activeCharId === ch.id) state.activeCharId = '';
        MossStorage.saveCharacters(state.characters);
        renderCharacterStrip();
        renderCharModalList();
        showToast('已删除角色卡');
      });
      box.appendChild(row);
    });
  }

  // ================= Prompt Mode & MOSS Items =================
  function flattenMossToText() {
    const parts = [];
    const summary = $('inp-moss-summary').value.trim();
    if (summary) parts.push(summary);
    state.mossItems.forEach((it) => {
      const cap = String((it && it.caption) || '').trim();
      if (cap) parts.push(cap);
    });
    // suffix（画风/触发词）不拍平进文本框：comfy.js 的 buildPositivePrompt 会统一追加，
    // 否则切到普通文本后同一串风格词会出现两次。
    return parts.join(', ');
  }

  function setPromptMode(mode) {
    const next = mode === 'moss' ? 'moss' : 'raw';
    if (next !== state.promptMode) {
      // MOSS 分框 → 普通文本：把分框内容拍平写进文本框，
      // 让文本框里看到的永远等于这次真正会提交的内容，不留隐藏残留。
      if (state.promptMode === 'moss' && next === 'raw') {
        const flat = flattenMossToText();
        if (flat) {
          pushPromptUndo('切到普通文本（同步分框内容）');
          $('inp-raw-prompt').value = flat;
          updatePromptCount();
        }
      }
      // 普通文本 → MOSS 分框：文本框内容不参与提交，说清楚一次。
      if (state.promptMode === 'raw' && next === 'moss') {
        showToast('已切到 MOSS 分框：普通文本框内容不参与提交');
      }
    }
    state.promptMode = next;
    $$('#prompt-mode-seg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.promptMode);
    });
    $('prompt-raw-wrap').classList.toggle('hidden', state.promptMode !== 'raw');
    $('prompt-moss-wrap').classList.toggle('hidden', state.promptMode !== 'moss');
    if (state.promptMode === 'moss') renderMossItems();
    persistWorkbench();
  }

  function renderMossItems() {
    const list = $('moss-items-list');
    list.innerHTML = '';
    state.mossItems.forEach((it, idx) => {
      const row = document.createElement('div');
      row.className = 'moss-item-row';
      const bboxStr = Array.isArray(it.bbox) ? it.bbox.join(',') : '-360,-320,340,320';
      row.innerHTML = `
        <div class="grid-2 mb-6">
          <input type="text" class="mi-label" value="${escapeHtml(it.label || 'character')}" placeholder="标签 (character)" />
          <div class="row-gap">
            <input type="text" class="mi-bbox" value="${escapeHtml(bboxStr)}" placeholder="y1,x1,y2,x2" />
            <button type="button" class="icon-btn danger mi-del">✕</button>
          </div>
        </div>
        <textarea class="mi-cap" rows="2" placeholder="该区域主体描述...">${escapeHtml(it.caption || '')}</textarea>
      `;
      row.querySelector('.mi-label').addEventListener('input', (e) => {
        state.mossItems[idx].label = e.target.value;
        persistWorkbench();
      });
      row.querySelector('.mi-bbox').addEventListener('change', (e) => {
        const nums = e.target.value.split(',').map((n) => Number(n.trim()));
        if (nums.length === 4 && nums.every((n) => !Number.isNaN(n))) {
          state.mossItems[idx].bbox = nums;
          persistWorkbench();
        }
      });
      row.querySelector('.mi-cap').addEventListener('input', (e) => {
        state.mossItems[idx].caption = e.target.value;
        persistWorkbench();
      });
      row.querySelector('.mi-del').addEventListener('click', () => {
        state.mossItems.splice(idx, 1);
        if (!state.mossItems.length) {
          state.mossItems.push({ label: 'character', bbox: [-360, -320, 340, 320], caption: '' });
        }
        renderMossItems();
        persistWorkbench();
      });
      list.appendChild(row);
    });
    updateMossCount();
  }

  // ================= LoRA List =================
  // 加速 LoRA（MOSS DMD / Heal Turbo / Anima Turbo）已由「加速 LoRA」槽位单独挂载，
  // 普通 LoRA 列表必须排除，否则会重复挂载或跨管线串味。
  function getAccelLoraSet() {
    const set = new Set();
    (state.remoteModels.loras || []).forEach((n) => {
      if (isMossAccelLora(n) || isAnimaAccelLora(n)) set.add(n);
    });
    return set;
  }

  function pickNewLoraName() {
    const accel = getAccelLoraSet();
    const pool = (state.remoteModels.loras || []).filter((n) => !accel.has(n));
    const used = new Set((state.loras || []).map((l) => (l && l.name) || '').filter(Boolean));
    const fresh = pool.find((n) => !used.has(n));
    if (fresh) return fresh;
    return pool.length ? pool[0] : '';
  }

  // 手动改动 LoRA 列表后必须退出「当前收藏画风」状态，否则顶部会谎报仍在用某套收藏
  function markCustomLoraSet() {
    if (state.activeComboId) {
      state.activeComboId = '';
      renderCombos();
    }
  }

  function addLoraRow() {
    const avail = state.remoteModels.loras || [];
    const drawer = $('adv-drawer');
    if (!avail.length) {
      showToast('尚未同步 5050 的 LoRA 列表，请先点右上角状态胶囊同步', 3400);
      if (drawer) drawer.open = true;
      return false;
    }
    const name = pickNewLoraName();
    if (!name) {
      showToast('5050 上没有可用的普通 LoRA（加速 LoRA 已在加速槽位）', 3400);
      return false;
    }
    state.loras.push({ name, strength_model: 0.7, strength_clip: 0.7, enabled: true });
    markCustomLoraSet();
    renderLoraList();
    updateAdvSummary();
    persistWorkbench();
    return true;
  }

  function clearAllLoras() {
    if (!state.loras.length) {
      showToast('当前没有挂载 LoRA');
      return;
    }
    state.loras = [];
    markCustomLoraSet();
    renderLoraList();
    updateAdvSummary();
    persistWorkbench();
    showToast('已清空 LoRA 列表');
  }

  function renderLoraList() {
    const list = $('lora-list');
    if (!list) return;
    list.innerHTML = '';

    const avail = state.remoteModels.loras || [];
    const accel = getAccelLoraSet();
    const pool = avail.filter((n) => !accel.has(n));
    const filterEl = $('inp-lora-filter');
    const kw = String((filterEl && filterEl.value) || '').trim().toLowerCase();

    const activeCount = (state.loras || []).filter((l) => l && l.enabled !== false && l.name).length;
    const quickCount = $('lora-quick-count');
    const quickChips = $('lora-quick-chips');
    const quickHint = $('lora-quick-hint');
    if (quickCount) quickCount.textContent = `${activeCount} 个`;
    if (quickChips) {
      quickChips.innerHTML = '';
      (state.loras || []).forEach((l, idx) => {
        if (!l || !l.name) return;
        const on = l.enabled !== false;
        const sm = Number(l.strength_model ?? 1);
        const sc = Number(l.strength_clip ?? l.strength_model ?? 1);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'lrm' + (on ? ' on' : '');
        row.innerHTML = '<span class="lrm-dot"></span><span class="lrm-name"></span><span class="lrm-w"></span>';
        row.querySelector('.lrm-name').textContent = String(l.name).replace(/\.safetensors$/i, '').split(/[\\/]/).pop();
        row.querySelector('.lrm-w').textContent = sm === sc ? String(sm) : sm + ' / ' + sc;
        row.title = `${l.name}\nModel ${sm} · CLIP ${sc}\n点击${on ? '停用' : '启用'}`;
        row.addEventListener('click', () => {
          state.loras[idx].enabled = state.loras[idx].enabled === false;
          markCustomLoraSet();
          renderLoraList();
          updateAdvSummary();
          persistWorkbench();
        });
        quickChips.appendChild(row);
      });
    }
    if (quickHint) {
      if (!avail.length) {
        quickHint.classList.remove('hidden');
        quickHint.textContent = '尚未同步 5050 的 LoRA 列表：点右上角「5050 局域网」胶囊即可同步';
      } else if (!activeCount) {
        quickHint.classList.remove('hidden');
        quickHint.textContent = '当前未挂载 LoRA，点「+ 添加 LoRA」可自由组合（不依赖收藏画风）';
      } else {
        quickHint.classList.add('hidden');
      }
    }

    if (!state.loras.length) {
      list.innerHTML = '<div class="sub-hint">未挂载额外 LoRA，点「+ 添加 LoRA」新增一行</div>';
      return;
    }

    state.loras.forEach((l, idx) => {
      const row = document.createElement('div');
      row.className = 'lora-row';
      const options = pool.filter((n) => !kw || String(n).toLowerCase().indexOf(kw) >= 0);
      if (l.name && !options.includes(l.name)) options.unshift(l.name);
      if (!options.length) options.push('');
      row.innerHTML = `
        <div class="lora-row-top">
          <input type="checkbox" class="lr-on" ${l.enabled !== false ? 'checked' : ''} />
          <select class="lr-name"></select>
          <button type="button" class="icon-btn danger lr-del">✕</button>
        </div>
        <div class="lora-weights">
          <span>Model</span>
          <input type="number" step="0.05" class="lr-sm" value="${Number(l.strength_model ?? 1.0)}" />
          <span>CLIP</span>
          <input type="number" step="0.05" class="lr-sc" value="${Number(l.strength_clip ?? l.strength_model ?? 1.0)}" />
        </div>
      `;
      const sel = row.querySelector('.lr-name');
      options.forEach((optName) => {
        const opt = document.createElement('option');
        opt.value = optName;
        opt.textContent = optName || '（5050 无可用 LoRA）';
        sel.appendChild(opt);
      });
      sel.value = l.name || '';

      row.querySelector('.lr-on').addEventListener('change', (e) => {
        state.loras[idx].enabled = e.target.checked;
        markCustomLoraSet();
        renderLoraList();
        updateAdvSummary();
        persistWorkbench();
      });
      sel.addEventListener('change', (e) => {
        const v = e.target.value;
        if (v && state.loras.some((x, i) => i !== idx && x && x.name === v)) {
          showToast('该 LoRA 已在列表中，不能重复挂载', 2800);
          e.target.value = state.loras[idx].name || '';
          return;
        }
        state.loras[idx].name = v;
        markCustomLoraSet();
        persistWorkbench();
      });
      row.querySelector('.lr-sm').addEventListener('change', (e) => {
        state.loras[idx].strength_model = Number(e.target.value) || 0;
        markCustomLoraSet();
        persistWorkbench();
      });
      row.querySelector('.lr-sc').addEventListener('change', (e) => {
        state.loras[idx].strength_clip = Number(e.target.value) || 0;
        markCustomLoraSet();
        persistWorkbench();
      });
      row.querySelector('.lr-del').addEventListener('click', () => {
        state.loras.splice(idx, 1);
        markCustomLoraSet();
        renderLoraList();
        updateAdvSummary();
        persistWorkbench();
      });
      list.appendChild(row);
    });
  }

  // ================= Workbench Params & Persistence =================
  function updateAdvSummary() {
    const steps = $('inp-steps').value || 8;
    const cfg = $('inp-cfg').value || 1.0;
    const activeLoras = state.loras.filter((l) => l.enabled !== false && l.name).length;
    $('adv-summary-tag').textContent = `${steps}步 · CFG ${cfg} · ${activeLoras} LoRA`;
  }

  function syncRatioChips() {
    const w = Number($('inp-width').value);
    const h = Number($('inp-height').value);
    $$('#ratio-strip .chip').forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.w) === w && Number(chip.dataset.h) === h);
    });
  }

  function collectWorkbenchParams() {
    const activeChar = state.characters.find((c) => c.id === state.activeCharId) || null;
    const rawPipe = $('sel-pipeline').value || 'moss';
    const unetName = $('sel-unet').value || '';
    const pipe = (rawPipe === 'moss' && /anima/i.test(unetName)) ? 'anima' : rawPipe;
    const rawClipType = $('inp-clip-type').value.trim();
    const clipType = pipe === 'anima'
      ? ((!rawClipType || rawClipType === 'moss_image') ? 'lumina2' : rawClipType)
      : (rawClipType || 'moss_image');
    return {
      pipeline: pipe,
      unet_name: unetName,
      ckpt_name: pipe === 'checkpoint' ? unetName : '',
      clip_name: $('sel-clip')?.value || (pipe === 'anima' ? 'qwen_3_06b_base.safetensors' : 'qwen3.5_9b_w4a8_gptq.safetensors'),
      clip_type: clipType,
      vae_name: $('sel-vae')?.value || (pipe === 'anima' ? 'qwen_image_vae.safetensors' : 'flux2-vae.safetensors'),
      dmd_enabled: pipe === 'moss' && Boolean($('chk-dmd')?.checked),
      dmd_lora: $('sel-dmd-lora')?.value || '',
      dmd_strength: 1.0,
      loras: state.loras.map((l) => Object.assign({}, l)),
      prompt_mode: state.promptMode,
      raw_prompt: $('inp-raw-prompt').value,
      moss_summary: $('inp-moss-summary').value,
      moss_items: state.mossItems.map((it) => Object.assign({}, it)),
      moss_suffix: $('inp-moss-suffix').value,
      character_id: activeChar ? activeChar.id : '',
      character_name: activeChar ? activeChar.name : '',
      character_prompt: activeChar ? activeChar.prompt : '',
      negative_prompt: $('inp-negative').value,
      width: Number($('inp-width').value) || 896,
      height: Number($('inp-height').value) || 1184,
      steps: Number($('inp-steps').value) || 8,
      cfg: Number($('inp-cfg').value) || 1.0,
      sampler_name: $('sel-sampler').value || 'euler',
      scheduler: $('sel-scheduler').value || 'simple',
      hires_enabled: Boolean($('chk-hires') && $('chk-hires').checked),
      hires_scale: Number(($('inp-hires-scale') && $('inp-hires-scale').value) || 1.3),
      hires_steps: Number(($('inp-hires-steps') && $('inp-hires-steps').value) || 10),
      hires_denoise: Number(($('inp-hires-denoise') && $('inp-hires-denoise').value) || 0.45),
      hires_sampler: ($('sel-hires-sampler') && $('sel-hires-sampler').value) || '',
      hires_method: ($('sel-hires-method') && $('sel-hires-method').value) || 'nearest-exact',
      aura_shift: Number($('inp-aura-shift').value) || 3.0,
      seed: Number($('inp-seed').value),
      batch_count: state.batchCount
    };
  }

  function persistWorkbench() {
    const snap = collectWorkbenchParams();
    snap.activeComboId = state.activeComboId;
    MossStorage.saveWorkbenchState(snap);
  }

  function restoreWorkbench(snap) {
    if (!snap) return;
    state.activeComboId = snap.activeComboId || '';
    state.activeCharId = snap.character_id || '';
    state.batchCount = Number(snap.batch_count) || 1;
    $$('#batch-seg .seg-btn').forEach((b) => b.classList.toggle('active', Number(b.dataset.batch) === state.batchCount));

    $('sel-pipeline').value = snap.pipeline || 'moss';
    $('chk-dmd').checked = snap.dmd_enabled !== false;
    $('inp-width').value = snap.width || 896;
    $('inp-height').value = snap.height || 1184;
    $('inp-steps').value = snap.steps || 8;
    $('inp-cfg').value = snap.cfg !== undefined ? snap.cfg : 1.0;
    $('inp-clip-type').value = snap.clip_type || 'moss_image';
    $('inp-aura-shift').value = snap.aura_shift !== undefined ? snap.aura_shift : 3.0;
    $('inp-seed').value = snap.seed !== undefined && !Number.isNaN(snap.seed) ? snap.seed : -1;
    $('inp-raw-prompt').value = snap.raw_prompt || '';
    $('inp-moss-summary').value = snap.moss_summary || '';
    $('inp-moss-suffix').value = snap.moss_suffix || '';
    $('inp-negative').value = snap.negative_prompt || '';
    if ($('chk-hires')) {
      $('chk-hires').checked = Boolean(snap.hires_enabled);
      if ($('hires-params-wrap')) $('hires-params-wrap').classList.toggle('hidden', !$('chk-hires').checked);
    }
    if ($('inp-hires-scale') && snap.hires_scale) $('inp-hires-scale').value = snap.hires_scale;
    if ($('inp-hires-steps') && snap.hires_steps) $('inp-hires-steps').value = snap.hires_steps;
    if ($('inp-hires-denoise') && snap.hires_denoise) $('inp-hires-denoise').value = snap.hires_denoise;
    if ($('sel-hires-method') && snap.hires_method) $('sel-hires-method').value = snap.hires_method;
    state.loras = Array.isArray(snap.loras) ? snap.loras : [];
    state.mossItems = Array.isArray(snap.moss_items) && snap.moss_items.length
      ? snap.moss_items
      : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];

    refreshModelSelects({
      unet_name: snap.unet_name || snap.ckpt_name || '',
      clip_name: snap.clip_name || 'qwen3.5_9b_w4a8_gptq.safetensors',
      vae_name: snap.vae_name || 'flux2-vae.safetensors',
      dmd_lora: snap.dmd_lora || 'moss_image_sft_8steps_dmd_lora.safetensors',
      sampler_name: snap.sampler_name || 'euler',
      hires_sampler: snap.hires_sampler || '',
      scheduler: snap.scheduler || 'simple'
    });
    setPromptMode(snap.prompt_mode || 'raw');
    syncRatioChips();
    updateAdvSummary();
    updatePromptCount();
    renderCombos();
    renderCharacterStrip();
  }

  // ================= Generation Queue =================
  function getActiveCharacter() {
    if (!state.activeCharId) return null;
    return state.characters.find((c) => c.id === state.activeCharId) || null;
  }

  function updateQueueIndicators() {
    const pending = state.queue.filter((t) => t.status === 'pending' || t.status === 'running');
    const badge = $('queue-badge');
    if (badge) {
      if (pending.length > 0) {
        badge.textContent = String(pending.length);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
    const topBadge = $('topbar-queue-badge');
    const topBtn = $('btn-open-queue');
    if (topBadge) {
      topBadge.textContent = String(pending.length);
      topBadge.classList.toggle('hidden', pending.length === 0);
    }
    if (topBtn) {
      topBtn.classList.toggle('is-running', pending.length > 0);
    }
    const genQueueBtn = $('btn-gen-queue');
    if (genQueueBtn) {
      if (pending.length > 0) {
        genQueueBtn.textContent = `队列 (${pending.length})`;
        genQueueBtn.classList.remove('hidden');
      } else {
        genQueueBtn.classList.add('hidden');
      }
    }

    const running = state.queue.find((t) => t.status === 'running' && !t.cancelled);
    const fill = $('gen-progress-fill');
    if (running) {
      const pct = Number(running.progressPercent);
      const stepHint = running.progressText ? ` · ${running.progressText}` : '';
      $('btn-gen-label').textContent = `生成中 (${running.elapsedSec || 0}s${stepHint})...`;
      $('btn-gen-sub').textContent = pending.length > 1 ? `队列剩余 ${pending.length}` : '点右侧队列可取消';
      if (fill) fill.style.width = (Number.isFinite(pct) && pct > 0 ? Math.min(100, pct) : 0) + '%';
    } else {
      $('btn-gen-label').textContent = '开始生成';
      $('btn-gen-sub').textContent = state.batchCount > 1 ? `${state.batchCount} 张` : '';
      if (fill) fill.style.width = '0%';
    }
    const modalSummary = $('modal-queue-summary');
    if (modalSummary) {
      modalSummary.textContent = pending.length
        ? `进行/排队 ${pending.length} · 共 ${state.queue.length} 个`
        : `共 ${state.queue.length} 个任务`;
    }
    if (state.activeTab === 'tools') renderQueueInto($('queue-list'));
    const qModal = $('modal-queue');
    if (qModal && !qModal.classList.contains('hidden')) {
      renderQueueInto($('modal-queue-list'));
    }
  }

  function renderQueueInto(box) {
    if (!box) return;
    box.innerHTML = '';
    if (!state.queue.length) {
      box.innerHTML = '<div class="sub-hint">暂无出图任务</div>';
      return;
    }
    state.queue.forEach((t) => {
      const div = document.createElement('div');
      div.className = 'queue-item';
      const badgeCls = t.status === 'done'
        ? 'ok'
        : (t.status === 'error' ? 'err' : (t.status === 'cancelled' ? 'warn' : (t.status === 'running' ? '' : 'muted')));
      const runningExtra = t.progressText ? ` (${t.progressText})` : '';
      const statusLabel = {
        pending: '排队中',
        running: `生成中 ${t.elapsedSec || 0}s${runningExtra}`,
        done: `完成 ${t.elapsedSec || 0}s`,
        cancelled: '已取消',
        error: '失败'
      }[t.status] || t.status;

      let actionsHtml = '';
      if (t.status === 'running') {
        actionsHtml = `<button type="button" class="btn-mini danger-text q-cancel" data-id="${escapeHtml(t.id)}">⏹ 停止</button>`;
      } else if (t.status === 'pending') {
        actionsHtml = `<button type="button" class="btn-mini q-cancel" data-id="${escapeHtml(t.id)}">✕ 取消</button>`;
      } else if (t.status === 'error' || t.status === 'cancelled') {
        actionsHtml = `
          <button type="button" class="btn-mini q-retry" data-id="${escapeHtml(t.id)}">↻ 重试</button>
          <button type="button" class="btn-mini q-remove" data-id="${escapeHtml(t.id)}">✕ 删除</button>
        `;
      } else {
        actionsHtml = `<button type="button" class="btn-mini q-remove" data-id="${escapeHtml(t.id)}">✕ 移除</button>`;
      }

      div.innerHTML = `
        <div class="row-between">
          <strong>${escapeHtml(t.title)}</strong>
          <span class="badge ${badgeCls}">${escapeHtml(statusLabel)}</span>
        </div>
        <div class="sub-hint mt-8">${escapeHtml((t.previewPrompt || '').slice(0, 90))}</div>
        ${t.error ? `<div class="sub-hint mt-8" style="color:var(--danger);word-break:break-all;">${escapeHtml(t.error)}</div>` : ''}
        <div class="queue-item-actions">${actionsHtml}</div>
      `;
      box.appendChild(div);
    });

    box.querySelectorAll('.q-cancel').forEach((btn) => {
      btn.addEventListener('click', () => cancelQueueJob(btn.dataset.id));
    });
    box.querySelectorAll('.q-retry').forEach((btn) => {
      btn.addEventListener('click', () => retryQueueJob(btn.dataset.id));
    });
    box.querySelectorAll('.q-remove').forEach((btn) => {
      btn.addEventListener('click', () => removeQueueJob(btn.dataset.id));
    });
  }

  function renderQueue() {
    renderQueueInto($('queue-list'));
    const qModal = $('modal-queue');
    if (qModal && !qModal.classList.contains('hidden')) {
      renderQueueInto($('modal-queue-list'));
    }
  }

  function openQueueModal() {
    renderQueueInto($('modal-queue-list'));
    updateQueueIndicators();
    $('modal-queue').classList.remove('hidden');
  }

  function closeQueueModal() {
    $('modal-queue').classList.add('hidden');
  }

  async function cancelQueueJob(jobId) {
    const job = state.queue.find((t) => t.id === jobId);
    if (!job) return;
    if (job.status === 'pending') {
      job.cancelled = true;
      job.status = 'cancelled';
      updateQueueIndicators();
      showToast('已取消排队任务');
      return;
    }
    if (job.status === 'running') {
      job.cancelled = true;
      job.status = 'cancelled';
      updateQueueIndicators();
      showToast('已发送中断指令，停止当前任务');
      try {
        const baseUrl = currentComfyUrl();
        await MossComfy.interruptCurrent(baseUrl);
        if (job.promptId) {
          await MossComfy.clearRemoteQueue(baseUrl, [job.promptId]);
        }
      } catch (e) {
        console.warn('Interrupt failed:', e);
      }
    }
  }

  async function interruptCurrentJob() {
    const running = state.queue.find((t) => t.status === 'running' && !t.cancelled);
    if (running) {
      await cancelQueueJob(running.id);
      return;
    }
    showToast('正在向 5050 发送中断当前出图请求...');
    try {
      await MossComfy.interruptCurrent(currentComfyUrl());
      showToast('已发送 5050 中断指令');
    } catch (e) {
      showToast('发送中断失败：' + ((e && e.message) || e), 2600);
    }
  }

  function cancelAllPendingJobs() {
    let n = 0;
    state.queue.forEach((t) => {
      if (t.status === 'pending') {
        t.cancelled = true;
        t.status = 'cancelled';
        n++;
      }
    });
    updateQueueIndicators();
    showToast(n ? `已取消 ${n} 个等待中的任务` : '没有等待中的任务');
  }

  function retryQueueJob(jobId) {
    const job = state.queue.find((t) => t.id === jobId);
    if (!job) return;
    job.cancelled = false;
    job.promptId = '';
    job.status = 'pending';
    job.elapsedSec = 0;
    job.error = '';
    updateQueueIndicators();
    showToast('已重新加入队列');
    processQueue();
  }

  function removeQueueJob(jobId) {
    state.queue = state.queue.filter((t) => t.id !== jobId);
    updateQueueIndicators();
    renderQueue();
  }

  function enqueueGeneration() {
    const params = collectWorkbenchParams();
    const exactSnap = state.exactGraph ? JSON.parse(JSON.stringify(state.exactGraph)) : null;
    const builtPositive = MossComfy.buildPositivePrompt(params);
    if (!builtPositive.trim() && !exactSnap) {
      showToast('请先输入提示词或选择角色卡');
      return;
    }
    if (!exactSnap && !params.unet_name && !params.ckpt_name) {
      showToast('尚未选定底模，请先点击右上角连接 5050 或选择收藏画风');
      return;
    }
    const count = Math.max(1, Math.min(4, Number(params.batch_count) || 1));
    for (let i = 0; i < count; i++) {
      const itemParams = JSON.parse(JSON.stringify(params));
      if (count > 1 && itemParams.seed >= 0) {
        itemParams.seed = itemParams.seed + i;
      }
      state.queue.unshift({
        id: 'job_' + Date.now() + '_' + i,
        title: exactSnap
          ? `1:1原图 · ${itemParams.width}×${itemParams.height} · ${itemParams.steps}步`
          : `${itemParams.width}×${itemParams.height} · ${itemParams.steps}步`,
        previewPrompt: builtPositive || (exactSnap && exactSnap.origPositive) || '',
        params: itemParams,
        exactGraph: exactSnap,
        promptId: '',
        cancelled: false,
        status: 'pending',
        elapsedSec: 0,
        error: ''
      });
    }
    updateQueueIndicators();
    showToast(count > 1 ? `已加入 ${count} 张出图任务` : (exactSnap ? '已提交 1:1 原图工作流任务' : '已提交出图任务'));
    processQueue();
  }

  function syncPersistedActiveJobs() {
    if (!window.MossStorage || typeof MossStorage.saveActiveJobs !== 'function') return;
    const active = state.queue
      .filter((t) => t && t.promptId && !t.cancelled && (t.status === 'running' || t.status === 'pending'))
      .map((t) => ({
        id: t.id,
        promptId: t.promptId,
        baseUrl: t.baseUrl || currentComfyUrl(),
        title: t.title,
        previewPrompt: t.previewPrompt,
        positiveText: t.positiveText || t.previewPrompt || '',
        builtMeta: t.builtMeta || null,
        params: t.params || null,
        createdAt: t.createdAt || Date.now()
      }));
    MossStorage.saveActiveJobs(active);
  }

  async function saveJobImagesToGallery(job, baseUrl, images, builtMeta, positiveText) {
    let savedCount = 0;
    let blobErr = null;
    for (const imgInfo of images) {
      if (job && job.cancelled) break;
      try {
        const blob = await MossComfy.fetchImageBlob(baseUrl, imgInfo);
        const filename = imgInfo.filename || ('moss_' + Date.now() + '.png');
        const params = (job && job.params) || {};
        const rec = await MossStorage.addGalleryItem({
          blob,
          filename,
          prompt: positiveText || (job && job.previewPrompt) || '',
          negative: params.negative_prompt || '',
          seed: builtMeta && builtMeta.seed !== undefined ? builtMeta.seed : params.seed,
          width: (builtMeta && builtMeta.width) || params.width,
          height: (builtMeta && builtMeta.height) || params.height,
          steps: (builtMeta && builtMeta.steps) || params.steps,
          cfg: (builtMeta && builtMeta.cfg) || params.cfg,
          unet_name: params.unet_name || params.ckpt_name || '',
          params: Object.assign({}, params, builtMeta && builtMeta.seed !== undefined ? { seed: builtMeta.seed } : {})
        });
        savedCount += 1;
        if (state.config && state.config.auto_save_gallery) {
          saveImageToDevice(rec, true).catch(() => {});
        }
      } catch (e) {
        blobErr = e;
      }
    }
    return { savedCount, blobErr };
  }

  async function recoverPersistedJobs(silent) {
    if (state.recoveringJobs || !window.MossStorage || typeof MossStorage.loadActiveJobs !== 'function') return;
    const saved = MossStorage.loadActiveJobs();
    if (!saved.length) return;
    state.recoveringJobs = true;
    let recoveredCount = 0;
    const stillActive = [];
    try {
      for (const job of saved) {
        if (!job || !job.promptId) continue;
        // 过期超过 2 小时的残留任务自动丢弃
        if (Date.now() - (Number(job.createdAt) || 0) > 2 * 60 * 60 * 1000) continue;
        const alreadyInQueue = state.queue.some((t) => t.promptId === job.promptId && (t.status === 'running' || t.status === 'pending'));
        if (alreadyInQueue) {
          stillActive.push(job);
          continue;
        }
        const baseUrl = job.baseUrl || currentComfyUrl();
        try {
          const chk = await MossComfy.checkPromptOnce(baseUrl, job.promptId);
          if (chk.status === 'done' && chk.images && chk.images.length) {
            const { savedCount } = await saveJobImagesToGallery(job, baseUrl, chk.images, job.builtMeta, job.positiveText);
            if (savedCount > 0) recoveredCount += savedCount;
          } else if (chk.status === 'error') {
            if (!silent) showToast('后台任务执行失败：' + (chk.error || '未知错误'), 3200);
          } else if (chk.status === 'pending' || chk.status === 'running') {
            stillActive.push(job);
            state.queue.unshift({
              id: job.id || ('job_' + Date.now()),
              title: (job.title || '后台恢复') + ' (续接)',
              previewPrompt: job.previewPrompt || '',
              positiveText: job.positiveText || job.previewPrompt || '',
              params: job.params || {},
              builtMeta: job.builtMeta || null,
              exactGraph: null,
              baseUrl,
              promptId: job.promptId,
              cancelled: false,
              status: 'pending',
              elapsedSec: Math.max(0, Math.round((Date.now() - (Number(job.createdAt) || Date.now())) / 1000)),
              progressPercent: 0,
              progressText: '续接中',
              error: '',
              createdAt: job.createdAt || Date.now()
            });
          }
        } catch (_) {
          // 网络暂不通时保留在列表里等待下次切回前台
          stillActive.push(job);
        }
      }
      MossStorage.saveActiveJobs(stillActive);
      if (recoveredCount > 0) {
        await reloadGallery();
        showToast(`已从 5050 捞回 ${recoveredCount} 张后台出图并存入画廊`, 3200);
      }
      if (state.queue.some((t) => t.status === 'pending' && t.promptId)) {
        updateQueueIndicators();
        processQueue();
      }
    } finally {
      state.recoveringJobs = false;
    }
  }

  async function processQueue() {
    if (state.queueProcessing) return;
    const next = [...state.queue].reverse().find((t) => t.status === 'pending' && !t.cancelled);
    if (!next) return;
    state.queueProcessing = true;
    next.status = 'running';
    if (!next.elapsedSec) next.elapsedSec = 0;
    next.progressPercent = next.progressPercent || 0;
    next.progressText = next.progressText || '';
    updateQueueIndicators();

    try {
      const baseUrl = next.baseUrl || currentComfyUrl();
      let builtMeta = next.builtMeta || null;
      let positiveText = next.positiveText || next.previewPrompt || '';
      if (!next.promptId) {
        const built = next.exactGraph
          ? MossComfy.buildExactReplayGraph(next.exactGraph, next.params, state.remoteModels)
          : MossComfy.buildWorkflowGraph(next.params, state.remoteModels);
        builtMeta = { seed: built.seed, width: built.width, height: built.height, steps: built.steps, cfg: built.cfg };
        positiveText = built.positiveText;
        next.builtMeta = builtMeta;
        next.positiveText = positiveText;
        next.baseUrl = baseUrl;
        const promptId = await MossComfy.submitPrompt(baseUrl, built.graph, state.clientId);
        next.promptId = promptId;
        syncPersistedActiveJobs();
      }
      if (next.cancelled) {
        try {
          await MossComfy.interruptCurrent(baseUrl);
          await MossComfy.clearRemoteQueue(baseUrl, [next.promptId]);
        } catch (cancelErr) {
          console.warn('远端取消任务失败:', cancelErr);
        }
        const err = new Error('任务已取消');
        err.cancelled = true;
        throw err;
      }
      const res = await MossComfy.waitForResult(baseUrl, next.promptId, (sec) => {
        next.elapsedSec = sec;
        updateQueueIndicators();
      }, () => Boolean(next.cancelled), {
        clientId: state.clientId,
        onProgress: (prog) => {
          if (!prog) return;
          if (prog.stage === 'sampling' && prog.max > 0) {
            next.progressPercent = prog.percent;
            next.progressText = `${prog.value}/${prog.max}步`;
          } else if (prog.stage === 'finishing') {
            next.progressPercent = 100;
            next.progressText = '解码保存中';
          } else if (prog.stage === 'executing' && !next.progressText) {
            next.progressText = '加载执行中';
          }
          updateQueueIndicators();
        }
      });
      if (next.cancelled) {
        const err = new Error('任务已取消');
        err.cancelled = true;
        throw err;
      }
      next.elapsedSec = res.elapsedSec;
      if (!res.images || !res.images.length) {
        throw new Error(res.noImages
          ? '远端已执行完成，但 outputs 里没有图片（检查工作流是否含 SaveImage 节点）'
          : '远端执行结束但未返回图片');
      }
      const { savedCount, blobErr } = await saveJobImagesToGallery(next, baseUrl, res.images, builtMeta, positiveText);
      if (!savedCount) {
        throw new Error('图片下载失败：' + ((blobErr && blobErr.message) || '未知原因'));
      }
      if (next.cancelled) {
        next.status = 'cancelled';
      } else {
        next.status = 'done';
        next.progressPercent = 100;
        await reloadGallery();
        showToast(`出图完成（${next.elapsedSec}s），已存入画廊`);
      }
    } catch (e) {
      if ((e && e.cancelled) || next.cancelled) {
        next.status = 'cancelled';
        next.error = '';
      } else {
        next.status = 'error';
        next.error = (e && e.message) ? e.message : String(e);
        showToast('出图失败：' + next.error.slice(0, 60), 3600);
      }
    } finally {
      syncPersistedActiveJobs();
      state.queueProcessing = false;
      updateQueueIndicators();
      setTimeout(processQueue, 200);
    }
  }

  // ================= Gallery & Lightbox =================
  function revokeGalleryCardUrls() {
    if (Array.isArray(state.galleryCardUrls) && state.galleryCardUrls.length) {
      state.galleryCardUrls.forEach((u) => {
        try { URL.revokeObjectURL(u); } catch (_) { /* ignore */ }
      });
    }
    state.galleryCardUrls = [];
  }

  async function resolveFullGalleryItem(item) {
    if (!item) return null;
    if (item.blob instanceof Blob) return item;
    if (item.id && window.MossStorage && typeof MossStorage.getGalleryItem === 'function') {
      return await MossStorage.getGalleryItem(item.id);
    }
    return item;
  }

  async function reloadGallery() {
    if (window.MossStorage && typeof MossStorage.listGallerySummaries === 'function') {
      state.galleryItems = await MossStorage.listGallerySummaries();
    } else {
      state.galleryItems = await MossStorage.listGalleryItems();
    }
    if (!state.galleryItems || state.galleryItems.length === 0) {
      const now = Date.now();
      state.galleryItems = [
        {
          id: 'mock-1',
          createdAt: now - 60000,
          prompt: '1girl, solo, pastel lavender hair, cat ears, smiling, sunlit cafe, 2.5d anime style, soft lighting',
          model: 'moss_image_sft_int8',
          width: 896,
          height: 1152,
          steps: 20,
          cfg: 3.8,
          seed: 102488,
          thumbUrl: 'img/nekobrush.png?v=70',
          url: 'img/nekobrush.png?v=70'
        },
        {
          id: 'mock-2',
          createdAt: now - 180000,
          prompt: 'landscape, starry night sky, nebula purple clouds, glowing lanterns, anime background art',
          model: 'anima_v2_fp16',
          width: 1152,
          height: 896,
          steps: 24,
          cfg: 4.5,
          seed: 204911,
          thumbUrl: 'img/nekobrush.png?v=70',
          url: 'img/nekobrush.png?v=70'
        },
        {
          id: 'mock-3',
          createdAt: now - 360000,
          prompt: 'chibi, cute mascot cat holding a glowing golden paintbrush, clean white background, sticker',
          model: 'moss_dmd_8steps',
          width: 1024,
          height: 1024,
          steps: 8,
          cfg: 1.0,
          seed: 309922,
          thumbUrl: 'img/nekobrush.png?v=70',
          url: 'img/nekobrush.png?v=70'
        }
      ];
    }
    if (state.activeTab === 'gallery') renderGallery();
  }

  function updateGalleryBatchBar() {
    const bar = $('gallery-batch-bar');
    const selBtn = $('btn-gallery-select');
    const cnt = $('gallery-batch-count');
    if (selBtn) selBtn.textContent = state.gallerySelectMode ? '退出多选' : '多选';
    if (bar) bar.classList.toggle('hidden', !state.gallerySelectMode);
    if (cnt) cnt.textContent = `已选 ${state.gallerySelectedIds.size} 张`;
  }

  function renderGallery() {
    const grid = $('gallery-grid');
    const empty = $('gallery-empty');
    const moreWrap = $('gallery-more-wrap');
    const countHint = $('gallery-count-hint');
    const kw = (state.gallerySearch || '').trim().toLowerCase();
    const items = state.galleryItems.filter((it) => {
      if (state.galleryFilter === 'fav' && !it.favorite) return false;
      if (!kw) return true;
      return (
        String(it.prompt || '').toLowerCase().includes(kw) ||
        String(it.unet_name || '').toLowerCase().includes(kw)
      );
    });
    state.galleryFiltered = items;
    revokeGalleryCardUrls();
    grid.innerHTML = '';
    empty.classList.toggle('hidden', items.length > 0);
    if (countHint) countHint.textContent = `${items.length} 张`;
    updateGalleryBatchBar();

    const limit = Math.max(state.galleryPageSize || 24, state.galleryVisibleLimit || 24);
    const visible = items.slice(0, limit);
    if (moreWrap) {
      moreWrap.classList.toggle('hidden', items.length <= visible.length);
      const moreBtn = $('btn-gallery-more');
      if (moreBtn && items.length > visible.length) {
        moreBtn.textContent = `加载更多（剩余 ${items.length - visible.length} 张）`;
      }
    }

    visible.forEach((it, idx) => {
      const card = document.createElement('div');
      const isSelected = state.gallerySelectMode && state.gallerySelectedIds.has(it.id);
      card.className = 'gallery-item' + (isSelected ? ' selected' : '');
      let src = it.thumb || '';
      if (!src && it.blob instanceof Blob) {
        src = URL.createObjectURL(it.blob);
        state.galleryCardUrls.push(src);
      }
      card.innerHTML = `
        ${state.gallerySelectMode ? `<span class="gallery-select-dot">${isSelected ? '✓' : ''}</span>` : ''}
        ${it.favorite ? '<span class="gallery-fav-dot">★</span>' : ''}
        <img src="${escapeHtml(src)}" loading="lazy" alt="gen" />
        <div class="gallery-item-foot">
          <span>${escapeHtml(it.width || '')}×${escapeHtml(it.height || '')}</span>
          <span>${escapeHtml(it.steps || '')}步</span>
        </div>
      `;
      if (!src && it.id && it.hasBlob) {
        resolveFullGalleryItem(it).then(async (full) => {
          if (!full || !(full.blob instanceof Blob)) return;
          const thumb = await MossStorage.makeThumbnail(full.blob, 360);
          if (thumb) {
            it.thumb = thumb;
            MossStorage.updateGalleryThumb(it.id, thumb).catch(() => {});
            const imgEl = card.querySelector('img');
            if (imgEl) imgEl.src = thumb;
          }
        }).catch(() => {});
      }
      card.addEventListener('click', () => {
        if (state.gallerySelectMode) {
          if (state.gallerySelectedIds.has(it.id)) {
            state.gallerySelectedIds.delete(it.id);
          } else {
            state.gallerySelectedIds.add(it.id);
          }
          card.classList.toggle('selected', state.gallerySelectedIds.has(it.id));
          const dot = card.querySelector('.gallery-select-dot');
          if (dot) dot.textContent = state.gallerySelectedIds.has(it.id) ? '✓' : '';
          updateGalleryBatchBar();
          return;
        }
        openLightbox(idx);
      });
      grid.appendChild(card);
    });
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.galleryFiltered.length) return;
    state.lightboxIndex = index;
    const item = state.galleryFiltered[index];
    if (state.lightboxUrl) {
      URL.revokeObjectURL(state.lightboxUrl);
      state.lightboxUrl = '';
    }
    if (item.blob instanceof Blob) {
      state.lightboxUrl = URL.createObjectURL(item.blob);
      $('lb-img').src = state.lightboxUrl;
    } else {
      $('lb-img').src = item.thumb || '';
      resolveFullGalleryItem(item).then((full) => {
        if (state.lightboxIndex !== index || !full || !(full.blob instanceof Blob)) return;
        if (state.lightboxUrl) URL.revokeObjectURL(state.lightboxUrl);
        state.lightboxUrl = URL.createObjectURL(full.blob);
        $('lb-img').src = state.lightboxUrl;
      }).catch(() => {});
    }
    $('lb-counter').textContent = `${index + 1} / ${state.galleryFiltered.length}`;
    $('lb-fav').textContent = item.favorite ? '★ 已收藏' : '☆ 收藏';
    $('lb-meta').textContent = `${item.unet_name || ''} · ${item.width}×${item.height} · ${item.steps}步 · Seed ${item.seed}
${item.prompt || ''}`;
    $('lightbox').classList.remove('hidden');
  }

  function closeLightbox() {
    $('lightbox').classList.add('hidden');
    if (state.lightboxUrl) {
      URL.revokeObjectURL(state.lightboxUrl);
      state.lightboxUrl = '';
    }
  }

  async function saveImageToDevice(item, silent) {
    const full = await resolveFullGalleryItem(item);
    if (!full || !(full.blob instanceof Blob)) {
      if (!silent) showToast('原图数据不可用');
      return false;
    }
    const filename = full.filename || ('MOSS_' + Date.now() + '.png');
    const mimeType = full.blob.type || 'image/png';
    const cap = window.Capacitor;
    // 1) 原生 MediaStore 直写：系统相册立刻能看到，卸载 App 也不会丢
    if (cap && cap.Plugins && cap.Plugins.SaveToGallery) {
      try {
        const dataUrl = await MossStorage.blobToDataUrl(full.blob);
        const res = await cap.Plugins.SaveToGallery.save({
          data: dataUrl,
          filename: filename,
          mimeType: mimeType,
          album: 'MOSS_Studio'
        });
        if (!silent) showToast('已存入相册：' + ((res && res.path) || 'Pictures/MOSS_Studio'));
        return true;
      } catch (e) {
        console.warn('SaveToGallery failed, falling back to Filesystem:', e);
      }
    }
    // 2) 回退：Filesystem 写外部存储
    if (cap && cap.Plugins && cap.Plugins.Filesystem) {
      try {
        const dataUrl = await MossStorage.blobToDataUrl(full.blob);
        const base64 = String(dataUrl).split(',')[1] || '';
        await cap.Plugins.Filesystem.writeFile({
          path: 'Pictures/MOSS_Studio/' + filename,
          data: base64,
          directory: 'EXTERNAL_STORAGE',
          recursive: true
        });
        if (!silent) showToast('已保存到：Pictures/MOSS_Studio');
        return true;
      } catch (e) {
        console.warn('Capacitor Filesystem save failed, falling back:', e);
      }
    }
    // 3) 浏览器兜底：触发下载
    const url = URL.createObjectURL(full.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (!silent) showToast('已触发浏览器下载');
    return true;
  }

  // ================= PNG Workflow Parser =================
  function renderParseResult(parsed) {
    state.lastParsed = parsed;
    const remap = MossComfy.remapModelsToRemote(parsed, state.remoteModels);
    state.lastRemap = remap;
    const box = $('parse-result');
    box.classList.remove('hidden');

    const badges = [];
    const pushBadge = (label, st) => {
      if (!st || !st.raw) return;
      const cls = !remap.hasRemote ? 'muted' : (st.ok ? 'ok' : 'err');
      const tag = !remap.hasRemote ? '未连 5050' : (st.ok ? '5050 已有' : '5050 缺失');
      badges.push(`<span class="badge ${cls}">${escapeHtml(label)}: ${escapeHtml(st.raw)} (${tag})</span>`);
    };
    pushBadge('UNET', remap.status.unet);
    pushBadge('CKPT', remap.status.ckpt);
    pushBadge('CLIP', remap.status.clip);
    pushBadge('VAE', remap.status.vae);
    pushBadge('DMD', remap.status.dmd);
    remap.status.loras.forEach((l) => pushBadge('LoRA', l));

    const metaLine = [
      parsed.width && parsed.height ? `${parsed.width}×${parsed.height}` : '',
      parsed.steps ? `${parsed.steps}步` : '',
      parsed.cfg !== null && parsed.cfg !== undefined ? `CFG ${parsed.cfg}` : '',
      parsed.seed !== null && parsed.seed !== undefined ? `Seed ${parsed.seed}` : ''
    ].filter(Boolean).join(' · ');

    const hasRawGraph = Boolean(parsed.raw_graph && Object.keys(parsed.raw_graph).length > 0);
    const nodeCount = hasRawGraph
      ? ((parsed.raw_graph_meta && parsed.raw_graph_meta.node_count) || Object.keys(parsed.raw_graph).length)
      : 0;

    box.innerHTML = `
      <div class="parse-box">
        <div class="row-between">
          <strong>来源：${escapeHtml(parsed.source || 'unknown')}</strong>
          <span class="sub-hint">${escapeHtml(metaLine)}</span>
        </div>
        ${parsed.note ? `<div class="sub-hint mt-8" style="color:var(--warn)">${escapeHtml(parsed.note)}</div>` : ''}
        <div class="parse-prompt">${escapeHtml(parsed.positive || '（未提取到正向提示词）')}</div>
        ${badges.length ? `<div class="parse-tag-list">${badges.join('')}</div>` : ''}
        ${hasRawGraph ? `<div id="parse-exact-status" class="sub-hint mt-8">正在校验 5050 节点完整性（共 ${nodeCount} 个节点）...</div>` : ''}
        <div class="grid-2 mt-8">
          <button id="btn-import-prompt-only" type="button" class="btn-secondary">仅导入提示词</button>
          <button id="btn-import-all-safe" type="button" class="btn-primary">安全导入全部</button>
        </div>
        ${hasRawGraph ? `<button id="btn-import-exact-graph" type="button" class="btn-primary full-w mt-8">🎯 1:1 原图工作流直跑（${nodeCount} 节点原样复刻）</button>` : ''}
        ${parsed.positive ? '<button id="btn-import-strip-char" type="button" class="btn-secondary full-w mt-8">🧹 去角色仅导画风构图</button>' : ''}
        ${parsed.positive ? '<button id="btn-parse-save-vault" type="button" class="btn-secondary full-w mt-8">★ 存到提示词库</button>' : ''}
      </div>
    `;

    let exactNodeCheck = { ok: true, missingNodes: [], checked: 0 };
    if (hasRawGraph) {
      const statusEl = $('parse-exact-status');
      const nodeTypes = (parsed.raw_graph_meta && parsed.raw_graph_meta.node_types) || [];
      if (state.remoteModels.synced && nodeTypes.length) {
        MossComfy.checkRemoteNodeTypes(currentComfyUrl(), nodeTypes).then((chk) => {
          exactNodeCheck = chk;
          if (!statusEl) return;
          if (chk.ok && remap.missing.length === 0) {
            statusEl.style.color = 'var(--ok, #4ade80)';
            statusEl.textContent = `✅ 5050 已齐全全部 ${chk.checked} 类节点与所有模型，可 1:1 原图直跑`;
          } else {
            const parts = [];
            if (remap.missing.length) parts.push(`缺 ${remap.missing.length} 个模型`);
            if (!chk.ok) parts.push(`缺 ${chk.missingNodes.length} 类节点（${chk.missingNodes.slice(0, 3).join(', ')}）`);
            statusEl.style.color = 'var(--warn)';
            statusEl.textContent = `⚠️ ${parts.join('，')}；1:1 直跑可能报错，可用「安全导入全部」自动平替`;
          }
        }).catch(() => {
          if (statusEl) statusEl.textContent = `共 ${nodeCount} 节点（节点在线校验失败，可直接尝试 1:1 导入）`;
        });
      } else if (statusEl) {
        statusEl.textContent = remap.hasRemote
          ? (remap.missing.length === 0 ? `✅ 模型齐全（共 ${nodeCount} 节点），可 1:1 原图直跑` : `⚠️ 5050 缺少 ${remap.missing.length} 个模型`)
          : `未连接 5050，已就绪原图 ${nodeCount} 节点`;
      }
      const exactBtn = $('btn-import-exact-graph');
      if (exactBtn) {
        exactBtn.addEventListener('click', () => {
          if (exactNodeCheck && !exactNodeCheck.ok) {
            showToast(`5050 缺少节点：${exactNodeCheck.missingNodes.slice(0, 3).join(', ')}，请改用安全导入`, 3800);
            return;
          }
          if (remap.hasRemote && remap.missing.length > 0) {
            showToast(`5050 缺少 ${remap.missing.length} 个模型，先为你切入 1:1 直跑（提交前可确认模型是否已同步）`, 3600);
          }
          importParsedToWorkbench(parsed, remap, false, true);
        });
      }
    }

    $('btn-import-prompt-only').addEventListener('click', () => importParsedToWorkbench(parsed, remap, true, false));
    $('btn-import-all-safe').addEventListener('click', () => importParsedToWorkbench(parsed, remap, false, false));
    const importStripBtn = $('btn-import-strip-char');
    if (importStripBtn) {
      importStripBtn.addEventListener('click', () => {
        importParsedToWorkbench(parsed, remap, false);
        const activeChar = getActiveCharacter();
        applyStripCharacter({
          useAi: false,
          keepBboxPlaceholder: true,
          replaceWithCharPrompt: activeChar ? activeChar.prompt : ''
        });
      });
    }
    const saveVaultBtn = $('btn-parse-save-vault');
    if (saveVaultBtn) {
      saveVaultBtn.addEventListener('click', async () => {
        const text = parsed.moss_layout && window.MossInterrogate
          ? MossInterrogate.serializeMossLayout(parsed.moss_layout)
          : parsed.positive;
        await MossStorage.addSavedPrompt({
          title: 'PNG 解析 · ' + (parsed.unet_name || parsed.source || '未命名').slice(0, 22),
          prompt: text,
          negative: parsed.negative || '',
          format: parsed.moss_layout ? 'moss_layout' : 'natural',
          moss_layout: parsed.moss_layout || null,
          source_label: 'PNG · ' + (parsed.source || 'comfyui'),
          starred: true
        });
        await reloadPromptVault();
        showToast('已收藏到提示词库');
      });
    }
  }

  function importParsedToWorkbench(parsed, remap, promptOnly, exactMode) {
    pushPromptUndo('PNG 导入');
    if (parsed.moss_layout) {
      $('inp-moss-summary').value = parsed.moss_layout.summary || '';
      state.mossItems = parsed.moss_layout.items && parsed.moss_layout.items.length
        ? parsed.moss_layout.items
        : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
      $('inp-moss-suffix').value = parsed.moss_layout.suffix || '';
      $('inp-raw-prompt').value = '';
      setPromptMode('moss');
    } else {
      $('inp-raw-prompt').value = parsed.positive || '';
      $('inp-moss-summary').value = '';
      // 非 MOSS 分框 PNG（如 Anima / SDXL）导入时清空残留的 MOSS 画风后缀，防止 @wetgloss / muqiu 串味
      $('inp-moss-suffix').value = '';
      setPromptMode('raw');
    }
    $('inp-negative').value = parsed.negative || '';

    if (promptOnly) {
      persistWorkbench();
      switchTab('create');
      showToast('已仅导入提示词（保留当前模型与 LoRA）');
      return;
    }

    const mapped = remap.mapped;
    // 自动同步管线类型与 CLIP 类型（解决 Anima PNG 被跑进 MOSS 模板的问题）
    const targetPipe = parsed.pipeline
      || ((mapped.unet_name && /anima/i.test(mapped.unet_name)) || (parsed.unet_name && /anima/i.test(parsed.unet_name)) || parsed.clip_type === 'lumina2'
        ? 'anima'
        : (mapped.ckpt_name && !mapped.unet_name ? 'checkpoint' : 'moss'));
    $('sel-pipeline').value = targetPipe;
    $('inp-clip-type').value = parsed.clip_type || (targetPipe === 'anima' ? 'lumina2' : 'moss_image');
    if (parsed.width && parsed.height) {
      $('inp-width').value = Math.round(parsed.width / 16) * 16;
      $('inp-height').value = Math.round(parsed.height / 16) * 16;
      syncRatioChips();
    }
    if (parsed.steps) $('inp-steps').value = parsed.steps;
    if (parsed.cfg !== null && parsed.cfg !== undefined) $('inp-cfg').value = parsed.cfg;
    if (parsed.seed !== null && parsed.seed !== undefined) $('inp-seed').value = parsed.seed;
    if (parsed.aura_shift !== null && parsed.aura_shift !== undefined) $('inp-aura-shift').value = parsed.aura_shift;

    // 同步二阶段放大（Hires Fix）状态
    if ($('chk-hires')) {
      const hr = parsed.hires && parsed.hires.enabled ? parsed.hires : null;
      $('chk-hires').checked = Boolean(hr);
      if ($('hires-params-wrap')) $('hires-params-wrap').classList.toggle('hidden', !hr);
      if (hr) {
        if ($('inp-hires-scale') && hr.scale_by) $('inp-hires-scale').value = hr.scale_by;
        if ($('inp-hires-steps') && hr.steps) $('inp-hires-steps').value = hr.steps;
        if ($('inp-hires-denoise') && hr.denoise) $('inp-hires-denoise').value = hr.denoise;
        if ($('sel-hires-method') && hr.upscale_method) $('sel-hires-method').value = hr.upscale_method;
      }
    }

    // 仅在 5050 存在对应模型时覆盖，缺失时保留当前有效配置防 400；加速 LoRA 按目标管线严格隔离
    const prevAccel = $('sel-dmd-lora').value;
    let nextAccel = '';
    let nextAccelEnabled = false;
    if (targetPipe === 'moss') {
      nextAccel = mapped.dmd_lora || (isAnimaAccelLora(prevAccel) ? pickDefaultMossDmd(state.remoteModels.loras) : prevAccel);
      nextAccelEnabled = Boolean(mapped.dmd_lora);
    } else if (targetPipe === 'anima') {
      const animaAccelInLoras = (mapped.loras || []).find((l) => /anima.*(turbo|8step|dmd|fast)/i.test(l.name || ''));
      if (mapped.dmd_lora && !isMossAccelLora(mapped.dmd_lora)) {
        nextAccel = mapped.dmd_lora;
        nextAccelEnabled = true;
      } else if (animaAccelInLoras) {
        nextAccel = animaAccelInLoras.name;
        nextAccelEnabled = false; // 已在普通 LoRA 列表中，避免重复挂载
      } else {
        nextAccel = pickDefaultAnimaTurbo(state.remoteModels.loras);
        nextAccelEnabled = false;
      }
    }
    const keep = {
      unet_name: mapped.unet_name || mapped.ckpt_name || $('sel-unet').value,
      clip_name: mapped.clip_name || $('sel-clip').value,
      vae_name: mapped.vae_name || $('sel-vae').value,
      dmd_lora: nextAccel,
      sampler_name: parsed.sampler_name || $('sel-sampler').value,
      hires_sampler: (parsed.hires && parsed.hires.sampler_name) || '',
      scheduler: parsed.scheduler || $('sel-scheduler').value
    };
    $('chk-dmd').checked = nextAccelEnabled;
    if (mapped.loras.length > 0 || !parsed.loras.length) {
      state.loras = mapped.loras;
    }

    if (exactMode && parsed.raw_graph) {
      const alignedW = parsed.width ? Math.round(parsed.width / 16) * 16 : (Number($('inp-width').value) || 896);
      const alignedH = parsed.height ? Math.round(parsed.height / 16) * 16 : (Number($('inp-height').value) || 1184);
      state.exactGraph = {
        graph: JSON.parse(JSON.stringify(parsed.raw_graph)),
        meta: parsed.raw_graph_meta ? JSON.parse(JSON.stringify(parsed.raw_graph_meta)) : {},
        origPositive: String(parsed.positive || '').trim(),
        origNegative: String(parsed.negative || '').trim(),
        origWidth: alignedW,
        origHeight: alignedH,
        origSteps: parsed.steps,
        origCfg: parsed.cfg,
        origSampler: parsed.sampler_name || '',
        origScheduler: parsed.scheduler || '',
        origSeed: parsed.seed,
        sourceLabel: mapped.unet_name || parsed.unet_name || mapped.ckpt_name || parsed.ckpt_name || parsed.source || 'PNG',
        nodeCount: (parsed.raw_graph_meta && parsed.raw_graph_meta.node_count) || Object.keys(parsed.raw_graph).length
      };
      renderExactGraphBanner();
    } else {
      clearExactGraph(true);
    }

    refreshModelSelects(keep);
    updateAdvSummary();
    updatePromptCount();
    persistWorkbench();
    switchTab('create');

    if (exactMode && parsed.raw_graph) {
      showToast(`已进入 1:1 原图工作流直跑模式（共 ${state.exactGraph.nodeCount} 节点）`, 3200);
    } else if (remap.missing.length > 0) {
      showToast(`已安全导入，已自动跳过 ${remap.missing.length} 个 5050 缺失项`, 3200);
    } else {
      showToast('已完整导入到生图工作台');
    }
  }

  function getVisionApiSettings() {
    const saved = MossStorage.loadVisionApiConfig() || {};
    const urlEl = $('inp-api-url');
    const keyEl = $('inp-api-key');
    const modelEl = $('inp-api-model');
    return {
      baseUrl: String((urlEl && urlEl.value) || saved.apiBaseUrl || '').trim(),
      apiKey: String((keyEl && keyEl.value) || saved.apiKey || '').trim(),
      model: String((modelEl && modelEl.value) || saved.apiModel || '').trim()
    };
  }

  function isCharLabelStr(lbl) {
    return /^(character|person|girl|boy|woman|man|subject|人物|角色)/i.test(String(lbl || '').trim());
  }

  async function applyStripCharacter(opts) {
    const o = opts || {};
    if (!window.MossInterrogate || typeof MossInterrogate.stripCharacterLocal !== 'function') {
      showToast('剔除模块未加载');
      return;
    }
    const statusEl = $('strip-ai-status');
    const aiBtn = $('btn-strip-ai');
    const localBtn = $('btn-strip-local');
    const snap = capturePromptSnapshot();
    const params = {
      promptMode: snap.prompt_mode,
      rawPrompt: snap.raw_prompt,
      mossSummary: snap.moss_summary,
      mossItems: snap.moss_items,
      keywords: o.keywords || '',
      keepBboxPlaceholder: o.keepBboxPlaceholder !== false,
      replaceWithCharPrompt: o.replaceWithCharPrompt || '',
      itemActions: o.itemActions || null
    };

    try {
      let res;
      if (o.useAi) {
        if (aiBtn) aiBtn.disabled = true;
        if (localBtn) localBtn.disabled = true;
        const apiCfg = getVisionApiSettings();
        res = await MossInterrogate.stripCharacterWithApi(
          Object.assign({}, params, {
            apiBaseUrl: apiCfg.baseUrl,
            apiKey: apiCfg.apiKey,
            apiModel: apiCfg.model,
            personaConfig: getPersonaConfig()
          }),
          (msg) => {
            if (statusEl) statusEl.textContent = msg;
          }
        );
      } else {
        res = MossInterrogate.stripCharacterLocal(params);
      }

      pushPromptUndo('剔除原角色');
      if (res.mode === 'moss') {
        $('inp-moss-summary').value = res.summary || '';
        state.mossItems = Array.isArray(res.items) && res.items.length
          ? res.items
          : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
        renderMossItems();
      } else {
        $('inp-raw-prompt').value = res.rawPrompt || '';
        updatePromptCount();
      }
      persistWorkbench();
      if ($('modal-strip-char')) $('modal-strip-char').classList.add('hidden');
      showToast(res.note || '已剔除原角色提示词（不满意可点 ↶ 撤销）', 3600);
    } catch (err) {
      const msg = (err && err.message) ? err.message : String(err);
      if (statusEl) statusEl.textContent = '失败：' + msg;
      showToast('剔除失败：' + msg, 3600);
    } finally {
      if (aiBtn) aiBtn.disabled = false;
      if (localBtn) localBtn.disabled = false;
    }
  }

  function updatePromptCount() {
    const el = $('raw-prompt-count');
    const inp = $('inp-raw-prompt');
    if (el && inp) {
      el.textContent = `${inp.value.length} 字符`;
    }
  }

  function updateMossCount() {
    const el = $('moss-item-count');
    if (el) {
      el.textContent = `${state.mossItems.length} 个分框`;
    }
  }

  async function copyTextToClipboard(text, okMsg) {
    const val = String(text || '');
    if (!val.trim()) {
      showToast('内容为空');
      return false;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(val);
      } else {
        const ta = document.createElement('textarea');
        ta.value = val;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(okMsg || '已复制');
      return true;
    } catch (_) {
      showToast('复制失败，请手动长按全选');
      return false;
    }
  }

  // ================= Prompt Undo & Safe Apply =================
  function capturePromptSnapshot() {
    return {
      prompt_mode: state.promptMode,
      raw_prompt: $('inp-raw-prompt').value,
      moss_summary: $('inp-moss-summary').value,
      moss_items: state.mossItems.map(it => ({
        label: it.label || 'character',
        bbox: Array.isArray(it.bbox) ? it.bbox.slice() : [-360, -320, 340, 320],
        caption: it.caption || ''
      })),
      moss_suffix: $('inp-moss-suffix').value,
      negative_prompt: $('inp-negative').value
    };
  }

  function hasSnapshotContent(snap) {
    if (!snap) return false;
    if (String(snap.raw_prompt || '').trim()) return true;
    if (String(snap.moss_summary || '').trim()) return true;
    if (String(snap.moss_suffix || '').trim()) return true;
    return Array.isArray(snap.moss_items) && snap.moss_items.some(it => String(it.caption || '').trim());
  }

  function updateUndoButton() {
    const btn = $('btn-undo-prompt');
    if (!btn) return;
    btn.classList.toggle('hidden', state.promptUndoStack.length === 0);
  }

  function pushPromptUndo(reason) {
    const snap = capturePromptSnapshot();
    if (!hasSnapshotContent(snap)) return;
    const serialized = JSON.stringify(snap);
    const last = state.promptUndoStack[state.promptUndoStack.length - 1];
    if (last && last._hash === serialized) return;
    snap._reason = reason || '';
    snap._hash = serialized;
    state.promptUndoStack.push(snap);
    if (state.promptUndoStack.length > 15) state.promptUndoStack.shift();
    updateUndoButton();
  }

  function undoPromptChange() {
    const snap = state.promptUndoStack.pop();
    updateUndoButton();
    if (!snap) return;
    $('inp-raw-prompt').value = snap.raw_prompt || '';
    $('inp-moss-summary').value = snap.moss_summary || '';
    state.mossItems = Array.isArray(snap.moss_items) && snap.moss_items.length
      ? snap.moss_items
      : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
    $('inp-moss-suffix').value = snap.moss_suffix || '';
    $('inp-negative').value = snap.negative_prompt || '';
    setPromptMode(snap.prompt_mode || 'raw');
    updatePromptCount();
    updateMossCount();
    persistWorkbench();
    showToast('已撤销并恢复上一版提示词');
  }

  function applyPromptToWorkbench(rawText, actionMode, preParsedLayout) {
    const text = String(rawText || '').trim();
    if (!text && !preParsedLayout) {
      showToast('提示词为空');
      return;
    }

    let layout = preParsedLayout || null;
    if (!layout && window.MossInterrogate) {
      const parsed = MossInterrogate.parseMossPrompt(text);
      if (parsed.isMossLayout) layout = parsed.moss_layout;
    }

    if (actionMode === 'replace') {
      pushPromptUndo('覆盖填入');
      if (layout) {
        $('inp-moss-summary').value = layout.summary || '';
        state.mossItems = layout.items && layout.items.length
          ? layout.items.map(it => Object.assign({}, it))
          : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
        $('inp-moss-suffix').value = layout.suffix || '';
        setPromptMode('moss');
      } else {
        $('inp-raw-prompt').value = text;
        setPromptMode('raw');
      }
    } else if (actionMode === 'to_moss') {
      pushPromptUndo('填入 MOSS 分框');
      if (layout) {
        $('inp-moss-summary').value = layout.summary || '';
        state.mossItems = layout.items && layout.items.length
          ? layout.items.map(it => Object.assign({}, it))
          : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
        $('inp-moss-suffix').value = layout.suffix || '';
      } else {
        $('inp-moss-summary').value = text;
        if (!state.mossItems.length) {
          state.mossItems = [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
        }
      }
      setPromptMode('moss');
    } else if (actionMode === 'append') {
      pushPromptUndo('追加提示词');
      if (state.promptMode === 'moss') {
        if (layout) {
          const curSum = $('inp-moss-summary').value.trim();
          if (layout.summary) {
            $('inp-moss-summary').value = curSum ? (curSum + ', ' + layout.summary) : layout.summary;
          }
          const incoming = Array.isArray(layout.items) ? layout.items.filter(it => it && it.caption) : [];
          if (incoming.length) {
            const hasOnlyBlank = state.mossItems.length === 1 && !String(state.mossItems[0].caption || '').trim();
            if (hasOnlyBlank) state.mossItems = [];
            incoming.forEach(it => state.mossItems.push(Object.assign({}, it)));
          }
          if (layout.suffix && !$('inp-moss-suffix').value.trim()) {
            $('inp-moss-suffix').value = layout.suffix;
          }
          renderMossItems();
        } else {
          const curSum = $('inp-moss-summary').value.trim();
          $('inp-moss-summary').value = curSum ? (curSum + ', ' + text) : text;
        }
      } else {
        const curRaw = $('inp-raw-prompt').value.trim();
        const addStr = layout && window.MossInterrogate
          ? MossInterrogate.serializeMossLayout(layout)
          : text;
        $('inp-raw-prompt').value = curRaw ? (curRaw + ', ' + addStr) : addStr;
      }
    }

    updatePromptCount();
    updateMossCount();
    persistWorkbench();
  }

  // ================= Persistent Prompt Vault =================
  function formatTimeShort(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  }

  function formatTypeLabel(fmt) {
    if (fmt === 'moss_layout') return { text: 'MOSS 分框', cls: '' };
    if (fmt === 'tags') return { text: 'WD14 标签', cls: 'muted' };
    return { text: 'MOSS 文本', cls: 'ok' };
  }

  async function reloadPromptVault() {
    try {
      state.savedPrompts = await MossStorage.listSavedPrompts();
    } catch (e) {
      console.warn('listSavedPrompts failed:', e);
      state.savedPrompts = [];
    }
    const badge = $('vault-count-badge');
    if (badge) badge.textContent = String(state.savedPrompts.length);
    const modalCount = $('vault-modal-count');
    if (modalCount) modalCount.textContent = `${state.savedPrompts.length} 条`;
    const modal = $('modal-prompt-vault');
    if (modal && !modal.classList.contains('hidden')) {
      renderVaultList();
    }
  }

  function renderVaultList() {
    const box = $('vault-list');
    if (!box) return;
    const kw = String(state.vaultSearch || '').trim().toLowerCase();
    const items = state.savedPrompts.filter(it => {
      if (state.vaultFilter === 'starred' && !it.starred) return false;
      if (!kw) return true;
      return (
        String(it.title || '').toLowerCase().includes(kw) ||
        String(it.prompt || '').toLowerCase().includes(kw) ||
        String(it.source_label || '').toLowerCase().includes(kw)
      );
    });

    box.innerHTML = '';
    if (!items.length) {
      box.innerHTML = '<div class="sub-hint">暂无保存的提示词。图片反推结果会自动保存在这里，也可以在首页点「★ 存词」手动保存。</div>';
      return;
    }

    items.forEach((it) => {
      const card = document.createElement('div');
      card.className = 'vault-item' + (it.starred ? ' starred' : '');
      const fmtInfo = formatTypeLabel(it.format);
      card.innerHTML = `
        <div class="vault-item-head">
          ${it.thumb ? `<img class="vault-thumb" src="${it.thumb}" alt="thumb" />` : ''}
          <div class="vault-item-main">
            <div class="vault-item-title">${escapeHtml(it.title || '未命名提示词')}</div>
            <div class="vault-item-meta">
              <span class="badge ${fmtInfo.cls}">${escapeHtml(fmtInfo.text)}</span>
              ${it.source_label ? `<span class="badge muted">${escapeHtml(it.source_label)}</span>` : ''}
              <span class="sub-hint">${escapeHtml(formatTimeShort(it.created_at))}</span>
            </div>
          </div>
        </div>
        <div class="vault-rename-row hidden mt-8 row-gap">
          <input type="text" class="vr-input" value="${escapeHtml(it.title || '')}" placeholder="输入新标题..." />
          <button type="button" class="btn-mini vr-save">保存</button>
        </div>
        <div class="vault-item-body">${escapeHtml(it.prompt || '')}</div>
        <div class="vault-item-actions">
          <button type="button" class="btn-mini" data-v-star>${it.starred ? '★ 已收藏' : '☆ 收藏'}</button>
          <button type="button" class="btn-mini" data-v-replace>覆盖填入</button>
          <button type="button" class="btn-mini" data-v-append>追加</button>
          <button type="button" class="btn-mini" data-v-copy>复制</button>
          <button type="button" class="btn-mini" data-v-rename>改名</button>
          <button type="button" class="btn-danger" data-v-del>删除</button>
        </div>
      `;

      const renameRow = card.querySelector('.vault-rename-row');
      const renameInput = card.querySelector('.vr-input');
      card.querySelector('[data-v-rename]').addEventListener('click', () => {
        renameRow.classList.toggle('hidden');
        if (!renameRow.classList.contains('hidden')) renameInput.focus();
      });
      card.querySelector('.vr-save').addEventListener('click', async () => {
        const nextTitle = renameInput.value.trim();
        if (!nextTitle) return;
        await MossStorage.updateSavedPrompt(it.id, { title: nextTitle });
        await reloadPromptVault();
        showToast('已更新标题');
      });

      card.querySelector('[data-v-star]').addEventListener('click', async () => {
        await MossStorage.updateSavedPrompt(it.id, { starred: !it.starred });
        await reloadPromptVault();
      });
      card.querySelector('[data-v-replace]').addEventListener('click', () => {
        applyPromptToWorkbench(it.prompt, 'replace', it.moss_layout);
        $('modal-prompt-vault').classList.add('hidden');
        switchTab('create');
        showToast('已填入首页（误触可点 ↶ 撤销）');
      });
      card.querySelector('[data-v-append]').addEventListener('click', () => {
        applyPromptToWorkbench(it.prompt, 'append', it.moss_layout);
        $('modal-prompt-vault').classList.add('hidden');
        switchTab('create');
        showToast('已追加到首页提示词');
      });
      card.querySelector('[data-v-copy]').addEventListener('click', () => {
        copyTextToClipboard(it.prompt, '已复制提示词');
      });
      card.querySelector('[data-v-del]').addEventListener('click', async () => {
        await MossStorage.deleteSavedPrompt(it.id);
        await reloadPromptVault();
        showToast('已删除');
      });

      box.appendChild(card);
    });
  }

  async function saveCurrentWorkbenchPrompt() {
    if (state.promptMode === 'moss') {
      const snap = capturePromptSnapshot();
      const hasContent = snap.moss_summary.trim() || snap.moss_items.some(it => it.caption.trim());
      if (!hasContent) {
        showToast('当前 MOSS 分框提示词为空');
        return;
      }
      const layout = {
        summary: snap.moss_summary,
        items: snap.moss_items,
        suffix: snap.moss_suffix
      };
      const serialized = window.MossInterrogate
        ? MossInterrogate.serializeMossLayout(layout)
        : JSON.stringify(layout, null, 2);
      const titleSeed = (snap.moss_summary || snap.moss_items[0].caption || 'MOSS 分框').slice(0, 20);
      await MossStorage.addSavedPrompt({
        title: titleSeed,
        prompt: serialized,
        format: 'moss_layout',
        moss_layout: layout,
        source_label: '首页手动保存',
        starred: true
      });
    } else {
      const raw = $('inp-raw-prompt').value.trim();
      if (!raw) {
        showToast('当前提示词为空');
        return;
      }
      const parsed = window.MossInterrogate ? MossInterrogate.parseMossPrompt(raw) : { isMossLayout: false };
      await MossStorage.addSavedPrompt({
        title: raw.slice(0, 22),
        prompt: raw,
        format: parsed.isMossLayout ? 'moss_layout' : 'natural',
        moss_layout: parsed.moss_layout || null,
        source_label: '首页手动保存',
        starred: true
      });
    }
    await reloadPromptVault();
    showToast('已存到提示词库（★ 收藏）');
  }

  // ================= Dual-Engine Image Interrogate =================
  function setInterrogateEngine(engine) {
    state.interrogateEngine = engine === 'api' ? 'api' : '5050';
    $$('#interrogate-engine-seg .seg-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.engine === state.interrogateEngine);
    });
    $('interrogate-5050-panel').classList.toggle('hidden', state.interrogateEngine !== '5050');
    $('interrogate-api-panel').classList.toggle('hidden', state.interrogateEngine !== 'api');
  }

  function sync5050ModelOptionsUI() {
    if (!window.MossInterrogate) return;
    const modelId = $('sel-5050-model').value;
    const isTagger = MossInterrogate.isRemoteTaggerModel(modelId);
    $('field-5050-format').classList.toggle('hidden', isTagger);
    const checkWrap = $('chk-5050-4bit').closest('.check-row-wrap');
    if (checkWrap) checkWrap.classList.toggle('hidden', isTagger);
    $('interrogate-5050-hint').textContent = isTagger
      ? 'WD14 极速标签模型：轻量不挤占 MOSS 显存，几秒出英文逗号分隔标签。'
      : 'VLM 自然语言模型：支持 MOSS 官方风格与分框 JSON；用完自动释放显存。';
  }

  const API_MODELS_CACHE_KEY = 'moss_mobile_api_models_v1';

  function loadCachedApiModels(baseUrl) {
    const key = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!key) return [];
    try {
      const map = JSON.parse(localStorage.getItem(API_MODELS_CACHE_KEY) || '{}');
      return Array.isArray(map[key]) ? map[key] : [];
    } catch (_) {
      return [];
    }
  }

  function saveCachedApiModels(baseUrl, models) {
    const key = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (!key || !Array.isArray(models)) return;
    try {
      const map = JSON.parse(localStorage.getItem(API_MODELS_CACHE_KEY) || '{}');
      map[key] = models.slice(0, 400);
      localStorage.setItem(API_MODELS_CACHE_KEY, JSON.stringify(map));
    } catch (_) {
      // ignore storage quota errors
    }
  }

  function renderApiModelPicker(models, filterText, hintText) {
    const list = Array.isArray(models) ? models.filter(Boolean) : [];
    state.apiModelsList = list;
    const wrap = $('api-model-picker-wrap');
    const sel = $('sel-api-model');
    const searchInp = $('inp-api-model-search');
    const modelInp = $('inp-api-model');
    const hintEl = $('api-model-fetch-hint');
    if (!wrap || !sel) return;

    if (!list.length) {
      wrap.classList.add('hidden');
      if (hintEl && hintText !== undefined) hintEl.textContent = hintText;
      return;
    }

    wrap.classList.remove('hidden');
    if (searchInp) {
      searchInp.classList.toggle('hidden', list.length <= 8);
    }

    const q = String(filterText || (searchInp ? searchInp.value : '') || '').trim().toLowerCase();
    const filtered = q ? list.filter(id => id.toLowerCase().includes(q)) : list;
    const curVal = modelInp ? modelInp.value.trim() : '';

    sel.innerHTML = '';
    if (curVal && !filtered.includes(curVal)) {
      const curOpt = document.createElement('option');
      curOpt.value = curVal;
      curOpt.textContent = `当前手填：${curVal}`;
      sel.appendChild(curOpt);
    }
    if (!filtered.length) {
      const emptyOpt = document.createElement('option');
      emptyOpt.value = curVal;
      emptyOpt.textContent = '（无匹配模型，可清空搜索或直接下方手填）';
      sel.appendChild(emptyOpt);
    } else {
      filtered.forEach(id => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = id;
        sel.appendChild(opt);
      });
    }
    if (curVal && Array.from(sel.options).some(o => o.value === curVal)) {
      sel.value = curVal;
    } else if (filtered.length && !curVal && modelInp) {
      sel.value = filtered[0];
      modelInp.value = filtered[0];
    }

    if (hintEl && hintText !== undefined) {
      hintEl.textContent = hintText;
    }
  }

  function syncApiModelPickerForCurrentUrl() {
    if (!window.MossInterrogate) return;
    const url = ($('inp-api-url') && $('inp-api-url').value || '').trim();
    const cached = loadCachedApiModels(url);
    if (cached.length) {
      renderApiModelPicker(cached, '', `已加载本地缓存的 ${cached.length} 个模型（点右上角可刷新）`);
      return;
    }
    const preset = MossInterrogate.getApiPreset($('sel-api-preset') ? $('sel-api-preset').value : 'custom');
    if (preset && Array.isArray(preset.models) && preset.models.length && (!url || url.replace(/\/+$/, '') === preset.baseUrl)) {
      renderApiModelPicker(preset.models, '', `已显示预设推荐模型（共 ${preset.models.length} 个，点右上角可实时拉取）`);
      return;
    }
    renderApiModelPicker([], '', '点右上角「↻ 拉取模型列表」自动读取中转站可用模型，或直接手填模型名。');
  }

  async function fetchExternalApiModels() {
    if (!window.MossInterrogate || typeof MossInterrogate.fetchApiModels !== 'function') return;
    const btn = $('btn-fetch-api-models');
    const hintEl = $('api-model-fetch-hint');
    const baseUrl = ($('inp-api-url') && $('inp-api-url').value || '').trim();
    const apiKey = ($('inp-api-key') && $('inp-api-key').value || '').trim();
    if (!baseUrl) {
      showToast('请先填写 API Base URL');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '拉取中...';
    }
    if (hintEl) hintEl.textContent = '正在请求 /models 获取可用模型列表...';
    try {
      const models = await MossInterrogate.fetchApiModels({ baseUrl, apiKey });
      if (!models.length) {
        if (hintEl) hintEl.textContent = '接口返回成功但模型列表为空，请直接下方手填模型名。';
        showToast('模型列表为空');
        return;
      }
      saveCachedApiModels(baseUrl, models);
      if ($('inp-api-model-search')) $('inp-api-model-search').value = '';
      const curModel = ($('inp-api-model') && $('inp-api-model').value || '').trim();
      if (!curModel && $('inp-api-model')) {
        $('inp-api-model').value = models[0];
      }
      renderApiModelPicker(models, '', `✓ 已拉取 ${models.length} 个可用模型（视觉/多模态优先排前）`);
      persistInterrogateConfig();
      syncAiEditHeader();
      showToast(`已拉取 ${models.length} 个模型`);
    } catch (err) {
      const msg = (err && err.message) ? err.message : String(err);
      if (hintEl) hintEl.textContent = `拉取失败：${msg}（仍可直接下方手填模型名）`;
      showToast('拉取模型失败：' + msg, 3200);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '↻ 拉取模型列表';
      }
    }
  }

  function applyApiPresetToInputs(presetId, overwriteFields) {
    if (!window.MossInterrogate) return;
    const preset = MossInterrogate.getApiPreset(presetId);
    $('api-preset-hint').textContent = preset.hint || '';
    if (overwriteFields && preset.id !== 'custom') {
      $('inp-api-url').value = preset.baseUrl;
      $('inp-api-model').value = preset.model;
    }
    syncApiModelPickerForCurrentUrl();
  }

  function persistInterrogateConfig() {
    const cfg = {
      engine: state.interrogateEngine,
      model5050: $('sel-5050-model').value,
      format5050: $('sel-5050-format').value,
      lowVram5050: $('chk-5050-4bit').checked,
      noStyle5050: $('chk-5050-nostyle').checked,
      apiPreset: $('sel-api-preset').value,
      apiBaseUrl: $('inp-api-url').value.trim(),
      apiModel: $('inp-api-model').value.trim(),
      apiKey: $('inp-api-key').value.trim(),
      apiFormat: $('sel-api-format').value
    };
    MossStorage.saveVisionApiConfig(cfg);
    syncAiEditHeader();
  }

  function initInterrogateUI() {
    if (!window.MossInterrogate) return;
    const sel5050 = $('sel-5050-model');
    sel5050.innerHTML = '';
    const gVlm = document.createElement('optgroup');
    gVlm.label = '自然语言 VLM（MOSS 推荐）';
    MossInterrogate.REMOTE_VLM_MODELS.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      gVlm.appendChild(opt);
    });
    const gTag = document.createElement('optgroup');
    gTag.label = 'WD14 极速标签（超轻显存）';
    MossInterrogate.REMOTE_TAGGER_MODELS.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.label;
      gTag.appendChild(opt);
    });
    sel5050.appendChild(gVlm);
    sel5050.appendChild(gTag);

    const selPreset = $('sel-api-preset');
    selPreset.innerHTML = '';
    MossInterrogate.API_PRESETS.forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      selPreset.appendChild(opt);
    });

    const saved = MossStorage.loadVisionApiConfig();
    if (saved) {
      setInterrogateEngine(saved.engine || '5050');
      if (saved.model5050) sel5050.value = saved.model5050;
      if (saved.format5050) $('sel-5050-format').value = saved.format5050;
      // 旧版本默认是 natural（一段自然语言）。用户没主动选过的旧配置升级到 MOSS 分框 JSON。
      if ($('sel-5050-format').value && $('sel-5050-format').value !== 'moss_layout'
          && !saved.apiFormatExplicit) {
        const opt = Array.from($('sel-5050-format').options).find(o => o.value === $('sel-5050-format').value);
        if (!opt) $('sel-5050-format').value = 'moss_layout';
      }
      $('chk-5050-4bit').checked = saved.lowVram5050 !== false;
      $('chk-5050-nostyle').checked = Boolean(saved.noStyle5050);
      if (saved.apiPreset) selPreset.value = saved.apiPreset;
      applyApiPresetToInputs(selPreset.value, false);
      $('inp-api-url').value = saved.apiBaseUrl || MossInterrogate.getApiPreset(selPreset.value).baseUrl || '';
      $('inp-api-model').value = saved.apiModel || MossInterrogate.getApiPreset(selPreset.value).model || '';
      $('inp-api-key').value = saved.apiKey || '';
      if (saved.apiFormat) $('sel-api-format').value = saved.apiFormat;
    } else {
      setInterrogateEngine('5050');
      sel5050.value = MossInterrogate.REMOTE_VLM_MODELS[0].id;
      selPreset.value = 'zhipu';
      applyApiPresetToInputs('zhipu', true);
    }
    syncApiModelPickerForCurrentUrl();
    sync5050ModelOptionsUI();
  }

  // ================= Persona & Skills (注入 AI 对话改词 / AI 洗稿) =================
  function getPersonaConfig() {
    if (!window.MossPersona) return null;
    const enabledEl = $('chk-persona-enabled');
    // 界面上还没渲染时直接读存储，避免首帧丢失
    if (!enabledEl) return MossPersona.loadPersona();
    const stored = MossPersona.loadPersona();
    return {
      enabled: Boolean(enabledEl.checked),
      name: stored.name,
      systemPrompt: String(($('inp-persona-prompt') || {}).value || stored.systemPrompt || ''),
      skills: stored.skills
    };
  }

  function updatePersonaMeta() {
    if (!window.MossPersona) return;
    const p = getPersonaConfig() || { enabled: false, systemPrompt: '', skills: [] };
    const badge = $('persona-status-badge');
    if (badge) {
      const activeCount = (p.skills || []).filter(s => s.enabled && String(s.content || '').trim()).length;
      if (!p.enabled) {
        badge.className = 'badge muted';
        badge.textContent = '已停用';
      } else {
        badge.className = 'badge ok';
        badge.textContent = '已启用 · ' + activeCount + ' 个技能';
      }
    }
    const cc = $('persona-char-count');
    if (cc) {
      cc.textContent = String(p.systemPrompt || '').length + ' / ' + MossPersona.LIMITS.maxPersonaChars;
    }
    const budget = $('persona-skill-budget');
    if (budget) {
      const used = MossPersona.totalSkillChars(p.skills || []);
      const cap = MossPersona.LIMITS.maxBundleChars;
      budget.textContent = used + ' / ' + cap + ' 字符' + (used > cap ? '（超出，末尾技能不会被注入）' : '');
      budget.style.color = used > cap ? 'var(--warn, #d9534f)' : '';
    }
  }

  function renderPersonaSkills() {
    const wrap = $('persona-skill-list');
    if (!wrap || !window.MossPersona) return;
    const p = MossPersona.loadPersona();
    wrap.innerHTML = '';
    if (!p.skills.length) {
      const hint = document.createElement('div');
      hint.className = 'sub-hint';
      hint.textContent = '暂无技能。点「+ 新建」写一条，或用「导入文件」载入 .md / .txt。';
      wrap.appendChild(hint);
      updatePersonaMeta();
      return;
    }
    p.skills.forEach((s) => {
      const row = document.createElement('div');
      row.className = 'stack-row persona-skill-row';
      row.style.cssText = 'display:flex;align-items:flex-start;gap:8px;padding:8px 0;border-bottom:1px solid rgba(128,128,128,.18)';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = s.enabled !== false;
      chk.style.marginTop = '3px';
      chk.title = '启用/停用';

      const body = document.createElement('div');
      body.style.cssText = 'flex:1;min-width:0';

      const title = document.createElement('div');
      title.className = 'combo-title';
      title.style.cssText = 'font-size:13px;display:flex;gap:6px;align-items:center;flex-wrap:wrap';
      title.textContent = s.name;
      if (s.builtin) {
        const b = document.createElement('span');
        b.className = 'badge muted';
        b.style.fontSize = '10px';
        b.textContent = '内置';
        title.appendChild(b);
      }
      const size = document.createElement('span');
      size.className = 'sub-hint';
      size.style.fontSize = '11px';
      size.textContent = String(s.content || '').length + ' 字符';
      title.appendChild(size);

      const desc = document.createElement('div');
      desc.className = 'sub-hint';
      desc.style.cssText = 'font-size:11px;margin-top:2px';
      desc.textContent = s.desc || (String(s.content || '').slice(0, 60) + '…');

      body.appendChild(title);
      body.appendChild(desc);

      const btnWrap = document.createElement('div');
      btnWrap.style.cssText = 'display:flex;gap:4px;flex-shrink:0';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-mini';
      editBtn.textContent = '改';
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-mini';
      delBtn.textContent = '删';

      chk.addEventListener('change', () => {
        const cur = MossPersona.loadPersona();
        const next = (cur.skills || []).map(x => x.id === s.id ? Object.assign({}, x, { enabled: chk.checked }) : x);
        MossPersona.savePersona(Object.assign({}, cur, { skills: next }));
        renderPersonaSkills();
      });

      editBtn.addEventListener('click', () => openPersonaSkillEditor(s));
      delBtn.addEventListener('click', () => {
        const cur = MossPersona.loadPersona();
        MossPersona.savePersona(Object.assign({}, cur, { skills: MossPersona.removeSkill(cur.skills, s.id) }));
        renderPersonaSkills();
        showToast('已删除技能「' + s.name + '」');
      });

      btnWrap.appendChild(editBtn);
      btnWrap.appendChild(delBtn);
      row.appendChild(chk);
      row.appendChild(body);
      row.appendChild(btnWrap);
      wrap.appendChild(row);
    });
    updatePersonaMeta();
  }

  function openPersonaSkillEditor(skill) {
    const isNew = !skill;
    const name = prompt('技能名称（简短，会显示在列表里）', isNew ? '' : skill.name);
    if (name === null) return;
    const trimmed = String(name).trim();
    if (!trimmed) { showToast('名称不能为空'); return; }
    const desc = prompt('一句话说明（写清「什么时候该用它」，可留空）', isNew ? '' : (skill.desc || ''));
    if (desc === null) return;
    const content = prompt(
      '技能正文（可以是多行 md；这里是一行输入，长内容建议用「导入文件」）',
      isNew ? '' : String(skill.content || '')
    );
    if (content === null) return;
    const cur = MossPersona.loadPersona();
    const payload = {
      id: isNew ? ('skill_' + Date.now()) : skill.id,
      name: trimmed.slice(0, 80),
      desc: String(desc || '').slice(0, 200),
      content: String(content || ''),
      enabled: true,
      builtin: isNew ? false : Boolean(skill.builtin)
    };
    MossPersona.savePersona(Object.assign({}, cur, {
      skills: MossPersona.upsertSkill(cur.skills, payload)
    }));
    renderPersonaSkills();
    showToast(isNew ? '已新增技能' : '已更新技能');
  }

  function renderPersonaUI() {
    if (!window.MossPersona) return;
    const p = MossPersona.loadPersona();
    const chk = $('chk-persona-enabled');
    if (chk) chk.checked = p.enabled !== false;
    const ta = $('inp-persona-prompt');
    if (ta) ta.value = p.systemPrompt || '';
    renderPersonaSkills();
  }

  function savePersonaFromUI() {
    if (!window.MossPersona) return;
    const cur = MossPersona.loadPersona();
    const next = MossPersona.savePersona({
      enabled: $('chk-persona-enabled') ? $('chk-persona-enabled').checked : true,
      name: cur.name,
      systemPrompt: $('inp-persona-prompt') ? $('inp-persona-prompt').value : cur.systemPrompt,
      skills: cur.skills
    });
    updatePersonaMeta();
    showToast('人设已保存（已启用 ' + (next.skills || []).filter(s => s.enabled).length + ' 个技能）');
  }

  function bindPersonaEvents() {
    if (!window.MossPersona) return;
    if ($('btn-persona-save')) $('btn-persona-save').addEventListener('click', savePersonaFromUI);
    if ($('btn-persona-reset')) {
      $('btn-persona-reset').addEventListener('click', () => {
        if (!confirm('恢复默认人设？自定义的技能会全部清掉。')) return;
        MossPersona.resetPersona();
        renderPersonaUI();
        showToast('已恢复默认人设');
      });
    }
    if ($('chk-persona-enabled')) {
      $('chk-persona-enabled').addEventListener('change', () => { savePersonaFromUI(); updatePersonaMeta(); });
    }
    if ($('inp-persona-prompt')) {
      $('inp-persona-prompt').addEventListener('input', updatePersonaMeta);
    }
    if ($('btn-persona-add-skill')) {
      $('btn-persona-add-skill').addEventListener('click', () => openPersonaSkillEditor(null));
    }
    if ($('btn-persona-import-skill')) {
      $('btn-persona-import-skill').addEventListener('click', () => {
        const inp = $('inp-persona-skill-file');
        if (inp) inp.click();
      });
    }
    if ($('inp-persona-skill-file')) {
      $('inp-persona-skill-file').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          if (!text.trim()) { showToast('文件是空的'); return; }
          const cur = MossPersona.loadPersona();
          const baseName = file.name.replace(/\.[^.]+$/, '');
          const skill = {
            id: 'skill_' + Date.now(),
            name: baseName.slice(0, 80),
            desc: '导入自 ' + file.name,
            content: text,
            enabled: true,
            builtin: false
          };
          if (String(text).length > MossPersona.LIMITS.maxSkillChars) {
            showToast('文件超过单技能上限，已截断到 ' + MossPersona.LIMITS.maxSkillChars + ' 字符', 3600);
          }
          MossPersona.savePersona(Object.assign({}, cur, {
            skills: MossPersona.upsertSkill(cur.skills, skill)
          }));
          renderPersonaSkills();
          showToast('已导入技能「' + skill.name + '」');
        } catch (err) {
          showToast('导入失败：' + ((err && err.message) || err));
        } finally {
          e.target.value = '';
        }
      });
    }
  }

  // ================= AI Conversational Prompt Editor =================
  function syncAiEditHeader() {
    const badge = $('btn-ai-edit-model-badge');
    const ctxBar = $('ai-edit-context-bar');
    const chipsWrap = $('ai-edit-quick-chips');
    if (badge) {
      const apiCfg = getVisionApiSettings();
      if (apiCfg.baseUrl && apiCfg.apiKey && apiCfg.model) {
        badge.className = 'badge ok ai-model-badge-btn';
        badge.textContent = '复用: ' + apiCfg.model.split('/').pop();
      } else {
        badge.className = 'badge warn ai-model-badge-btn';
        badge.textContent = '未配置外部 API · 点此设置';
      }
    }
    const snap = capturePromptSnapshot();
    const isMoss = snap.prompt_mode === 'moss';
    const charBoxes = isMoss
      ? snap.moss_items.filter(it => it && isCharLabelStr(it.label))
      : [];
    const activeChar = getActiveCharacter();
    if (ctxBar) {
      const modeDesc = isMoss
        ? `当前：MOSS 分框 · 共 ${snap.moss_items.length} 个框（含 ${charBoxes.length} 个人物框）`
        : `当前：普通文本 · ${(snap.raw_prompt || '').length} 字符`;
      const charDesc = state.characters.length
        ? ` · 已加载 ${state.characters.length} 张角色卡${activeChar ? `（当前：${activeChar.name}）` : ''}`
        : '';
      ctxBar.textContent = modeDesc + charDesc;
    }
    if (chipsWrap) {
      const chips = [];
      if (isMoss && charBoxes.length >= 2) {
        if (activeChar) {
          chips.push(`把第1个人物换成「${activeChar.name}」，其他人物和构图保留`);
        } else {
          chips.push('只剔除第1个人物的外貌，保留其他人物和整体构图');
        }
        chips.push('删掉多余人物，改成单人居中构图并保留画风和场景');
        chips.push('分别告诉我当前提示词里有哪几个人、都在什么位置');
        chips.push('剔除全部原角色，保留场景光线与人物站位框');
      } else {
        chips.push('剔除原角色外貌与名字，保留画风、构图与光影');
        if (activeChar) {
          chips.push(`把画面主角换成角色卡「${activeChar.name}」，保留构图和服装氛围`);
        }
        chips.push('保留人物和构图，把场景改成雨夜霓虹街道');
        chips.push('帮我解释当前提示词各部分控制什么');
      }
      chipsWrap.innerHTML = '';
      chips.forEach((text) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chip';
        btn.textContent = text.length > 18 ? (text.slice(0, 17) + '…') : text;
        btn.title = text;
        btn.addEventListener('click', () => {
          const inp = $('inp-ai-edit-msg');
          if (inp) {
            inp.value = text;
            inp.focus();
          }
        });
        chipsWrap.appendChild(btn);
      });
    }
  }

  function formatProposalPreview(proposal) {
    if (!proposal) return '';
    if (proposal.mode === 'moss') {
      const lines = [];
      if (proposal.summary) lines.push(`[summary] ${proposal.summary}`);
      (proposal.items || []).forEach((it, idx) => {
        const pos = window.MossInterrogate ? MossInterrogate.describeBboxPosition(it.bbox) : '';
        lines.push(`[#${idx + 1} ${pos} · ${it.label}] ${it.caption || '（空占位框）'}`);
      });
      if (proposal.suffix) lines.push(`[suffix] ${proposal.suffix}`);
      return lines.join('\n');
    }
    return String(proposal.rawPrompt || '');
  }

  function applyAiEditProposal(proposal, shouldClose) {
    if (!proposal) return;
    pushPromptUndo('AI 对话改词');
    if (proposal.mode === 'moss') {
      $('inp-moss-summary').value = proposal.summary || '';
      state.mossItems = Array.isArray(proposal.items) && proposal.items.length
        ? proposal.items.map(it => ({
            label: String(it.label || 'character'),
            bbox: Array.isArray(it.bbox) && it.bbox.length === 4 ? it.bbox.slice() : [-360, -320, 340, 320],
            caption: String(it.caption || '')
          }))
        : [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
      if (proposal.suffix !== undefined) $('inp-moss-suffix').value = proposal.suffix || '';
      setPromptMode('moss');
      renderMossItems();
    } else {
      $('inp-raw-prompt').value = proposal.rawPrompt || '';
      setPromptMode('raw');
      updatePromptCount();
    }
    persistWorkbench();
    syncAiEditHeader();
    if (shouldClose && $('modal-ai-edit')) {
      $('modal-ai-edit').classList.add('hidden');
    }
    showToast('已应用 AI 改词（不满意可点 ↶ 撤销）', 2800);
  }

  function renderAiChatMessages() {
    const box = $('ai-edit-messages');
    if (!box) return;
    box.innerHTML = '';
    if (!state.aiChatHistory.length) {
      const welcome = document.createElement('div');
      welcome.className = 'ai-msg system';
      welcome.textContent = '已自动读取当前首页提示词与你保存的角色卡。\n你可以直接提问（如「图里有哪几个人」），或直接指令修改（如「把左边女生换成莓莓，右边大叔留着，衣服改jk」），改完确认后再一键应用到首页。';
      box.appendChild(welcome);
      return;
    }
    state.aiChatHistory.forEach((msg) => {
      const el = document.createElement('div');
      el.className = 'ai-msg ' + (msg.role === 'user' ? 'user' : 'assistant');
      const body = document.createElement('div');
      body.className = 'ai-msg-body';
      body.textContent = msg.text || '';
      el.appendChild(body);
      if (msg.proposal) {
        const previewText = formatProposalPreview(msg.proposal);
        const needToggle = previewText.length > 260 || previewText.split('\n').length > 6;

        // 按钮放预览上方：内容再长也不会把按钮顶出屏幕
        const acts = document.createElement('div');
        acts.className = 'ai-msg-actions';

        const btnApply = document.createElement('button');
        btnApply.type = 'button';
        btnApply.className = 'btn-mini';
        btnApply.textContent = '✓ 应用到首页';
        btnApply.addEventListener('click', () => applyAiEditProposal(msg.proposal, false));

        const btnApplyClose = document.createElement('button');
        btnApplyClose.type = 'button';
        btnApplyClose.className = 'btn-mini';
        btnApplyClose.textContent = '应用并返回生图';
        btnApplyClose.addEventListener('click', () => applyAiEditProposal(msg.proposal, true));

        acts.appendChild(btnApply);
        acts.appendChild(btnApplyClose);

        // 复制原文（用于手动粘贴、二次编辑）
        const btnCopy = document.createElement('button');
        btnCopy.type = 'button';
        btnCopy.className = 'btn-mini';
        btnCopy.textContent = '⧉ 复制原文';
        btnCopy.addEventListener('click', async () => {
          const ok = await copyTextToClipboard(buildProposalCopyText(msg.proposal), '已复制提示词原文');
          if (ok) {
            btnCopy.textContent = '✓ 已复制';
            setTimeout(() => { btnCopy.textContent = '⧉ 复制原文'; }, 1400);
          }
        });
        acts.appendChild(btnCopy);

        el.appendChild(acts);

        const pre = document.createElement('div');
        pre.className = 'ai-msg-preview' + (needToggle ? '' : ' expanded');
        pre.textContent = previewText;
        el.appendChild(pre);

        if (needToggle) {
          const toggle = document.createElement('button');
          toggle.type = 'button';
          toggle.className = 'btn-mini';
          toggle.style.cssText = 'margin-top:6px;align-self:flex-start';
          toggle.textContent = '⌄ 展开全文';
          toggle.addEventListener('click', () => {
            const expanded = pre.classList.toggle('expanded');
            toggle.textContent = expanded ? '⌃ 收起' : '⌄ 展开全文';
          });
          el.appendChild(toggle);
        }
      }
      box.appendChild(el);
    });
    box.scrollTop = box.scrollHeight;
  }

  function buildProposalCopyText(proposal) {
    if (!proposal) return '';
    if (proposal.mode === 'moss') {
      const parts = [];
      if (proposal.summary) parts.push(proposal.summary);
      (proposal.items || []).forEach((it) => {
        if (String(it.caption || '').trim()) parts.push(String(it.caption).trim());
      });
      if (proposal.suffix) parts.push(proposal.suffix);
      return parts.join('\n\n');
    }
    return String(proposal.rawPrompt || '');
  }

  function openAiEditModal() {
    syncAiEditHeader();
    renderAiChatMessages();
    if ($('modal-ai-edit')) $('modal-ai-edit').classList.remove('hidden');
  }

  async function sendAiEditMessage() {
    if (state.aiChatSending) return;
    const inp = $('inp-ai-edit-msg');
    const sendBtn = $('btn-ai-edit-send');
    const text = String((inp && inp.value) || '').trim();
    if (!text) {
      showToast('请先输入想提问或修改的内容');
      return;
    }
    const apiCfg = getVisionApiSettings();
    if (!apiCfg.baseUrl || !apiCfg.apiKey || !apiCfg.model) {
      showToast('请先在「工具 → 外部 API」填好地址、Key 和模型', 3200);
      return;
    }

    const priorHistory = state.aiChatHistory.map((m) => ({
      role: m.role,
      content: m.role === 'assistant' ? (m.rawAssistantText || m.text) : m.text
    }));

    state.aiChatHistory.push({ role: 'user', text });
    if (inp) inp.value = '';
    const pendingMsg = { role: 'assistant', text: `正在调用 ${apiCfg.model} 思考中...` };
    state.aiChatHistory.push(pendingMsg);
    renderAiChatMessages();

    state.aiChatSending = true;
    if (sendBtn) sendBtn.disabled = true;
    try {
      const snap = capturePromptSnapshot();
      const res = await MossInterrogate.chatEditPrompt(
        {
          apiBaseUrl: apiCfg.baseUrl,
          apiKey: apiCfg.apiKey,
          apiModel: apiCfg.model,
          promptMode: snap.prompt_mode,
          rawPrompt: snap.raw_prompt,
          mossSummary: snap.moss_summary,
          mossItems: snap.moss_items,
          mossSuffix: snap.moss_suffix,
          characters: state.characters,
          activeCharId: state.activeCharId,
          history: priorHistory,
          personaConfig: getPersonaConfig(),
          protectedTokens: (() => {
            // 只传真正配置的 LoRA 触发词，绝不传 .safetensors 文件名（文件名从不出现在提示词里，传进去会导致保护逻辑误判整段丢失）
            const toks = [];
            state.loras.forEach((l) => {
              if (!l || l.enabled === false || !l.trigger) return;
              toks.push(String(l.trigger));
            });
            return toks;
          })(),
          userMessage: text
        },
        (statusText) => {
          pendingMsg.text = statusText;
          renderAiChatMessages();
        }
      );
      pendingMsg.text = res.reply || '已完成处理。';
      pendingMsg.rawAssistantText = res.rawAssistantText || res.reply || '';
      if (res.applied) {
        pendingMsg.proposal = res.mode === 'moss'
          ? { mode: 'moss', summary: res.summary, items: res.items, suffix: res.suffix }
          : { mode: 'raw', rawPrompt: res.rawPrompt };
      }
      renderAiChatMessages();
    } catch (err) {
      const msg = (err && err.message) ? err.message : String(err);
      pendingMsg.text = '调用失败：' + msg;
      renderAiChatMessages();
      showToast('AI 改词失败：' + msg, 3200);
    } finally {
      state.aiChatSending = false;
      if (sendBtn) sendBtn.disabled = false;
    }
  }

  async function runInterrogateTask() {
    if (state.interrogateRunning) return;
    if (!state.interrogateFile) {
      showToast('请先选择一张图片');
      return;
    }
    persistInterrogateConfig();

    const btn = $('btn-run-interrogate');
    state.interrogateRunning = true;
    btn.disabled = true;
    btn.textContent = '准备反推中...';

    try {
      let res;
      if (state.interrogateEngine === '5050') {
        res = await MossInterrogate.runRemote5050(
          currentComfyUrl(),
          state.interrogateFile,
          {
            model: $('sel-5050-model').value,
            format: $('sel-5050-format').value,
            lowVram: $('chk-5050-4bit').checked,
            noStyle: $('chk-5050-nostyle').checked
          },
          (msg) => { btn.textContent = msg; }
        );
      } else {
        res = await MossInterrogate.runVisionApi(
          {
            baseUrl: $('inp-api-url').value,
            apiKey: $('inp-api-key').value,
            model: $('inp-api-model').value
          },
          state.interrogateFile,
          { format: $('sel-api-format').value, personaConfig: getPersonaConfig() },
          (msg) => { btn.textContent = msg; }
        );
      }

      $('interrogate-result-box').classList.remove('hidden');
      $('inp-interrogate-output').value = res.text || '';

      const fmtInfo = formatTypeLabel(res.format);
      const badge = $('interrogate-format-badge');
      badge.className = 'badge ' + fmtInfo.cls;
      badge.textContent = fmtInfo.text;

      const noteEl = $('interrogate-note');
      if (res.note) {
        noteEl.textContent = res.note;
        noteEl.classList.remove('hidden');
      } else {
        noteEl.classList.add('hidden');
      }

      const fileTitle = state.interrogateFile.name
        ? state.interrogateFile.name.replace(/\.[^.]+$/, '')
        : '图片反推';
      const savedRecord = await MossStorage.addSavedPrompt({
        title: fileTitle,
        prompt: res.text,
        format: res.format,
        moss_layout: res.moss_layout,
        source_label: res.sourceLabel,
        thumb: res.thumbUrl,
        starred: false
      });
      state.lastInterrogateRecordId = savedRecord.id;
      $('btn-ir-star').textContent = '☆ 收藏';
      await reloadPromptVault();
      showToast(`反推完成（${res.elapsedSec}s），已自动存入提示词库`, 3000);
    } catch (err) {
      showToast('反推失败：' + ((err && err.message) || err), 3600);
    } finally {
      state.interrogateRunning = false;
      btn.disabled = false;
      btn.textContent = '开始反推提示词';
    }
  }

  function enableHorizontalDrag(el) {
    if (!el) return;
    let isDown = false;
    let startX = 0;
    let scrollLeft = 0;
    let dragged = false;

    el.addEventListener('wheel', (e) => {
      if (el.scrollWidth > el.clientWidth + 2 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    }, { passive: false });

    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      isDown = true;
      dragged = false;
      startX = e.pageX - el.offsetLeft;
      scrollLeft = el.scrollLeft;
      el.classList.add('dragging');
    });

    const stopDrag = () => {
      if (!isDown) return;
      isDown = false;
      el.classList.remove('dragging');
      setTimeout(() => { dragged = false; }, 0);
    };

    window.addEventListener('mouseup', stopDrag);
    el.addEventListener('mouseleave', stopDrag);

    el.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      const x = e.pageX - el.offsetLeft;
      const walk = x - startX;
      if (Math.abs(walk) > 6) {
        dragged = true;
        e.preventDefault();
        el.scrollLeft = scrollLeft - walk;
      }
    });

    el.addEventListener('click', (e) => {
      if (dragged) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, { capture: true });
  }

  // ================= Theme Switcher =================
  function syncThemeModalUI() {
    if (!window.MossThemes) return;
    const id = state.themeId || 'endfield';
    const mode = state.themeMode || 'dark';
    const preset = MossThemes.getPreset(id);

    const modeLabel = mode === 'light' ? '浅色' : '深色';
    const toolsLbl = $('tools-theme-label');
    if (toolsLbl) toolsLbl.textContent = `${preset.name} · ${modeLabel}`;

    const centerName = $('wheel-center-name');
    if (centerName) centerName.textContent = preset.short;

    const titleEl = $('theme-title');
    if (titleEl) titleEl.textContent = preset.name;
    const descEl = $('theme-desc');
    if (descEl) descEl.textContent = preset.desc;

    $$('#theme-mode-seg .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeMode === mode);
    });

    const swWrap = $('theme-swatches');
    if (swWrap) {
      swWrap.innerHTML = '';
      MossThemes.PRESETS.forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'theme-swatch-btn' + (p.id === id ? ' active' : '');
        b.title = p.name;
        b.style.background = p.swatch;
        b.addEventListener('click', () => selectThemePreset(p));
        swWrap.appendChild(b);
      });
    }

    const mount = $('theme-wheel-mount');
    if (mount) {
      MossThemes.renderThemeWheel(mount, id, (p) => selectThemePreset(p));
    }
  }

  function applyAndSyncTheme(id, mode, persist) {
    if (!window.MossThemes) return;
    const applied = MossThemes.applyTheme(id, mode, persist);
    state.themeId = applied.id;
    state.themeMode = applied.mode;
    syncThemeModalUI();
  }

  function selectThemePreset(preset) {
    if (!preset) return;
    applyAndSyncTheme(preset.id, preset.defaultMode, true);
  }

  function initTheme() {
    if (!window.MossThemes) return;
    const saved = MossThemes.loadTheme();
    applyAndSyncTheme(saved.id, saved.mode, false);
  }

  // ================= Event Bindings =================
  function bindEvents() {
    enableHorizontalDrag($('char-strip'));
    enableHorizontalDrag($('ratio-strip'));

    $$('.tab-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const openThemeModal = () => {
      syncThemeModalUI();
      $('modal-theme').classList.remove('hidden');
    };
    $('btn-open-theme').addEventListener('click', openThemeModal);
    $('btn-tools-open-theme').addEventListener('click', openThemeModal);
    $('btn-close-theme').addEventListener('click', () => $('modal-theme').classList.add('hidden'));
    $('modal-theme').addEventListener('click', (e) => {
      if (e.target === $('modal-theme')) $('modal-theme').classList.add('hidden');
    });
    $('btn-wheel-next').addEventListener('click', () => {
      if (!window.MossThemes) return;
      selectThemePreset(MossThemes.nextPreset(state.themeId));
    });
    $$('#theme-mode-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyAndSyncTheme(state.themeId || 'endfield', btn.dataset.themeMode, true);
      });
    });
    $('btn-theme-reset').addEventListener('click', () => {
      applyAndSyncTheme('endfield', 'dark', true);
      showToast('已恢复默认终末黑黄主题');
    });

    $('btn-node-pill').addEventListener('click', () => {
      refreshNodeStatus(false);
    });

    $('btn-current-combo').addEventListener('click', () => {
      renderComboPickerList();
      $('modal-combo-picker').classList.remove('hidden');
      const activeEl = $('combo-picker-list').querySelector('.combo-option.active');
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    });

    $('btn-close-combo-picker').addEventListener('click', closeComboPicker);
    $('modal-combo-picker').addEventListener('click', (e) => {
      if (e.target === $('modal-combo-picker')) closeComboPicker();
    });

    $('btn-manage-combos').addEventListener('click', () => {
      state.manageCombosMode = !state.manageCombosMode;
      $('btn-manage-combos').textContent = state.manageCombosMode ? '完成' : '管理';
      renderComboPickerList();
    });

    $$('#combo-family-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.comboFamilyFilter = btn.dataset.family || 'all';
        $$('#combo-family-seg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderComboPickerList();
      });
    });

    if ($('btn-import-recipe')) {
      $('btn-import-recipe').addEventListener('click', () => {
        const box = $('recipe-import-box');
        if (box) box.classList.toggle('hidden');
      });
    }
    if ($('btn-cancel-import-recipe')) {
      $('btn-cancel-import-recipe').addEventListener('click', () => {
        const box = $('recipe-import-box');
        if (box) box.classList.add('hidden');
      });
    }
    if ($('btn-confirm-import-recipe')) {
      $('btn-confirm-import-recipe').addEventListener('click', () => {
        const raw = ($('inp-recipe-json') && $('inp-recipe-json').value || '').trim();
        if (!raw) {
          showToast('请先粘贴配方 JSON');
          return;
        }
        try {
          const combo = MossStorage.parseShareableRecipe(raw);
          if (!state.config) state.config = { remote: {}, lora_combos: [] };
          if (!Array.isArray(state.config.lora_combos)) state.config.lora_combos = [];
          state.config.lora_combos.unshift(combo);
          MossStorage.saveConfig(state.config);
          $('inp-recipe-json').value = '';
          $('recipe-import-box').classList.add('hidden');
          applyCombo(combo);
          closeComboPicker();
          showToast(`已导入并应用配方「${combo.name}」`);
        } catch (err) {
          showToast('配方解析失败：' + ((err && err.message) || err), 3200);
        }
      });
    }

    $$('#prompt-mode-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => setPromptMode(btn.dataset.mode));
    });

    $('btn-add-moss-item').addEventListener('click', () => {
      state.mossItems.push({ label: 'character', bbox: [-360, -320, 340, 320], caption: '' });
      renderMossItems();
      persistWorkbench();
    });

    $('btn-quick-interrogate').addEventListener('click', () => {
      switchTab('tools');
      const page = $('page-tools');
      if (page) page.scrollTop = 0;
    });

    $('btn-open-prompt-vault').addEventListener('click', async () => {
      await reloadPromptVault();
      renderVaultList();
      $('modal-prompt-vault').classList.remove('hidden');
    });

    $('btn-tools-open-vault').addEventListener('click', async () => {
      await reloadPromptVault();
      renderVaultList();
      $('modal-prompt-vault').classList.remove('hidden');
    });

    $('btn-close-vault').addEventListener('click', () => $('modal-prompt-vault').classList.add('hidden'));
    $('modal-prompt-vault').addEventListener('click', (e) => {
      if (e.target === $('modal-prompt-vault')) $('modal-prompt-vault').classList.add('hidden');
    });

    $$('#vault-filter-seg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.vaultFilter = btn.dataset.filter || 'all';
        $$('#vault-filter-seg .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderVaultList();
      });
    });

    $('inp-vault-search').addEventListener('input', (e) => {
      state.vaultSearch = e.target.value;
      renderVaultList();
    });

    $('btn-save-current-prompt').addEventListener('click', saveCurrentWorkbenchPrompt);
    $('btn-undo-prompt').addEventListener('click', undoPromptChange);

    $$('#ratio-strip .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        $('inp-width').value = chip.dataset.w;
        $('inp-height').value = chip.dataset.h;
        syncRatioChips();
        persistWorkbench();
      });
    });

    $('chk-dmd').addEventListener('change', (e) => {
      const on = e.target.checked;
      const pipe = $('sel-pipeline').value || 'moss';
      if (pipe === 'anima') {
        $('inp-steps').value = on ? 8 : 25;
        $('inp-cfg').value = on ? 1.0 : 3.0;
        if (on) {
          const curVal = $('sel-dmd-lora').value;
          if (!curVal || isMossAccelLora(curVal)) {
            const best = pickDefaultAnimaTurbo(state.remoteModels.loras);
            if (best) $('sel-dmd-lora').value = best;
          }
          if (state.remoteModels.samplers && state.remoteModels.samplers.indexOf('er_sde') >= 0) {
            $('sel-sampler').value = 'er_sde';
          }
        }
      } else {
        $('inp-steps').value = on ? 8 : 20;
        $('inp-cfg').value = on ? 1.0 : 3.5;
        if (on && (!$('sel-dmd-lora').value || isAnimaAccelLora($('sel-dmd-lora').value))) {
          const best = pickDefaultMossDmd(state.remoteModels.loras);
          if (best) $('sel-dmd-lora').value = best;
        }
      }
      updateAdvSummary();
      persistWorkbench();
    });

    if ($('btn-exit-exact-graph')) {
      $('btn-exit-exact-graph').addEventListener('click', () => clearExactGraph(false));
    }

    $$('#batch-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.batchCount = Number(btn.dataset.batch) || 1;
        $$('#batch-seg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        updateQueueIndicators();
        persistWorkbench();
      });
    });

    function applyPipelineDefaults(pipe) {
      if (pipe === 'anima') {
        $('chk-dmd').checked = false;
        const ct = $('inp-clip-type').value.trim();
        if (!ct || ct === 'moss_image') $('inp-clip-type').value = 'lumina2';
        const suf = $('inp-moss-suffix').value.trim();
        if (/@(wetgloss|glossywet|fineglam|painterly cine|softglow_anime)|\bmuqiu\b/i.test(suf)) {
          $('inp-moss-suffix').value = '';
        }
        if (state.promptMode === 'moss') setPromptMode('raw');
      } else if (pipe === 'moss') {
        const ct = $('inp-clip-type').value.trim();
        if (!ct || ct === 'lumina2' || ct === 'qwen_image') $('inp-clip-type').value = 'moss_image';
      }
      syncPipelineUi(pipe);
    }

    $('sel-pipeline').addEventListener('change', () => {
      clearExactGraph(false);
      applyPipelineDefaults($('sel-pipeline').value);
      refreshModelSelects();
      updateAdvSummary();
      persistWorkbench();
    });

    if ($('chk-hires')) {
      $('chk-hires').addEventListener('change', () => {
        if ($('hires-params-wrap')) $('hires-params-wrap').classList.toggle('hidden', !$('chk-hires').checked);
        updateAdvSummary();
        persistWorkbench();
      });
    }

    ['inp-raw-prompt', 'inp-moss-summary', 'inp-moss-suffix', 'inp-negative', 'inp-width', 'inp-height', 'inp-steps', 'inp-cfg', 'inp-seed', 'inp-clip-type', 'inp-aura-shift', 'inp-hires-scale', 'inp-hires-steps', 'inp-hires-denoise', 'sel-hires-sampler', 'sel-hires-method', 'sel-unet', 'sel-clip', 'sel-vae', 'sel-dmd-lora', 'sel-sampler', 'sel-scheduler'].forEach((id) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('change', () => {
        if (id === 'sel-unet' && /anima/i.test(el.value || '') && $('sel-pipeline').value !== 'anima') {
          $('sel-pipeline').value = 'anima';
          applyPipelineDefaults('anima');
        }
        if (id === 'inp-width' || id === 'inp-height') syncRatioChips();
        if (id === 'inp-raw-prompt') updatePromptCount();
        updateAdvSummary();
        persistWorkbench();
      });
    });

    $('inp-raw-prompt').addEventListener('input', updatePromptCount);

    $('btn-copy-prompt').addEventListener('click', async () => {
      await copyTextToClipboard($('inp-raw-prompt').value, '已复制提示词');
    });

    $('btn-clear-prompt').addEventListener('click', () => {
      pushPromptUndo('清空文本');
      $('inp-raw-prompt').value = '';
      updatePromptCount();
      persistWorkbench();
      $('inp-raw-prompt').focus();
    });

    $('btn-copy-moss').addEventListener('click', async () => {
      const snap = capturePromptSnapshot();
      const layout = {
        summary: snap.moss_summary,
        items: snap.moss_items,
        suffix: snap.moss_suffix
      };
      const jsonStr = window.MossInterrogate
        ? MossInterrogate.serializeMossLayout(layout)
        : JSON.stringify(layout, null, 2);
      await copyTextToClipboard(jsonStr, '已复制 MOSS 分框 JSON');
    });

    $('btn-clear-moss').addEventListener('click', () => {
      pushPromptUndo('清空 MOSS 分框');
      $('inp-moss-summary').value = '';
      $('inp-moss-suffix').value = '';
      state.mossItems = [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
      renderMossItems();
      persistWorkbench();
    });

    // Queue Modal, Strip Character Modal & AI Chat Edit Modal
    const setModalStripUi = () => {
      const isMoss = state.promptMode === 'moss';
      const activeChar = getActiveCharacter();
      const boxesWrap = $('strip-char-boxes-wrap');
      const boxesList = $('strip-char-boxes-list');
      const charIndices = [];
      if (isMoss && Array.isArray(state.mossItems)) {
        state.mossItems.forEach((it, idx) => {
          if (it && isCharLabelStr(it.label)) charIndices.push(idx);
        });
      }
      const isMultiChar = isMoss && charIndices.length >= 2;
      if (boxesWrap && boxesList) {
        boxesWrap.classList.toggle('hidden', !isMultiChar);
        boxesList.innerHTML = '';
        if (isMultiChar) {
          charIndices.forEach((itemIdx, order) => {
            const it = state.mossItems[itemIdx];
            const pos = window.MossInterrogate ? MossInterrogate.describeBboxPosition(it.bbox) : '';
            const row = document.createElement('div');
            row.className = 'strip-box-row';
            const head = document.createElement('div');
            head.className = 'strip-box-head';
            head.textContent = `人物 #${order + 1} · ${pos}（${it.label || 'character'}）`;
            const snip = document.createElement('div');
            snip.className = 'strip-box-snippet';
            snip.textContent = String(it.caption || '').trim() || '（空人物框）';
            const sel = document.createElement('select');
            sel.dataset.itemIdx = String(itemIdx);
            const baseOpts = [
              { v: 'keep', t: '保留此人物（不动）' },
              { v: 'clear', t: '清空外貌（保留 bbox 占位框）' },
              { v: 'drop', t: '完全删除此人物框' }
            ];
            baseOpts.forEach(optDef => {
              const o = document.createElement('option');
              o.value = optDef.v;
              o.textContent = optDef.t;
              sel.appendChild(o);
            });
            state.characters.forEach(ch => {
              const o = document.createElement('option');
              o.value = 'replace:' + ch.id;
              o.textContent = `换成角色卡「${ch.name}」`;
              sel.appendChild(o);
            });
            if (order === 0) {
              sel.value = activeChar ? ('replace:' + activeChar.id) : 'clear';
            } else {
              sel.value = 'keep';
            }
            row.appendChild(head);
            row.appendChild(snip);
            row.appendChild(sel);
            boxesList.appendChild(row);
          });
        }
      }
      $('wrap-strip-keep-bbox').classList.toggle('hidden', !isMoss || isMultiChar);
      $('wrap-strip-use-char').classList.toggle('hidden', !activeChar || isMultiChar);
      if (activeChar) {
        $('lbl-strip-active-char').textContent = `直接替换为当前角色卡「${activeChar.name}」`;
      }
      $('strip-ai-status').textContent = '';
    };

    const collectStripItemActions = () => {
      const boxesWrap = $('strip-char-boxes-wrap');
      const boxesList = $('strip-char-boxes-list');
      if (!boxesWrap || boxesWrap.classList.contains('hidden') || !boxesList) return null;
      const selects = $$('select[data-item-idx]', boxesList);
      if (!selects.length) return null;
      const actions = {};
      selects.forEach((sel) => {
        const idx = Number(sel.dataset.itemIdx);
        const val = String(sel.value || 'keep');
        if (val.startsWith('replace:')) {
          const cid = val.slice('replace:'.length);
          const ch = state.characters.find(c => c.id === cid);
          actions[idx] = { action: 'replace', replacePrompt: ch ? ch.prompt : '' };
        } else {
          actions[idx] = { action: val };
        }
      });
      return actions;
    };

    $('btn-open-queue').addEventListener('click', openQueueModal);
    $('btn-gen-queue').addEventListener('click', openQueueModal);
    $('btn-close-queue').addEventListener('click', closeQueueModal);
    $('modal-queue').addEventListener('click', (e) => {
      if (e.target === $('modal-queue')) closeQueueModal();
    });
    $('btn-q-interrupt').addEventListener('click', interruptCurrentJob);
    $('btn-q-cancel-all').addEventListener('click', cancelAllPendingJobs);
    $('btn-q-clear-done').addEventListener('click', () => {
      state.queue = state.queue.filter((t) => t.status === 'pending' || t.status === 'running');
      updateQueueIndicators();
      renderQueue();
      showToast('已清理已结束任务');
    });

    $('btn-strip-char').addEventListener('click', () => {
      setModalStripUi();
      $('modal-strip-char').classList.remove('hidden');
    });
    $('btn-close-strip').addEventListener('click', () => $('modal-strip-char').classList.add('hidden'));
    $('modal-strip-char').addEventListener('click', (e) => {
      if (e.target === $('modal-strip-char')) $('modal-strip-char').classList.add('hidden');
    });
    $('btn-strip-local').addEventListener('click', () => {
      const activeChar = getActiveCharacter();
      const useChar = Boolean(activeChar && $('chk-strip-use-char').checked);
      applyStripCharacter({
        useAi: false,
        keywords: $('inp-strip-keywords').value,
        keepBboxPlaceholder: $('chk-strip-keep-bbox').checked,
        replaceWithCharPrompt: useChar ? activeChar.prompt : '',
        itemActions: collectStripItemActions()
      });
    });
    $('btn-strip-ai').addEventListener('click', () => {
      const activeChar = getActiveCharacter();
      const useChar = Boolean(activeChar && $('chk-strip-use-char').checked);
      applyStripCharacter({
        useAi: true,
        keywords: $('inp-strip-keywords').value,
        keepBboxPlaceholder: $('chk-strip-keep-bbox').checked,
        replaceWithCharPrompt: useChar ? activeChar.prompt : '',
        itemActions: collectStripItemActions()
      });
    });
    if ($('btn-strip-jump-ai-chat')) {
      $('btn-strip-jump-ai-chat').addEventListener('click', () => {
        $('modal-strip-char').classList.add('hidden');
        openAiEditModal();
      });
    }

    if ($('btn-open-ai-edit')) {
      $('btn-open-ai-edit').addEventListener('click', openAiEditModal);
    }
    if ($('btn-close-ai-edit')) {
      $('btn-close-ai-edit').addEventListener('click', () => $('modal-ai-edit').classList.add('hidden'));
    }
    if ($('modal-ai-edit')) {
      $('modal-ai-edit').addEventListener('click', (e) => {
        if (e.target === $('modal-ai-edit')) $('modal-ai-edit').classList.add('hidden');
      });
    }
    if ($('btn-ai-edit-clear')) {
      $('btn-ai-edit-clear').addEventListener('click', () => {
        const hasPrompt = hasSnapshotContent(capturePromptSnapshot());
        const msg = hasPrompt
          ? '清空对话记录，同时把首页提示词也清掉？\n（否则 AI 会继续基于首页旧提示词改，容易出现「换了主题还在画上一张」。）'
          : '清空对话记录？';
        if (!confirm(msg)) return;
        state.aiChatHistory = [];
        if (hasPrompt) {
          pushPromptUndo('清空对话与提示词');
          $('inp-raw-prompt').value = '';
          $('inp-moss-summary').value = '';
          if ($('inp-moss-suffix')) $('inp-moss-suffix').value = '';
          state.mossItems = [{ label: 'character', bbox: [-360, -320, 340, 320], caption: '' }];
          if (state.promptMode === 'moss') renderMossItems();
          updatePromptCount();
          persistWorkbench();
          showToast('已清空对话记录与首页提示词');
        } else {
          showToast('已清空对话记录');
        }
        renderAiChatMessages();
      });
    }
    if ($('btn-ai-edit-model-badge')) {
      $('btn-ai-edit-model-badge').addEventListener('click', () => {
        $('modal-ai-edit').classList.add('hidden');
        switchTab('tools');
        setInterrogateEngine('api');
        persistInterrogateConfig();
        const panel = $('interrogate-api-panel');
        if (panel && typeof panel.scrollIntoView === 'function') {
          panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }
    if ($('btn-ai-edit-send')) {
      $('btn-ai-edit-send').addEventListener('click', sendAiEditMessage);
    }
    if ($('inp-ai-edit-msg')) {
      $('inp-ai-edit-msg').addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          sendAiEditMessage();
        }
      });
    }

    $('btn-add-lora').addEventListener('click', () => {
      const drawer = $('adv-drawer');
      if (drawer) drawer.open = true;
      addLoraRow();
    });
    if ($('btn-quick-add-lora')) {
      $('btn-quick-add-lora').addEventListener('click', () => {
        const drawer = $('adv-drawer');
        if (drawer) drawer.open = true;
        if (!addLoraRow()) return;
        const list = $('lora-list');
        const last = list && list.lastElementChild;
        if (last && typeof last.scrollIntoView === 'function') last.scrollIntoView({ block: 'nearest' });
      });
    }
    if ($('btn-clear-lora')) $('btn-clear-lora').addEventListener('click', clearAllLoras);
    if ($('btn-quick-clear-lora')) $('btn-quick-clear-lora').addEventListener('click', clearAllLoras);
    if ($('inp-lora-filter')) {
      $('inp-lora-filter').addEventListener('input', () => renderLoraList());
    }

    $('btn-generate').addEventListener('click', enqueueGeneration);

    // Save Combo Modal
    $('btn-save-as-combo').addEventListener('click', () => $('modal-combo').classList.remove('hidden'));
    $('btn-close-combo').addEventListener('click', () => $('modal-combo').classList.add('hidden'));
    $('btn-cancel-combo').addEventListener('click', () => $('modal-combo').classList.add('hidden'));
    $('btn-confirm-combo').addEventListener('click', saveCurrentAsCombo);
    $('modal-combo').addEventListener('click', (e) => {
      if (e.target === $('modal-combo')) $('modal-combo').classList.add('hidden');
    });

    // Character Modal
    const openCharModal = () => {
      renderCharModalList();
      $('modal-chars').classList.remove('hidden');
    };
    $('btn-open-char-modal').addEventListener('click', openCharModal);
    $('btn-tools-char-mgr').addEventListener('click', openCharModal);
    if ($('btn-seed-local-chars')) {
      $('btn-seed-local-chars').addEventListener('click', async () => {
        try {
          const res = await fetch('data/forge/chars_local.json?v=38', { cache: 'force-cache' });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const arr = await res.json();
          const list = MossStorage.loadCharacters() || [];
          let added = 0;
          (Array.isArray(arr) ? arr : []).forEach((c) => {
            if (!c || !c.prompt) return;
            const id = c.id || ('char_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6));
            if (list.some((x) => x && (x.id === id || x.name === c.name))) return;
            list.unshift({ id, name: c.name, trigger: c.trigger || '', prompt: c.prompt, created_at: Date.now() });
            added++;
          });
          state.characters = MossStorage.saveCharacters(list);
          renderCharacterStrip();
          renderCharModalList();
          showToast(added ? ('已载入 ' + added + ' 张原创角色卡') : '原创角色卡已全部存在，无需重复载入');
        } catch (e) {
          showToast('载入失败：' + ((e && e.message) || e), 3200);
        }
      });
    }
    $('btn-close-chars').addEventListener('click', () => $('modal-chars').classList.add('hidden'));
    $('modal-chars').addEventListener('click', (e) => {
      if (e.target === $('modal-chars')) $('modal-chars').classList.add('hidden');
    });
    $('btn-new-char').addEventListener('click', () => $('char-editor').classList.toggle('hidden'));
    $('btn-cancel-char').addEventListener('click', () => $('char-editor').classList.add('hidden'));
    $('btn-save-char').addEventListener('click', () => {
      const name = $('inp-char-name').value.trim();
      const prompt = $('inp-char-prompt').value.trim();
      const trigger = $('inp-char-trigger').value.trim();
      if (!name || !prompt) {
        showToast('请填写角色名称和提示词');
        return;
      }
      state.characters.unshift({
        id: 'char_' + Date.now(),
        name,
        trigger,
        prompt,
        created_at: Date.now()
      });
      MossStorage.saveCharacters(state.characters);
      $('inp-char-name').value = '';
      $('inp-char-trigger').value = '';
      $('inp-char-prompt').value = '';
      $('char-editor').classList.add('hidden');
      renderCharacterStrip();
      renderCharModalList();
      showToast('已添加角色卡：' + name);
    });

    $('inp-import-chars').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const imported = MossStorage.parseCharacterFile(text, file.name);
        const byName = new Map();
        state.characters.forEach((c) => byName.set(c.name, c));
        imported.forEach((c) => byName.set(c.name, c));
        state.characters = Array.from(byName.values());
        MossStorage.saveCharacters(state.characters);
        renderCharacterStrip();
        renderCharModalList();
        showToast(`成功导入 ${imported.length} 张角色卡`);
      } catch (err) {
        showToast('导入失败：' + (err.message || err), 3200);
      }
    });

    // Gallery
    $$('#gallery-filter-seg .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.galleryFilter = btn.dataset.filter;
        state.galleryVisibleLimit = state.galleryPageSize || 24;
        $$('#gallery-filter-seg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
        renderGallery();
      });
    });
    $('inp-gallery-search').addEventListener('input', (e) => {
      state.gallerySearch = e.target.value;
      state.galleryVisibleLimit = state.galleryPageSize || 24;
      renderGallery();
    });
    if ($('btn-gallery-more')) {
      $('btn-gallery-more').addEventListener('click', () => {
        state.galleryVisibleLimit = (state.galleryVisibleLimit || 24) + (state.galleryPageSize || 24);
        renderGallery();
      });
    }
    if ($('chk-auto-save-gallery')) {
      $('chk-auto-save-gallery').addEventListener('change', (e) => {
        if (!state.config) return;
        state.config.auto_save_gallery = Boolean(e.target.checked);
        MossStorage.saveConfig(state.config);
        showToast(state.config.auto_save_gallery ? '已开启出图自动存入相册' : '已关闭自动存入相册');
      });
    }
    if ($('btn-gallery-select')) {
      $('btn-gallery-select').addEventListener('click', () => {
        state.gallerySelectMode = !state.gallerySelectMode;
        if (!state.gallerySelectMode) state.gallerySelectedIds.clear();
        renderGallery();
      });
    }
    if ($('btn-gallery-batch-cancel')) {
      $('btn-gallery-batch-cancel').addEventListener('click', () => {
        state.gallerySelectMode = false;
        state.gallerySelectedIds.clear();
        renderGallery();
      });
    }
    if ($('btn-gallery-select-all')) {
      $('btn-gallery-select-all').addEventListener('click', () => {
        const allSelected = state.galleryFiltered.length > 0
          && state.galleryFiltered.every((it) => state.gallerySelectedIds.has(it.id));
        if (allSelected) {
          state.gallerySelectedIds.clear();
        } else {
          state.galleryFiltered.forEach((it) => state.gallerySelectedIds.add(it.id));
        }
        renderGallery();
      });
    }
    if ($('btn-gallery-batch-save')) {
      $('btn-gallery-batch-save').addEventListener('click', async () => {
        const ids = Array.from(state.gallerySelectedIds);
        if (!ids.length) {
          showToast('请先选择图片');
          return;
        }
        let okCount = 0;
        for (const id of ids) {
          const it = state.galleryItems.find((x) => x.id === id);
          if (it && await saveImageToDevice(it, true)) okCount++;
        }
        showToast(`已保存 ${okCount}/${ids.length} 张到系统相册`);
      });
    }
    if ($('btn-gallery-batch-del')) {
      $('btn-gallery-batch-del').addEventListener('click', async () => {
        const ids = Array.from(state.gallerySelectedIds);
        if (!ids.length) {
          showToast('请先选择图片');
          return;
        }
        if (!confirm(`确定删除选中的 ${ids.length} 张图片吗？`)) return;
        for (const id of ids) {
          await MossStorage.deleteGalleryItem(id);
        }
        state.gallerySelectedIds.clear();
        state.gallerySelectMode = false;
        await reloadGallery();
        showToast(`已删除 ${ids.length} 张图片`);
      });
    }

    // Lightbox actions & swipe
    $('lb-close').addEventListener('click', closeLightbox);
    $('lb-save').addEventListener('click', () => {
      const item = state.galleryFiltered[state.lightboxIndex];
      saveImageToDevice(item);
    });
    $('lb-fav').addEventListener('click', async () => {
      const item = state.galleryFiltered[state.lightboxIndex];
      if (!item) return;
      const updated = await MossStorage.toggleGalleryFavorite(item.id);
      if (updated) {
        item.favorite = updated.favorite;
        $('lb-fav').textContent = updated.favorite ? '★ 已收藏' : '☆ 收藏';
        if (updated.favorite) {
          // 收藏 = 同时写进系统相册，图片不再只活在 App 私有存储里
          const ok = await saveImageToDevice(item, true);
          showToast(ok ? '已收藏并存入相册：Pictures/MOSS_Studio' : '已收藏（写相册失败）');
        }
        await reloadGallery();
      }
    });
    if ($('lb-interrogate')) {
      $('lb-interrogate').addEventListener('click', async () => {
        const item = state.galleryFiltered[state.lightboxIndex];
        const full = await resolveFullGalleryItem(item);
        if (!full || !(full.blob instanceof Blob)) {
          showToast('原图数据不可用');
          return;
        }
        const fname = full.filename || 'gallery.png';
        let fileObj = full.blob;
        try {
          if (typeof File === 'function') {
            fileObj = new File([full.blob], fname, { type: full.blob.type || 'image/png' });
          }
        } catch (_) { /* keep Blob */ }
        state.interrogateFile = fileObj;
        if (state.interrogatePreviewUrl) {
          URL.revokeObjectURL(state.interrogatePreviewUrl);
        }
        state.interrogatePreviewUrl = URL.createObjectURL(full.blob);
        $('interrogate-preview-img').src = state.interrogatePreviewUrl;
        $('interrogate-file-name').textContent = fname;
        const kb = Math.max(1, Math.round(full.blob.size / 1024));
        $('interrogate-file-meta').textContent = `${kb} KB · 来自画廊，点击下方「开始反推提示词」`;
        $('interrogate-preview').classList.remove('hidden');
        $('interrogate-dropzone').classList.add('hidden');
        closeLightbox();
        switchTab('tools');
        const card = $('card-interrogate');
        if (card && typeof card.scrollIntoView === 'function') {
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        showToast('已载入图片到反推工具');
      });
    }
    $('lb-delete').addEventListener('click', async () => {
      const item = state.galleryFiltered[state.lightboxIndex];
      if (!item) return;
      await MossStorage.deleteGalleryItem(item.id);
      closeLightbox();
      await reloadGallery();
      showToast('已删除图片');
    });
    $('lb-reuse').addEventListener('click', () => {
      const item = state.galleryFiltered[state.lightboxIndex];
      if (!item || !item.params) return;
      restoreWorkbench(item.params);
      closeLightbox();
      switchTab('create');
      showToast('已一键做同款，参数已填入首页');
    });

    let touchStartX = 0;
    $('lb-stage').addEventListener('touchstart', (e) => {
      touchStartX = e.changedTouches[0].clientX;
    }, { passive: true });
    $('lb-stage').addEventListener('touchend', (e) => {
      const dx = e.changedTouches[0].clientX - touchStartX;
      if (Math.abs(dx) < 40) return;
      if (dx < 0 && state.lightboxIndex < state.galleryFiltered.length - 1) {
        openLightbox(state.lightboxIndex + 1);
      } else if (dx > 0 && state.lightboxIndex > 0) {
        openLightbox(state.lightboxIndex - 1);
      }
    }, { passive: true });

    // Tools: Dual-Engine Image Interrogate
    $('inp-interrogate-img').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      state.interrogateFile = file;
      if (state.interrogatePreviewUrl) {
        URL.revokeObjectURL(state.interrogatePreviewUrl);
      }
      state.interrogatePreviewUrl = URL.createObjectURL(file);
      $('interrogate-preview-img').src = state.interrogatePreviewUrl;
      $('interrogate-file-name').textContent = file.name || '相册图片';
      const kb = Math.max(1, Math.round(file.size / 1024));
      $('interrogate-file-meta').textContent = `${kb} KB · 点击下方「开始反推提示词」`;
      $('interrogate-preview').classList.remove('hidden');
      $('interrogate-dropzone').classList.add('hidden');
    });

    $('btn-change-interrogate-img').addEventListener('click', () => {
      $('inp-interrogate-img').click();
    });

    $$('#interrogate-engine-seg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        setInterrogateEngine(btn.dataset.engine);
        persistInterrogateConfig();
      });
    });

    $('sel-5050-model').addEventListener('change', () => {
      sync5050ModelOptionsUI();
      persistInterrogateConfig();
    });
    ['sel-5050-format', 'chk-5050-4bit', 'chk-5050-nostyle', 'sel-api-format'].forEach(id => {
      const el = $(id);
      if (el) el.addEventListener('change', persistInterrogateConfig);
    });

    $('sel-api-preset').addEventListener('change', (e) => {
      applyApiPresetToInputs(e.target.value, true);
      persistInterrogateConfig();
    });
    if ($('btn-fetch-api-models')) {
      $('btn-fetch-api-models').addEventListener('click', fetchExternalApiModels);
    }
    if ($('sel-api-model')) {
      $('sel-api-model').addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (val && $('inp-api-model')) {
          $('inp-api-model').value = val;
          persistInterrogateConfig();
        }
      });
    }
    if ($('inp-api-model-search')) {
      $('inp-api-model-search').addEventListener('input', (e) => {
        renderApiModelPicker(state.apiModelsList, e.target.value);
      });
    }
    $('inp-api-url').addEventListener('change', () => {
      syncApiModelPickerForCurrentUrl();
      persistInterrogateConfig();
    });
    $('inp-api-model').addEventListener('change', () => {
      if (state.apiModelsList.length) {
        renderApiModelPicker(state.apiModelsList);
      }
      persistInterrogateConfig();
    });
    $('inp-api-key').addEventListener('change', persistInterrogateConfig);

    $('btn-toggle-api-key').addEventListener('click', () => {
      const inp = $('inp-api-key');
      const isPwd = inp.type === 'password';
      inp.type = isPwd ? 'text' : 'password';
      $('btn-toggle-api-key').textContent = isPwd ? '隐藏' : '显示';
    });

    $('btn-run-interrogate').addEventListener('click', runInterrogateTask);

    $('btn-ir-replace').addEventListener('click', () => {
      applyPromptToWorkbench($('inp-interrogate-output').value, 'replace');
      switchTab('create');
      showToast('已覆盖填入首页（误触可点 ↶ 撤销）');
    });
    $('btn-ir-append').addEventListener('click', () => {
      applyPromptToWorkbench($('inp-interrogate-output').value, 'append');
      switchTab('create');
      showToast('已追加到首页提示词');
    });
    $('btn-ir-to-moss').addEventListener('click', () => {
      applyPromptToWorkbench($('inp-interrogate-output').value, 'to_moss');
      switchTab('create');
      showToast('已填入 MOSS 分框模式');
    });
    $('btn-ir-copy').addEventListener('click', async () => {
      await copyTextToClipboard($('inp-interrogate-output').value, '已复制反推结果');
    });
    $('btn-ir-star').addEventListener('click', async () => {
      if (!state.lastInterrogateRecordId) {
        showToast('暂无关联的保存记录');
        return;
      }
      const cur = state.savedPrompts.find(x => x.id === state.lastInterrogateRecordId);
      const nextStar = !(cur && cur.starred);
      await MossStorage.updateSavedPrompt(state.lastInterrogateRecordId, { starred: nextStar });
      $('btn-ir-star').textContent = nextStar ? '★ 已收藏' : '☆ 收藏';
      await reloadPromptVault();
      showToast(nextStar ? '已标记收藏' : '已取消收藏');
    });
    $('btn-ir-save-edit').addEventListener('click', async () => {
      const val = $('inp-interrogate-output').value.trim();
      if (!val) {
        showToast('结果为空');
        return;
      }
      const parsed = window.MossInterrogate ? MossInterrogate.parseMossPrompt(val) : { isMossLayout: false };
      const fmt = parsed.isMossLayout ? 'moss_layout' : 'natural';
      if (state.lastInterrogateRecordId) {
        await MossStorage.updateSavedPrompt(state.lastInterrogateRecordId, {
          prompt: val,
          format: fmt,
          moss_layout: parsed.moss_layout || null
        });
      } else {
        const rec = await MossStorage.addSavedPrompt({
          title: '编辑后的反推词',
          prompt: val,
          format: fmt,
          moss_layout: parsed.moss_layout || null,
          source_label: '手动微调',
          starred: true
        });
        state.lastInterrogateRecordId = rec.id;
      }
      await reloadPromptVault();
      showToast('已更新提示词库内容');
    });
    $('btn-ir-save-char').addEventListener('click', () => {
      const raw = ($('inp-interrogate-output') && $('inp-interrogate-output').value || '').trim();
      if (!raw) {
        showToast('反推结果为空');
        return;
      }
      let charPrompt = raw;
      if (window.MossInterrogate) {
        const parsed = MossInterrogate.parseMossPrompt(raw);
        if (parsed && parsed.isMossLayout && parsed.moss_layout) {
          const items = Array.isArray(parsed.moss_layout.items) ? parsed.moss_layout.items : [];
          const hit = items.find(it => it && String(it.caption || '').trim());
          if (hit) {
            charPrompt = String(hit.caption).trim();
          } else if (parsed.moss_layout.summary && parsed.moss_layout.summary.caption) {
            charPrompt = String(parsed.moss_layout.summary.caption).trim();
          }
        }
      }
      const suggestedName = (state.interrogateFile && state.interrogateFile.name)
        ? state.interrogateFile.name.replace(/\.[^.]+$/, '').slice(0, 24)
        : '新角色';
      $('inp-char-name').value = suggestedName;
      $('inp-char-trigger').value = '反推角色';
      $('inp-char-prompt').value = charPrompt;
      renderCharModalList();
      $('char-editor').classList.remove('hidden');
      $('modal-chars').classList.remove('hidden');
      $('inp-char-name').focus();
      $('inp-char-name').select();
      showToast('已载入反推结果，确认角色名后点保存即可');
    });

    // Tools: PNG Parser
    $('inp-parse-png').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const parsed = await MossPngParser.parsePngFile(file);
        renderParseResult(parsed);
      } catch (err) {
        showToast('解析失败：' + (err.message || err), 3000);
      }
    });

    // Tools: Queue & Node
    $('btn-clear-queue').addEventListener('click', () => {
      state.queue = state.queue.filter((t) => t.status === 'pending' || t.status === 'running');
      updateQueueIndicators();
      renderQueue();
    });

    $$('#remote-mode-seg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.rmode === 'tunnel' ? 'tunnel' : 'lan';
        const lanVal = MossComfy.normalizeUrl($('inp-comfy-url').value || state.config.remote.comfy_url);
        const tunVal = String($('inp-tunnel-url').value || state.config.remote.tunnel_url || '').trim().replace(/\/+$/, '');
        const tunKey = String(($('inp-tunnel-key') && $('inp-tunnel-key').value) || state.config.remote.tunnel_key || '').trim();
        state.config.remote.comfy_url = lanVal;
        state.config.remote.tunnel_url = tunVal;
        state.config.remote.tunnel_key = tunKey;
        MossComfy.setTunnelConfig(tunVal, tunKey);
        if (nextMode === 'tunnel' && !tunVal) {
          showToast('请先在下框填入 Cloudflare Tunnel 地址');
          syncRemoteSettingsUI();
          return;
        }
        state.config.remote.active_mode = nextMode;
        state.autoSwitchedToTunnel = false;
        MossStorage.saveConfig(state.config);
        syncRemoteSettingsUI();
        state.remoteModels.synced = false;
        refreshNodeStatus(false);
      });
    });

    $('chk-auto-fallback').addEventListener('change', (e) => {
      state.config.remote.auto_fallback = e.target.checked;
      MossStorage.saveConfig(state.config);
      if (e.target.checked && state.config.remote.active_mode === 'tunnel') {
        state.autoSwitchedToTunnel = true;
        refreshNodeStatus(false);
      } else {
        state.autoSwitchedToTunnel = false;
      }
    });

    $('btn-gen-tunnel-key').addEventListener('click', () => {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
      let body = '';
      if (window.crypto && window.crypto.getRandomValues) {
        const buf = new Uint8Array(20);
        window.crypto.getRandomValues(buf);
        for (let i = 0; i < buf.length; i++) body += chars[buf[i] % chars.length];
      } else {
        for (let i = 0; i < 20; i++) body += chars[Math.floor(Math.random() * chars.length)];
      }
      const key = 'moss_' + body;
      $('inp-tunnel-key').value = key;
      const tunUrl = String($('inp-tunnel-url').value || state.config.remote.tunnel_url || '').trim().replace(/\/+$/, '');
      state.config.remote.tunnel_key = key;
      MossStorage.saveConfig(state.config);
      MossComfy.setTunnelConfig(tunUrl, key);
      showToast('已生成随机密钥（点击「复制WAF」去 Cloudflare 粘贴规则）');
    });

    $('btn-copy-waf-rule').addEventListener('click', async () => {
      const key = String(($('inp-tunnel-key') && $('inp-tunnel-key').value) || '').trim();
      if (!key) {
        showToast('请先输入或点「随机」生成穿透密钥');
        return;
      }
      const rawUrl = String(($('inp-tunnel-url') && $('inp-tunnel-url').value) || 'https://comfy.example.com').trim();
      let host = 'comfy.example.com';
      try {
        host = new URL(rawUrl).hostname || host;
      } catch (_) {
        host = rawUrl.replace(/^https?:\/\//i, '').split('/')[0] || host;
      }
      const expr = `(http.host eq "${host}" and http.request.method ne "OPTIONS" and not any(http.request.headers["x-moss-key"][*] eq "${key}"))`;
      await copyTextToClipboard(expr, '已复制 Cloudflare WAF 拦截规则（粘贴到 Edit expression）');
    });

    $('btn-save-url').addEventListener('click', () => {
      const lanUrl = MossComfy.normalizeUrl($('inp-comfy-url').value);
      const tunUrl = String($('inp-tunnel-url').value || '').trim().replace(/\/+$/, '');
      const tunKey = String(($('inp-tunnel-key') && $('inp-tunnel-key').value) || '').trim();
      const termUrl = String($('inp-terminal-url').value || '').trim().replace(/\/+$/, '');
      state.config.remote.comfy_url = lanUrl;
      state.config.remote.tunnel_url = tunUrl;
      state.config.remote.tunnel_key = tunKey;
      state.config.remote.terminal_url = termUrl;
      state.config.remote.auto_fallback = $('chk-auto-fallback').checked;
      if (state.config.remote.active_mode === 'tunnel' && !tunUrl) {
        state.config.remote.active_mode = 'lan';
      }
      MossStorage.saveConfig(state.config);
      MossComfy.setTunnelConfig(tunUrl, tunKey);
      syncRemoteSettingsUI();
      state.remoteModels.synced = false;
      refreshNodeStatus(false);
    });

    $('inp-terminal-url').addEventListener('change', () => {
      state.config.remote.terminal_url = String($('inp-terminal-url').value || '').trim().replace(/\/+$/, '');
      MossStorage.saveConfig(state.config);
    });

    const getValidatedTerminalUrl = () => {
      const url = String($('inp-terminal-url').value || '').trim().replace(/\/+$/, '');
      if (!url || !(url.startsWith('http://') || url.startsWith('https://'))) {
        showToast('请先填入有效的远程终端地址（https://...）');
        return '';
      }
      state.config.remote.terminal_url = url;
      MossStorage.saveConfig(state.config);
      return url;
    };

    const closeTerminalModal = () => {
      $('modal-terminal').classList.add('hidden');
      $('term-iframe').src = 'about:blank';
    };

    $('btn-open-term-modal').addEventListener('click', () => {
      const url = getValidatedTerminalUrl();
      if (!url) return;
      $('term-url-bar').textContent = url;
      $('term-iframe').src = url;
      $('modal-terminal').classList.remove('hidden');
    });

    $('btn-open-term-ext').addEventListener('click', () => {
      const url = getValidatedTerminalUrl();
      if (!url) return;
      window.open(url, '_blank', 'noopener');
    });

    $('btn-term-reload').addEventListener('click', () => {
      const url = getValidatedTerminalUrl();
      if (url) $('term-iframe').src = url;
    });

    $('btn-term-ext').addEventListener('click', () => {
      const url = getValidatedTerminalUrl();
      if (url) window.open(url, '_blank', 'noopener');
    });

    $('btn-close-term').addEventListener('click', closeTerminalModal);
    $('modal-terminal').addEventListener('click', (e) => {
      if (e.target === $('modal-terminal')) closeTerminalModal();
    });

    $('btn-copy-cf-comfy').addEventListener('click', async () => {
      await copyTextToClipboard(
        'cloudflared tunnel --url http://127.0.0.1:8188 --protocol http2',
        '已复制 8188 穿透命令'
      );
    });

    $('btn-copy-cf-term').addEventListener('click', async () => {
      const user = ($('inp-ttyd-user').value || 'moss').trim();
      const pass = ($('inp-ttyd-pass').value || '请改成强密码').trim();
      const cmd = `ttyd.exe -p 7681 -c ${user}:${pass} -W powershell.exe\ncloudflared tunnel --url http://127.0.0.1:7681 --protocol http2`;
      await copyTextToClipboard(cmd, '已复制网页终端 + 穿透命令');
    });

    $('btn-dl-cf-bat').addEventListener('click', () => {
      const user = ($('inp-ttyd-user').value || 'moss').trim();
      const pass = ($('inp-ttyd-pass').value || 'ChangeMe123!').trim();
      const bat = [
        '@echo off',
        'chcp 65001 >nul',
        'echo ===================================================',
        'echo  MOSS 5050 Cloudflare Tunnel 一键启动脚本',
        'echo  请确保 ComfyUI 已在 8188 端口运行',
        'echo ===================================================',
        'start "CF-ComfyUI-8188" cmd /k "cloudflared tunnel --url http://127.0.0.1:8188 --protocol http2"',
        'where ttyd.exe >nul 2>nul',
        'if %errorlevel%==0 (',
        `  start "TTYD-Shell-7681" cmd /k "ttyd.exe -p 7681 -c ${user}:${pass} -W powershell.exe"`,
        '  timeout /t 2 >nul',
        '  start "CF-Terminal-7681" cmd /k "cloudflared tunnel --url http://127.0.0.1:7681 --protocol http2"',
        ') else (',
        '  echo [提示] 未检测到 ttyd.exe，本次仅启动 ComfyUI 8188 穿透。',
        ')',
        'echo 请把新弹出窗口里的 https://xxxx.trycloudflare.com 填入手机端即可使用。',
        'pause'
      ].join('\r\n');
      const blob = new Blob([bat], { type: 'application/x-bat;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'start_5050_tunnel.bat';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('已下载 start_5050_tunnel.bat');
    });

    $('btn-sync-models').addEventListener('click', () => syncRemoteModels(false));
    if ($('btn-ping-routes')) {
      $('btn-ping-routes').addEventListener('click', () => probeDualRoutes());
    }

    // Tools: Config Import / Export
    $('inp-import-config').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const raw = JSON.parse(await file.text());
        state.config = MossStorage.mergeDesktopConfig(state.config, raw);
        const impRemote = (raw && raw.remote) || {};
        const needReload = Boolean(raw && (raw.vision_api || impRemote.tunnel_url || impRemote.tunnel_key || impRemote.terminal_url));
        syncRemoteSettingsUI();
        renderCombos();
        if (needReload) {
          showToast('配置已导入，正在应用...', 1500);
          setTimeout(() => location.reload(), 900);
          return;
        }
        showToast(`已导入配置（共 ${state.config.lora_combos.length} 套画风）`);
      } catch (err) {
        showToast('导入配置失败：' + (err.message || err), 3000);
      }
    });

    async function saveJsonFileToDevice(filename, jsonText) {
      const cap = window.Capacitor;
      if (cap && cap.Plugins && cap.Plugins.Filesystem) {
        try {
          const relPath = 'MOSS_Studio/' + filename;
          const res = await cap.Plugins.Filesystem.writeFile({
            path: relPath,
            data: jsonText,
            directory: 'DOCUMENTS',
            encoding: 'utf8',
            recursive: true
          });
          if (cap.Plugins.Share && res && res.uri) {
            try {
              await cap.Plugins.Share.share({
                title: filename,
                url: res.uri,
                dialogTitle: '保存或分享备份文件'
              });
            } catch (_) {
              // 用户取消分享面板不算失败，文件已写入 Documents/MOSS_Studio
            }
          }
          return { ok: true, path: 'Documents/' + relPath };
        } catch (e) {
          console.warn('Filesystem JSON export failed, falling back:', e);
        }
      }
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, path: filename };
    }

    function makeBackupStamp() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
    }

    async function runFullBackupExport(includeGallery, btnEl) {
      const hint = $('backup-status-hint');
      if (btnEl) btnEl.disabled = true;
      try {
        persistWorkbench();
        if (includeGallery) {
          showToast('正在打包画廊图片缓存，请稍候...');
          if (hint) hint.textContent = '正在导出含画廊图片的全量备份，请勿退出页面...';
        }
        const payload = await MossStorage.exportFullBackup({ includeGallery });
        const jsonText = includeGallery ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
        const filename = includeGallery
          ? `moss_backup_full_${makeBackupStamp()}.json`
          : `moss_backup_${makeBackupStamp()}.json`;
        const saved = await saveJsonFileToDevice(filename, jsonText);
        const sizeKb = (jsonText.length / 1024).toFixed(1);
        const lsN = Object.keys(payload.localStorage || {}).length;
        const pN = (payload.prompts || []).length;
        const gN = (payload.gallery || []).length;
        const summary = `已导出至 ${saved.path}（${sizeKb} KB：${lsN} 项设置 / ${pN} 条提示词${includeGallery ? ` / ${gN} 张画廊图` : ''}）`;
        if (hint) hint.textContent = summary;
        showToast(summary, 3500);
      } catch (err) {
        const msg = '导出备份失败：' + ((err && err.message) || err);
        if (hint) hint.textContent = msg;
        showToast(msg, 3200);
      } finally {
        if (btnEl) btnEl.disabled = false;
      }
    }

    if ($('btn-export-full-backup')) {
      $('btn-export-full-backup').addEventListener('click', (e) => runFullBackupExport(false, e.currentTarget));
    }
    if ($('btn-export-full-backup-gallery')) {
      $('btn-export-full-backup-gallery').addEventListener('click', (e) => runFullBackupExport(true, e.currentTarget));
    }
    if ($('inp-import-full-backup')) {
      $('inp-import-full-backup').addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const hint = $('backup-status-hint');
        try {
          if (hint) hint.textContent = '正在解析并恢复全量备份...';
          const raw = JSON.parse(await file.text());
          const res = await MossStorage.importFullBackup(raw);
          initTheme();
          initInterrogateUI();
          renderPersonaUI();
          state.config = await MossStorage.loadConfig();
          state.characters = MossStorage.loadCharacters();
          syncRemoteSettingsUI();
          renderCombos();
          renderCharacterStrip();
          const savedWb = MossStorage.loadWorkbenchState();
          if (savedWb) restoreWorkbench(savedWb);
          await reloadPromptVault();
          await reloadGallery();
          const msg = `已恢复全量备份：${res.lsCount} 项设置 / ${res.promptCount} 条提示词 / ${res.galleryCount} 张画廊图`;
          if (hint) hint.textContent = msg;
          showToast(msg, 3500);
        } catch (err) {
          const msg = '导入全量备份失败：' + ((err && err.message) || err);
          if (hint) hint.textContent = msg;
          showToast(msg, 3200);
        }
      });
    }

    $('btn-export-config').addEventListener('click', async () => {
      try {
        const saved = await saveJsonFileToDevice('moss_mobile_config.json', JSON.stringify(state.config, null, 2));
        showToast('已导出配置 JSON：' + saved.path);
      } catch (err) {
        showToast('导出配置失败：' + ((err && err.message) || err), 3000);
      }
    });
  }

  // ================= Init =================
  async function init() {
    initTheme();
    initInterrogateUI();
    renderPersonaUI();
    bindEvents();
    bindPersonaEvents();
    // 配置读取绝不能阻断后续初始化：画廊 / 角色卡 / 收藏都在这一行之后加载。
    try {
      state.config = await MossStorage.loadConfig();
    } catch (e) {
      console.warn('loadConfig failed, continue with fallback:', e);
      state.config = { remote: {}, default_preset_id: '', presets: [], lora_combos: [] };
    }
    if (state.config.remote && state.config.remote.auto_fallback !== false && state.config.remote.active_mode === 'tunnel') {
      state.config.remote.active_mode = 'lan';
      state.autoSwitchedToTunnel = false;
      MossStorage.saveConfig(state.config);
    }
    state.characters = MossStorage.loadCharacters();
    syncRemoteSettingsUI();

    renderCombos();
    renderCharacterStrip();

    const savedWb = MossStorage.loadWorkbenchState();
    if (savedWb) {
      restoreWorkbench(savedWb);
    } else if (state.config.lora_combos && state.config.lora_combos.length) {
      applyCombo(state.config.lora_combos[0], true);
    } else if (state.config.presets && state.config.presets.length) {
      applyCombo(state.config.presets[0], true);
    } else {
      refreshModelSelects();
      updateAdvSummary();
    }
    updatePromptCount();
    updateMossCount();
    updateUndoButton();

    await reloadPromptVault();
    await reloadGallery();
    await refreshNodeStatus(true);
    await recoverPersistedJobs(true);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        refreshNodeStatus(true);
        recoverPersistedJobs(false);
      }
    });
    state.statusTimer = setInterval(() => refreshNodeStatus(true), 20000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
