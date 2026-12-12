(function (global) {
  'use strict';

  // ============================================================
  // MossForgeOps — 「转成自然语言」/「智能推负向」
  // 逻辑移植自 neko-workbench src/core/promptForgeEngine.ts
  //   buildMossNaturalCaption() / generateSmartNegative()
  // 规则数据由 data/forge/neg_rules.js 提供（window.MOSS_FORGE_NEG）
  // ============================================================

  function normTag(s) {
    return String(s || '').trim().toLowerCase().replace(/_/g, ' ');
  }

  // tagsData: [[en, zh, pinyin, groupId], ...]
  function buildCatIndex(tagsData) {
    var m = new Map();
    (tagsData || []).forEach(function (r) {
      if (r && r[0]) m.set(normTag(r[0]), r[3] || 'extra');
    });
    return m;
  }

  function splitTokens(text) {
    return String(text || '')
      .split(/[,，\n]+/)
      .map(function (s) {
        return s.replace(/^\(([^:()]+):[\d.]+\)$/, '$1').trim();
      })
      .filter(Boolean);
  }

  // ---------- 智能推负向 ----------
  function smartNegative(positiveText, catIndex, full) {
    var D = global.MOSS_FORGE_NEG;
    if (!D) return '';

    var rawTokens = splitTokens(positiveText);
    var posSet = new Set(rawTokens.map(normTag));
    var nsfwPos = posSet.has('nsfw') || posSet.has('explicit') || posSet.has('sensitive');
    var lowerAll = String(positiveText || '').toLowerCase();

    var dropSet = new Set();
    (D.STYLE_GUARDS || []).forEach(function (g) {
      if (g && g.when && g.when.test(lowerAll)) {
        (g.drop || []).forEach(function (d) { dropSet.add(normTag(d)); });
      }
    });

    var negSet = new Set();
    var added = [];
    function add(term) {
      var k = normTag(term);
      if (!k || posSet.has(k) || negSet.has(k) || dropSet.has(k)) return;
      if (nsfwPos && /^(nsfw|explicit|sensitive|safe|questionable|general)$/i.test(k)) return;
      negSet.add(k);
      added.push(String(term).trim());
    }

    (D.NEG_CORE || []).forEach(add);

    if (catIndex) {
      var seenCats = new Set();
      rawTokens.forEach(function (tok) {
        var cid = catIndex.get(normTag(tok));
        if (!cid || seenCats.has(cid)) return;
        seenCats.add(cid);
        ((D.NEG_BY_CAT && D.NEG_BY_CAT[cid]) || []).forEach(add);
      });
    }

    (D.NEG_RULES || []).forEach(function (pair) {
      var triggers = pair[0] || [];
      var opposes = pair[1] || [];
      for (var i = 0; i < triggers.length; i++) {
        if (posSet.has(normTag(triggers[i]))) {
          opposes.forEach(add);
          break;
        }
      }
    });

    if (full) (D.NEG_EXTRA || []).forEach(add);

    return added.join(', ');
  }

  // ---------- 转成自然语言 ----------
  var PRE = {
    general: 'A detailed anime illustration of ',
    character: 'An anime character reference sheet of ',
    film: 'A cinematic anime film still of ',
    poster: 'An anime poster illustration of ',
    info: 'A clean infographic illustration of '
  };

  function naturalCaption(tagText, catIndex, templateId) {
    var tags = splitTokens(tagText);
    if (!tags.length) return '';

    var grouped = {};
    tags.forEach(function (t) {
      var cid = (catIndex && catIndex.get(normTag(t))) || 'extra';
      (grouped[cid] = grouped[cid] || []).push(t);
    });
    function take() {
      var out = [];
      for (var i = 0; i < arguments.length; i++) {
        var k = arguments[i];
        if (grouped[k]) out = out.concat(grouped[k]);
      }
      return out;
    }

    var base = take('base');
    var who = base.indexOf('1girl') >= 0
      ? 'a girl'
      : base.indexOf('1boy') >= 0
        ? 'a boy'
        : base.indexOf('2girls') >= 0
          ? 'two girls'
          : base.indexOf('2boys') >= 0
            ? 'two boys'
            : 'a character';

    var attrs = take('hair').concat(take('face'), take('body'));
    var cloth = take('clothing', 'accessory');
    var expr = take('expression');
    var pose = take('pose');
    var props = take('props');
    var scene = take('environment');
    var weather = take('weather');
    var light = take('lighting');
    var cam = take('camera', 'composition');
    var style = take('style', 'moss', 'text', 'extra').filter(function (x) {
      return !/^(score_|masterpiece|best quality|highres|absurdres|sensitive|nsfw|explicit|safe|rating)/i.test(x);
    });

    var tid = PRE[templateId] ? templateId : 'general';
    var out = PRE[tid] + who;
    if (attrs.length) out += ' with ' + attrs.join(', ');

    var parts = [];
    function push(arr, pre) {
      if (arr && arr.length) parts.push((pre || '') + arr.join(', '));
    }
    push(cloth, 'wearing ');
    push(expr);
    push(pose);
    push(props, 'holding ');
    push(scene, 'in ');
    push(weather);
    push(light);
    push(cam);
    push(style, 'in the style of ');

    if (parts.length) out += ', ' + parts.join(', ');
    if (tid === 'poster') out += ', with clean negative space for the headline';
    if (tid === 'character') out += ', plain white background';
    if (tid === 'info') out += ', flat vector style with clear section separators';

    out = out.replace(/\s+/g, ' ').trim();
    if (!/[.!?]$/.test(out)) out += '.';
    return out;
  }

  global.MossForgeOps = {
    normTag: normTag,
    buildCatIndex: buildCatIndex,
    smartNegative: smartNegative,
    naturalCaption: naturalCaption
  };
})(window);
