(function (global) {
  'use strict';

  // ============================================================
  // MossForge：手机版 Prompt Forge 词库
  // 数据：data/forge/*.json（从猫猫工作台 v1.2.6 promptForgeData.json 分包）
  // 交互：点一下就追加到「生图提示词」，手机上不做多选叠加
  // ============================================================

  var $ = function (id) { return document.getElementById(id); };
  var V = '?v=71';
  var PAGE_SIZE = 120;

  var S = {
    type: 'tags',
    cat: '',
    q: '',
    nsfw: false,
    shown: PAGE_SIZE,
    added: 0,
    data: {},
    busy: {}
  };

  function toast(msg, ms) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.add('hidden'); }, ms || 1600);
  }

  var FILES = {
    tags: 'forge_tags',
    tags_nsfw: 'forge_tags_nsfw',
    chars: 'forge_chars',
    chars_local: 'chars_local',
    presets: 'forge_presets',
    templates: 'forge_templates',
    templates_nsfw: 'forge_templates_nsfw'
  };

  function getJSON(name) {
    if (S.data[name]) return Promise.resolve(S.data[name]);
    if (S.busy[name]) return S.busy[name];
    var file = FILES[name] || name;
    S.busy[name] = fetch('data/forge/' + file + '.json' + V, { cache: 'force-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error(name + ' HTTP ' + r.status);
        return r.json();
      })
      .then(function (j) {
        S.data[name] = j;
        S.busy[name] = null;
        return j;
      })
      .catch(function (e) {
        S.busy[name] = null;
        toast('词库加载失败：' + file + '.json');
        throw e;
      });
    return S.busy[name];
  }

  // ---------- 追加到提示词 ----------
  function targetEl(which) {
    if (which === 'summary') {
      var sum = $('inp-moss-summary');
      if (sum) return sum;
    }
    return $('inp-raw-prompt');
  }

  function alreadyIn(val, tag) {
    var parts = val.toLowerCase().split(/[,\n]/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].trim() === tag.toLowerCase()) return true;
    }
    return false;
  }

  function pushText(text, label, which) {
    var ta = targetEl(which);
    if (!ta) { toast('请先回到「生图」页'); return; }
    var t = String(text || '').trim();
    if (!t) return;
    var cur = ta.value.trim();
    if (!cur) {
      ta.value = t;
    } else if (alreadyIn(cur, t)) {
      toast('已存在：' + (label || t));
      return;
    } else if (which === 'summary') {
      ta.value = cur + '\n' + t;
    } else {
      ta.value = cur.replace(/[,\s]+$/, '') + ', ' + t;
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    S.added++;
    updateTray();
    if (which !== 'summary') autoPeek();
    syncCur(true);
    if (S.type === 'tags') refreshTagMarks();
    toast('已加入：' + (label || t));
  }

  function updateTray() {
    var tray = $('forge-tray');
    if (!tray) return;
    var n = S.added;
    tray.classList.toggle('hidden', n === 0);
    var cnt = $('forge-tray-count');
    if (cnt) cnt.textContent = n;
  }

  // ---------- 列表渲染 ----------
  function tagMatches(row, q) {
    if (!q) return true;
    var en = (row[0] || '').toLowerCase();
    var zh = row[1] || '';
    var py = (row[2] || '').toLowerCase();
    if (en.indexOf(q) >= 0 || zh.indexOf(q) >= 0) return true;
    var segs = py.split('|');
    for (var i = 0; i < segs.length; i++) if (segs[i].indexOf(q) >= 0) return true;
    return false;
  }

  function rank(r, q) {
    var en = (r[0] || '').toLowerCase();
    if (en === q) return 0;
    if (en.indexOf(q) === 0) return 1;
    if (en.indexOf(q) > 0) return 2;
    if ((r[1] || '').indexOf(q) === 0) return 3;
    return 4;
  }

  function nsfwGroupIds() {
    var ids = {};
    if (S.data.tags_nsfw && S.data.tags_nsfw.groups) {
      S.data.tags_nsfw.groups.forEach(function (g) { ids[g.id] = true; });
    }
    return ids;
  }

  function allTags() {
    var out = [];
    if (S.data.tags && S.data.tags.tags) out = out.concat(S.data.tags.tags);
    if (S.nsfw && S.data.tags_nsfw && S.data.tags_nsfw.tags) out = out.concat(S.data.tags_nsfw.tags);
    return out;
  }

  function countBy(items, key) {
    var m = {};
    items.forEach(function (x) {
      var k = x[key] || '未分类';
      m[k] = (m[k] || 0) + 1;
    });
    return m;
  }

  function renderCats() {
    var box = $('forge-cats');
    if (!box) return;
    box.innerHTML = '';
    function addCat(id, label, extraCls) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'forge-cat' + (extraCls ? ' ' + extraCls : '') + (S.cat === id ? ' active' : '');
      b.textContent = label;
      b.onclick = function () { S.cat = id; S.shown = PAGE_SIZE; renderCats(); renderList(); };
      box.appendChild(b);
      return b;
    }

    function sepLine() {
      var sp = document.createElement('span');
      sp.className = 'forge-cat-sep';
      box.appendChild(sp);
    }

    // ---------- 模板：分类按 cat 聚合，NSFW 独立成块 ----------
    if (S.type === 'templates' || S.type === 'presets') {
      var isTpl = S.type === 'templates';
      var core = isTpl
        ? ((S.data.templates && S.data.templates.items) || [])
        : ((S.data.presets && S.data.presets.items) || []);

      if (S.nsfw && isTpl) {
        var nItems = (S.data.templates_nsfw && S.data.templates_nsfw.items) || [];
        addCat('nsfw', 'NSFW 模板 (' + nItems.length + ')', 'nsfw');
        var nc = countBy(nItems, 'cat');
        Object.keys(nc).forEach(function (k) { addCat('nsfw:' + k, k + ' (' + nc[k] + ')', 'nsfw'); });
        if (nItems.length) sepLine();
      }

      addCat('', '全部 (' + core.length + ')');
      var cc = countBy(core, 'cat');
      Object.keys(cc).forEach(function (k) { addCat(k, k + ' (' + cc[k] + ')'); });
      return;
    }

    // ---------- 标签：NSFW 区块置顶 ----------
    if (S.nsfw) {
      var ng = (S.data.tags_nsfw && S.data.tags_nsfw.groups) || [];
      if (ng.length) {
        addCat('nsfw', 'NSFW 全部', 'nsfw');
        ng.forEach(function (g) { addCat(g.id, g.name, 'nsfw'); });
        sepLine();
      }
    }

    addCat('', '全部');
    var groups = (S.data.tags && S.data.tags.groups) || [];
    groups.forEach(function (g) { addCat(g.id, g.name); });
  }

  function renderList() {
    var box = $('forge-list');
    if (!box) return;
    box.innerHTML = '';
    box.classList.toggle('tags-grid', S.type === 'tags');
    var q = S.q.toLowerCase();

    if (S.type === 'tags') {
      var ngids = nsfwGroupIds();
      var rows = allTags().filter(function (r) {
        if (S.cat === 'nsfw') {
          if (!ngids[r[3]]) return false;
        } else if (S.cat) {
          if (r[3] !== S.cat) return false;
        } else {
          if (ngids[r[3]]) return false;
        }
        return tagMatches(r, q);
      });
      if (q) {
        rows.sort(function (a, b) {
          return rank(a, q) - rank(b, q);
        });
      }
      var slice = rows.slice(0, S.shown);
      var pos = posSet();
      slice.forEach(function (r) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'forge-tag' + (pos[r[0].toLowerCase()] ? ' on' : '');
        b.title = r[0] + ' = ' + r[1];
        b.innerHTML = '<span class="forge-tag-en"></span><span class="forge-tag-zh"></span>';
        b.children[0].textContent = r[0];
        b.children[1].textContent = r[1];
        b.onclick = function () { pushText(r[0], r[1]); };
        box.appendChild(b);
      });
      if (rows.length > slice.length) box.appendChild(moreBtn(rows.length - slice.length));
      if (!rows.length) box.appendChild(emptyHint('没匹配的标签，换个词或换分类'));
      return;
    }

    if (S.type === 'chars') {
      var items = (S.data.chars && S.data.chars.items) || [];
      var hit = items.filter(function (it) {
        if (!q) return true;
        var hay = (it[0] + ' ' + it[1] + ' ' + it[2] + ' ' + it[5]).toLowerCase();
        return hay.indexOf(q) >= 0;
      });
      var sl = hit.slice(0, S.shown);
      sl.forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'forge-row';
        b.innerHTML = '<div class="forge-row-main"><div class="forge-row-t"></div><div class="forge-row-s"></div></div><span class="forge-row-go">+</span>';
        b.querySelector('.forge-row-t').textContent = it[1] + '　' + it[0];
        b.querySelector('.forge-row-s').textContent = it[2] + ' · ' + it[4];
        b.onclick = function () { pushText(it[4], it[1]); };
        box.appendChild(b);
      });
      if (hit.length > sl.length) box.appendChild(moreBtn(hit.length - sl.length));
      if (!hit.length) box.appendChild(emptyHint('没匹配的角色'));
      return;
    }

    if (S.type === 'local') {
      var locals = (S.data.chars_local && S.data.chars_local) || [];
      var lhit = locals.filter(function (c) {
        if (!q) return true;
        return (c.name + ' ' + c.trigger).toLowerCase().indexOf(q) >= 0;
      });
      lhit.forEach(function (c) {
        var wrap = document.createElement('div');
        wrap.className = 'forge-row-wrap';
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'forge-row';
        b.innerHTML = '<div class="forge-row-main"><div class="forge-row-t"></div><div class="forge-row-s"></div><div class="forge-chips"></div></div><span class="forge-row-go">+</span>';
        b.querySelector('.forge-row-t').textContent = c.name;
        b.querySelector('.forge-row-s').textContent = c.trigger + (c.noOutfit ? ' · 无默认服装' : '');
        var chips = b.querySelector('.forge-chips');
        (c.chip || []).slice(0, 6).forEach(function (x) {
          var s = document.createElement('span');
          s.className = 'forge-mini';
          s.textContent = x;
          chips.appendChild(s);
        });
        b.onclick = function () { pushText(c.prompt, c.name); };
        var save = document.createElement('button');
        save.type = 'button';
        save.className = 'forge-save';
        save.textContent = '存为角色卡';
        save.onclick = function (ev) {
          ev.stopPropagation();
          saveAsCard(c);
        };
        wrap.appendChild(b);
        wrap.appendChild(save);
        box.appendChild(wrap);
      });
      if (!lhit.length) box.appendChild(emptyHint('没匹配的本地角色'));
      return;
    }

    if (S.type === 'presets') {
      var ps = (S.data.presets && S.data.presets.items) || [];
      var ph = ps.filter(function (p) {
        if (S.cat && (p.cat || '未分类') !== S.cat) return false;
        if (!q) return true;
        return (p.name + ' ' + p.cat + ' ' + (p.tags || '')).toLowerCase().indexOf(q) >= 0;
      });
      var psl = ph.slice(0, S.shown);
      psl.forEach(function (p) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'forge-card';
        b.innerHTML = '<div class="forge-card-h"><span class="forge-card-t"></span><span class="forge-badge"></span></div><div class="forge-card-d"></div>';
        b.querySelector('.forge-card-t').textContent = p.name;
        b.querySelector('.forge-badge').textContent = p.cat;
        b.querySelector('.forge-card-d').textContent = p.desc || (p.tags || '').slice(0, 90);
        b.onclick = function () {
          showResult(p.name, p.tags, 'inp-raw-prompt', p.cat || '预设', null, true);
        };
        box.appendChild(b);
      });
      if (ph.length > psl.length) box.appendChild(moreBtn(ph.length - psl.length));
      if (!ph.length) box.appendChild(emptyHint('没匹配的预设'));
      return;
    }

    if (S.type === 'templates') {
      var ts = [];
      if (S.data.templates && S.data.templates.items) ts = ts.concat(S.data.templates.items);
      if (S.nsfw && S.data.templates_nsfw && S.data.templates_nsfw.items) ts = ts.concat(S.data.templates_nsfw.items);
      var nsfwSet = {};
      if (S.data.templates_nsfw && S.data.templates_nsfw.items) {
        S.data.templates_nsfw.items.forEach(function (x) { nsfwSet[x.id] = true; });
      }
      var th = ts.filter(function (t) {
        var isN = !!nsfwSet[t.id];
        if (S.cat === 'nsfw') {
          if (!isN) return false;
        } else if (S.cat && S.cat.indexOf('nsfw:') === 0) {
          if (!isN || (t.cat || '未分类') !== S.cat.slice(5)) return false;
        } else if (S.cat) {
          if (isN || (t.cat || '未分类') !== S.cat) return false;
        } else if (isN) {
          return false;
        }
        if (!q) return true;
        return (t.name + ' ' + t.cat + ' ' + (t.desc || '')).toLowerCase().indexOf(q) >= 0;
      });
      var tsl = th.slice(0, S.shown);
      tsl.forEach(function (t) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'forge-card';
        b.innerHTML = '<div class="forge-card-h"><span class="forge-card-t"></span><span class="forge-badge"></span></div><div class="forge-card-d"></div>';
        b.querySelector('.forge-card-t').textContent = t.name;
        b.querySelector('.forge-badge').textContent = t.cat + (t.format === 'structured' ? ' · 长文' : '');
        b.querySelector('.forge-card-d').textContent = (t.desc || t.tags || '').slice(0, 110);
        b.onclick = function () {
          var isLong = t.format === 'structured';
          showResult(
            t.name,
            t.tags,
            'inp-raw-prompt',
            (isLong ? '长文模板 ' + (t.ratio || '') + ' · ' : '') + (t.cat || ''),
            isLong ? 'inp-moss-summary' : null,
            true
          );
        };
        box.appendChild(b);
      });
      if (th.length > tsl.length) box.appendChild(moreBtn(th.length - tsl.length));
      if (!th.length) box.appendChild(emptyHint('没匹配的模板'));
      return;
    }
  }

  function moreBtn(rest) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'forge-more';
    b.textContent = '加载更多（还有 ' + rest + ' 条）';
    b.onclick = function () { S.shown += PAGE_SIZE; renderList(); };
    return b;
  }

  function emptyHint(msg) {
    var d = document.createElement('div');
    d.className = 'forge-empty';
    d.textContent = msg;
    return d;
  }

  function saveAsCard(c) {
    var st = global.MossStorage;
    if (!st || !st.loadCharacters || !st.saveCharacters) { toast('存储模块未就绪'); return; }
    var list = st.loadCharacters() || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && (list[i].id === c.id || list[i].name === c.name)) {
        toast('已有同名角色卡：' + c.name);
        return;
      }
    }
    list.unshift({
      id: c.id || ('char_' + Date.now()),
      name: c.name,
      trigger: c.trigger || '',
      prompt: c.prompt,
      created_at: Date.now()
    });
    st.saveCharacters(list);
    toast('已存为角色卡：' + c.name);
    if (global.MOSS_APP_REFRESH_CHARS) global.MOSS_APP_REFRESH_CHARS();
  }

  // ---------- 视图切换 ----------
  function setType(t) {
    S.type = t;
    S.shown = PAGE_SIZE;
    S.cat = '';
    var tabs = document.querySelectorAll('.forge-seg-btn');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', tabs[i].getAttribute('data-ftype') === t);
    }
    var catBox = $('forge-cats');
    if (catBox) catBox.classList.toggle('hidden', !(t === 'tags' || t === 'templates' || t === 'presets'));
    loadFor(t).then(function () { renderCats(); renderList(); });
  }

  function loadFor(t) {
    var chain = Promise.resolve();
    if (t === 'tags') {
      chain = getJSON('tags');
      if (S.nsfw) chain = chain.then(function () { return getJSON('tags_nsfw'); });
    } else if (t === 'chars') {
      chain = getJSON('chars');
    } else if (t === 'local') {
      chain = getJSON('chars_local');
    } else if (t === 'presets') {
      chain = getJSON('presets');
    } else if (t === 'templates') {
      chain = getJSON('templates');
      if (S.nsfw) chain = chain.then(function () { return getJSON('templates_nsfw'); });
    }
    return chain.catch(function () { renderList(); });
  }

  // ---------- 初始化 ----------
  function init() {
    var segBox = $('forge-seg');
    if (segBox && !segBox.dataset.bound) {
      segBox.dataset.bound = '1';
      segBox.addEventListener('click', function (e) {
        var b = e.target.closest('.forge-seg-btn');
        if (b) setType(b.getAttribute('data-ftype'));
      });
    }

    var q = $('forge-q');
    if (q && !q.dataset.bound) {
      q.dataset.bound = '1';
      var timer = null;
      q.addEventListener('input', function () {
        clearTimeout(timer);
        timer = setTimeout(function () {
          S.q = q.value.trim();
          S.shown = PAGE_SIZE;
          renderList();
        }, 120);
      });
    }

    var nsfw = $('forge-nsfw');
    if (nsfw && !nsfw.dataset.bound) {
      nsfw.dataset.bound = '1';
      nsfw.addEventListener('change', function () {
        S.nsfw = !!nsfw.checked;
        S.shown = PAGE_SIZE;
        if (S.nsfw) S.cat = 'nsfw';
        else if (S.cat === 'nsfw' || nsfwGroupIds()[S.cat]) S.cat = '';
        loadFor(S.type).then(function () { renderCats(); renderList(); });
      });
    }

    var go = $('forge-tray-go');
    if (go && !go.dataset.bound) {
      go.dataset.bound = '1';
      go.onclick = function () {
        var tabBtn = document.querySelector('.tab-item[data-tab="create"]');
        if (tabBtn) tabBtn.click();
      };
    }

    var reset = $('forge-tray-reset');
    if (reset && !reset.dataset.bound) {
      reset.dataset.bound = '1';
      reset.onclick = function () { S.added = 0; updateTray(); };
    }

    bindCur();
    bindOps();

    S.type = 'tags';
    loadFor('tags').then(function () { renderCats(); renderList(); });
  }

  function fallbackCopy(txt) {
    var ta = $('forge-result-text');
    if (ta) { ta.removeAttribute('readonly'); ta.select(); }
    try {
      document.execCommand('copy');
      toast('已复制');
    } catch (e) {
      toast('复制失败，请手动长按选择');
    }
    if (ta) ta.setAttribute('readonly', 'readonly');
  }

  // 点标签后自动展开预览，让用户立刻看到文本框内容
  function autoPeek() {
    var ta = $('forge-cur-text');
    var pre = $('forge-cur-pre');
    var tog = $('forge-cur-toggle');
    if (!ta) return;
    if (ta.classList.contains('hidden')) {
      ta.classList.remove('hidden');
      if (pre) pre.classList.add('hidden');
      if (tog) tog.textContent = '收起';
    }
    syncCur();
    if (ta) ta.scrollTop = ta.scrollHeight;
  }

  // 只改 class，不重建 DOM，滚动位置不动。
  function refreshTagMarks() {
    var pos = posSet();
    var box = $('forge-list');
    if (!box) return;
    var nodes = box.querySelectorAll('.forge-tag');
    for (var i = 0; i < nodes.length; i++) {
      var en = nodes[i].children[0];
      if (en) nodes[i].classList.toggle('on', !!pos[en.textContent.toLowerCase()]);
    }
  }

  // ---------- 已选标签判定 ----------
  function posSet() {
    var raw = $('inp-raw-prompt');
    var m = {};
    if (!raw) return m;
    raw.value.split(/[,\n]/).forEach(function (x) {
      var t = x.trim().toLowerCase();
      if (t) m[t] = true;
    });
    return m;
  }

  // ---------- 当前提示词实时预览 ----------
  function syncCur(flash) {
    var raw = $('inp-raw-prompt');
    var pre = $('forge-cur-pre');
    var ta = $('forge-cur-text');
    var cnt = $('forge-cur-count');
    var box = $('forge-cur');
    if (!raw) return;
    var v = raw.value || '';
    if (cnt) cnt.textContent = v.length + ' 字';
    if (pre) {
      var t = v.trim();
      pre.textContent = t ? (t.length > 80 ? t.slice(0, 80) + '…' : t) : '还没有内容，点下面的标签加入';
      pre.classList.toggle('empty', !t);
    }
    if (ta && !ta.classList.contains('hidden') && ta.value !== v) ta.value = v;
    if (flash && box) {
      box.classList.remove('flash');
      void box.offsetWidth;
      box.classList.add('flash');
    }
  }

  function bindCur() {
    var tog = $('forge-cur-toggle');
    var pre = $('forge-cur-pre');
    var ta = $('forge-cur-text');
    if (tog && !tog.dataset.bound) {
      tog.dataset.bound = '1';
      tog.onclick = function () {
        var open = ta.classList.contains('hidden');
        ta.classList.toggle('hidden', !open);
        pre.classList.toggle('hidden', open);
        tog.textContent = open ? '收起' : '展开';
        syncCur();
        if (open) ta.focus();
      };
    }
    if (ta && !ta.dataset.bound) {
      ta.dataset.bound = '1';
      var tm = null;
      ta.addEventListener('input', function () {
        var raw = $('inp-raw-prompt');
        if (raw) {
          raw.value = ta.value;
          raw.dispatchEvent(new Event('input', { bubbles: true }));
        }
        clearTimeout(tm);
        tm = setTimeout(function () { syncCur(); refreshTagMarks(); }, 120);
      });
    }
  }

    // ---------- 结果面板 ----------
  var RESULT_TARGET = null;
  var RESULT_ALT = null;

  function showResult(title, text, targetId, note, altTargetId, asTemplate) {
    var box = $('forge-result');
    var ta = $('forge-result-text');
    var ti = $('forge-result-title');
    var apply = $('forge-result-apply');
    var alt = $('forge-result-alt');
    if (!box || !ta) return;
    RESULT_TARGET = targetId || null;
    RESULT_ALT = altTargetId || null;
    if (ti) ti.textContent = title + (note ? ' · ' + note : '');
    ta.value = text;
    if (apply) apply.textContent = RESULT_TARGET === 'inp-negative' ? '再填负向框'
      : RESULT_TARGET === 'inp-moss-summary' ? '再填 MOSS 描述框'
      : RESULT_TARGET === 'inp-raw-prompt' ? '再填提示词框'
      : '复制到剪贴板';
    if (alt) {
      alt.classList.toggle('hidden', !RESULT_ALT);
      alt.textContent = RESULT_ALT === 'inp-moss-summary' ? '填入 MOSS 描述框'
        : RESULT_ALT === 'inp-raw-prompt' ? '填入提示词框' : '填入备用框';
    }
    var ap = $('forge-result-append');
    var rp = $('forge-result-replace');
    if (ap) ap.classList.toggle('hidden', !asTemplate);
    if (rp) rp.classList.toggle('hidden', !asTemplate);
    if (apply) apply.classList.toggle('hidden', !!asTemplate);
    box.classList.remove('hidden');
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function hideResult() {
    var box = $('forge-result');
    if (box) box.classList.add('hidden');
  }

    // ---------- 转成自然语言 / 智能推负向 ----------
  function catIndexOf() {
    var ops = global.MossForgeOps;
    if (!ops) return null;
    var arr = (S.data.tags && S.data.tags.tags) || [];
    if (!arr.length) return null;
    if (!S._catIdx) S._catIdx = ops.buildCatIndex(arr);
    return S._catIdx;
  }

  function bindOps() {
    var nat = $('forge-op-natural');
    if (nat && !nat.dataset.bound) {
      nat.dataset.bound = '1';
      nat.onclick = function () {
        var ops = global.MossForgeOps;
        if (!ops) { toast('规则模块未加载'); return; }
        var raw = $('inp-raw-prompt');
        var sum = $('inp-moss-summary');
        var pos = raw ? raw.value.trim() : '';
        if (!pos) { toast('提示词是空的，先加几条标签'); return; }
        var out = ops.naturalCaption(pos, catIndexOf(), 'general');
        if (!out) { toast('转换失败'); return; }
        if (sum) {
          sum.value = out;
          sum.dispatchEvent(new Event('input', { bubbles: true }));
          showResult('自然语言草稿', out, 'inp-moss-summary', '已写入 MOSS 描述框');
        } else {
          raw.value = out;
          showResult('自然语言草稿', out, 'inp-raw-prompt', '已替换提示词');
        }
      };
    }

    var close = $('forge-result-close');
    if (close && !close.dataset.bound) {
      close.dataset.bound = '1';
      close.onclick = hideResult;
    }

    var copyBtn = $('forge-result-copy');
    if (copyBtn && !copyBtn.dataset.bound) {
      copyBtn.dataset.bound = '1';
      copyBtn.onclick = function () {
        var ta = $('forge-result-text');
        var txt = ta ? ta.value : '';
        if (!txt) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () { toast('已复制'); }, function () { fallbackCopy(txt); });
        } else {
          fallbackCopy(txt);
        }
      };
    }

    function applyTo(id) {
      var ta = $('forge-result-text');
      var txt = ta ? ta.value : '';
      if (!txt) return;
      var el = id ? $(id) : null;
      if (el) {
        el.value = txt;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        toast('已填入' + (id === 'inp-negative' ? '负向框' : id === 'inp-moss-summary' ? ' MOSS 描述框' : '提示词框'));
      } else {
        fallbackCopy(txt);
      }
    }

    var appendBtn = $('forge-result-append');
    if (appendBtn && !appendBtn.dataset.bound) {
      appendBtn.dataset.bound = '1';
      appendBtn.onclick = function () {
        var ta = $('forge-result-text');
        var txt = ta ? ta.value : '';
        if (!txt) return;
        pushText(txt, '模板内容');
      };
    }

    var replaceBtn = $('forge-result-replace');
    if (replaceBtn && !replaceBtn.dataset.bound) {
      replaceBtn.dataset.bound = '1';
      replaceBtn.onclick = function () {
        var ta = $('forge-result-text');
        var txt = ta ? ta.value : '';
        if (!txt) return;
        var raw = $('inp-raw-prompt');
        if (!raw) return;
        raw.value = txt;
        raw.dispatchEvent(new Event('input', { bubbles: true }));
        syncCur(true);
        refreshTagMarks();
        toast('已全部替换（' + txt.length + ' 字）');
      };
    }

    var applyBtn = $('forge-result-apply');
    if (applyBtn && !applyBtn.dataset.bound) {
      applyBtn.dataset.bound = '1';
      applyBtn.onclick = function () { applyTo(RESULT_TARGET); };
    }

    var altBtn = $('forge-result-alt');
    if (altBtn && !altBtn.dataset.bound) {
      altBtn.dataset.bound = '1';
      altBtn.onclick = function () {
        // 换成替换：先清空再填，避免叠加两遍长文
        var el = RESULT_ALT ? $(RESULT_ALT) : null;
        if (el) el.value = '';
        applyTo(RESULT_ALT);
      };
    }

    var neg = $('forge-op-neg');
    if (neg && !neg.dataset.bound) {
      neg.dataset.bound = '1';
      neg.onclick = function (e) {
        var ops = global.MossForgeOps;
        if (!ops) { toast('规则模块未加载'); return; }
        var raw = $('inp-raw-prompt');
        var negBox = $('inp-negative');
        var pos = raw ? raw.value.trim() : '';
        if (!pos) { toast('提示词是空的，先加几条标签'); return; }
        var out = ops.smartNegative(pos, catIndexOf(), !!(e && e.shiftKey));
        if (!out) { toast('没推导出负向词'); return; }
        if (negBox) {
          negBox.value = out;
          negBox.dispatchEvent(new Event('input', { bubbles: true }));
          showResult('智能推负向', out, 'inp-negative', '' + out.split(',').length + ' 条，已写入负向框');
        } else {
          showResult('智能推负向', out, null, '共 ' + out.split(',').length + ' 条');
        }
      };
    }
  }

  function onShow() {
    if (!S.data.tags && !S.busy.tags) init();
    syncCur();
  }

  global.MossForge = { init: init, onShow: onShow, pushText: pushText };
})(window);
