(function (global) {
  'use strict';

  const STORAGE_KEY = 'moss_mobile_theme_v1';

  const PRESETS = [
    {
      id: 'endfield',
      short: '终末',
      name: '终末黑黄 · 工业原色',
      desc: 'MOSS Studio 经典炭黑荧光黄工业界面',
      defaultMode: 'dark',
      swatch: '#f5d90a',
      sliceBg: '#20242c',
      sliceText: '#f5d90a',
      sliceDot: '#f5d90a',
      sliceBgDark: '#1b1e25',
      sliceTextDark: '#f5d90a',
      sliceDotDark: '#f5d90a'
    },
    {
      id: 'nebula',
      short: '星云',
      name: '星云紫 · 鎏金圣像',
      desc: '柔雾薰衣草与靛紫鎏金的高雅氛围',
      defaultMode: 'light',
      swatch: '#7c5cff',
      sliceBg: '#ede7fb',
      sliceText: '#5f3dc4',
      sliceDot: '#6d4aff',
      sliceBgDark: '#1c1a2e',
      sliceTextDark: '#b9a5ff',
      sliceDotDark: '#9d7bff'
    },
    {
      id: 'prism',
      short: '棱镜',
      name: '棱镜蓝 · 谷歌本系',
      desc: '清爽通透的冰蓝白与纯净科技蓝',
      defaultMode: 'light',
      swatch: '#1a73e8',
      sliceBg: '#e6f1fe',
      sliceText: '#1558b0',
      sliceDot: '#1a73e8',
      sliceBgDark: '#151f2e',
      sliceTextDark: '#7db4ff',
      sliceDotDark: '#4d9bff'
    },
    {
      id: 'kanagawa',
      short: '浪涌',
      name: '神奈川 · 浪涌和纸',
      desc: '浮世绘宣纸米白与深邃靛青墨蓝',
      defaultMode: 'light',
      swatch: '#264666',
      sliceBg: '#ebe5d6',
      sliceText: '#1e3a5f',
      sliceDot: '#264666',
      sliceBgDark: '#1a212c',
      sliceTextDark: '#9db8d8',
      sliceDotDark: '#5b7fa6'
    },
    {
      id: 'bauhaus',
      short: '包豪斯',
      name: '包豪斯 · 几何红黄',
      desc: '现代主义硬边线条与几何朱红砂纸',
      defaultMode: 'light',
      swatch: '#d63626',
      sliceBg: '#f3df9e',
      sliceText: '#1d1d1f',
      sliceDot: '#d63626',
      sliceBgDark: '#282420',
      sliceTextDark: '#f0d28a',
      sliceDotDark: '#e0483a'
    }
  ];

  function getPreset(id) {
    return PRESETS.find(p => p.id === id) || PRESETS.find(p => p.id === 'nebula');
  }

  function loadTheme() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id) {
          const preset = getPreset(parsed.id);
          const mode = (parsed.mode === 'light' || parsed.mode === 'dark') ? parsed.mode : preset.defaultMode;
          return { id: preset.id, mode };
        }
      }
    } catch (_) {
      // ignore storage errors
    }
    return { id: 'nebula', mode: getPreset('nebula').defaultMode };
  }

  function saveTheme(id, mode) {
    const preset = getPreset(id);
    const validMode = (mode === 'light' || mode === 'dark') ? mode : preset.defaultMode;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ id: preset.id, mode: validMode }));
    } catch (_) {
      // ignore quota errors
    }
    return { id: preset.id, mode: validMode };
  }

  function applyTheme(id, mode, persist) {
    const preset = getPreset(id);
    const validMode = (mode === 'light' || mode === 'dark') ? mode : preset.defaultMode;
    const root = document.documentElement;
    root.dataset.theme = preset.id;
    root.dataset.mode = validMode;

    if (persist) {
      saveTheme(preset.id, validMode);
    }

    // Update mobile address bar / status bar meta theme-color
    requestAnimationFrame(() => {
      try {
        const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta && bg) meta.setAttribute('content', bg);
      } catch (_) {
        // ignore
      }
    });

    return { id: preset.id, mode: validMode, preset };
  }

  function nextPreset(currentId) {
    const idx = PRESETS.findIndex(p => p.id === currentId);
    const nextIdx = idx >= 0 ? (idx + 1) % PRESETS.length : 0;
    return PRESETS[nextIdx];
  }

  function prevPreset(currentId) {
    const idx = PRESETS.findIndex(p => p.id === currentId);
    const prevIdx = idx >= 0 ? (idx - 1 + PRESETS.length) % PRESETS.length : 0;
    return PRESETS[prevIdx];
  }

  function polarToCartesian(cx, cy, r, angleDeg) {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return {
      x: cx + r * Math.cos(rad),
      y: cy + r * Math.sin(rad)
    };
  }

  function sectorPath(cx, cy, rInner, rOuter, startAngle, endAngle) {
    const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
    const p2 = polarToCartesian(cx, cy, rOuter, endAngle);
    const p3 = polarToCartesian(cx, cy, rInner, endAngle);
    const p4 = polarToCartesian(cx, cy, rInner, startAngle);
    const largeArc = endAngle - startAngle <= 180 ? 0 : 1;
    return [
      `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
      `A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
      `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
      `A ${rInner} ${rInner} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
      'Z'
    ].join(' ');
  }

  function renderThemeWheel(containerEl, currentId, onSelect) {
    if (!containerEl) return;
    const count = PRESETS.length;
    const step = 360 / count;
    const activeIdx = Math.max(0, PRESETS.findIndex(p => p.id === currentId));
    const cx = 115;
    const cy = 115;
    const rOuter = 110;
    const rInner = 42;

    let rotor = containerEl.querySelector('.theme-wheel-rotor');
    if (!rotor) {
      containerEl.innerHTML = '';
      rotor = document.createElement('div');
      rotor.className = 'theme-wheel-rotor';

      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 230 230');
      svg.setAttribute('class', 'theme-wheel-svg');

      PRESETS.forEach((p, idx) => {
        const midAngle = idx * step;
        const startA = midAngle - step / 2;
        const endA = midAngle + step / 2;

        const g = document.createElementNS(ns, 'g');
        g.setAttribute('class', 'wheel-sector');
        g.dataset.themeId = p.id;
        g.style.cursor = 'pointer';

        const path = document.createElementNS(ns, 'path');
        path.setAttribute('d', sectorPath(cx, cy, rInner, rOuter, startA, endA));
        path.setAttribute('fill', p.sliceBg);
        path.setAttribute('stroke', 'rgba(128,128,128,0.28)');
        path.setAttribute('stroke-width', '1.4');
        g.appendChild(path);

        const dotPos = polarToCartesian(cx, cy, 94, midAngle);
        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', dotPos.x.toFixed(2));
        dot.setAttribute('cy', dotPos.y.toFixed(2));
        dot.setAttribute('r', '4');
        dot.setAttribute('fill', p.sliceDot);
        g.appendChild(dot);

        const txtPos = polarToCartesian(cx, cy, 69, midAngle);
        const txt = document.createElementNS(ns, 'text');
        txt.setAttribute('x', txtPos.x.toFixed(2));
        txt.setAttribute('y', txtPos.y.toFixed(2));
        txt.setAttribute('fill', p.sliceText);
        txt.setAttribute('font-size', p.short.length > 4 ? '11' : '12.5');
        txt.setAttribute('font-weight', '700');
        txt.setAttribute('text-anchor', 'middle');
        txt.setAttribute('dominant-baseline', 'central');
        txt.setAttribute('transform', `rotate(${midAngle} ${txtPos.x.toFixed(2)} ${txtPos.y.toFixed(2)})`);
        txt.textContent = p.short;
        g.appendChild(txt);

        g.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (typeof onSelect === 'function') onSelect(p);
        });
        svg.appendChild(g);
      });

      rotor.appendChild(svg);
      containerEl.appendChild(rotor);

      // Wheel scroll support
      if (!containerEl.dataset.wheelBound) {
        containerEl.dataset.wheelBound = '1';
        let wheelLock = 0;
        containerEl.addEventListener('wheel', (e) => {
          e.preventDefault();
          const now = Date.now();
          if (now - wheelLock < 180) return;
          wheelLock = now;
          const cur = containerEl.dataset.currentId || PRESETS[0].id;
          const target = e.deltaY > 0 ? nextPreset(cur) : prevPreset(cur);
          if (typeof onSelect === 'function') onSelect(target);
        }, { passive: false });
      }
    }

    const isDark = (document.documentElement.getAttribute('data-mode') || 'dark') === 'dark';
    Array.from(rotor.querySelectorAll('.wheel-sector')).forEach(g => {
      const p = PRESETS.find(x => x.id === g.dataset.themeId);
      if (!p) return;
      const pathEl = g.querySelector('path');
      const dotEl = g.querySelector('circle');
      const txtEl = g.querySelector('text');
      if (pathEl) pathEl.setAttribute('fill', isDark ? (p.sliceBgDark || p.sliceBg) : p.sliceBg);
      if (dotEl) dotEl.setAttribute('fill', isDark ? (p.sliceDotDark || p.sliceDot) : p.sliceDot);
      if (txtEl) txtEl.setAttribute('fill', isDark ? (p.sliceTextDark || p.sliceText) : p.sliceText);
    });

    containerEl.dataset.currentId = currentId;
    const deg = -activeIdx * step;
    rotor.style.transform = `rotate(${deg}deg)`;

    Array.from(rotor.querySelectorAll('.wheel-sector')).forEach(el => {
      el.classList.toggle('active', el.dataset.themeId === currentId);
    });
  }

  global.MossThemes = {
    PRESETS,
    getPreset,
    loadTheme,
    saveTheme,
    applyTheme,
    nextPreset,
    prevPreset,
    renderThemeWheel
  };
})(window);
