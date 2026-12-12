const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadBrowserScript(relPath, extraGlobals = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout,
    Capacitor: { isNativePlatform: () => true },
    ...extraGlobals
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: relPath });
  return sandbox;
}

test('MossComfy.normalizeUrl trims spaces and trailing slashes', () => {
  const ctx = loadBrowserScript('src/js/comfy.js');
  assert.equal(ctx.MossComfy.normalizeUrl('  http://192.168.1.100:8188///  '), 'http://192.168.1.100:8188');
  assert.equal(ctx.MossComfy.normalizeUrl(''), 'http://192.168.1.100:8188');
});

test('MossComfy.safeParseJson handles valid JSON, empty body, and HTML error pages', () => {
  const ctx = loadBrowserScript('src/js/comfy.js');
  assert.equal(JSON.stringify(ctx.MossComfy.safeParseJson('{"ok":true}', '测试')), JSON.stringify({ ok: true }));
  assert.throws(() => ctx.MossComfy.safeParseJson('   ', 'GET /history'), /返回空内容/);
  assert.throws(() => ctx.MossComfy.safeParseJson('<html>502 Bad Gateway</html>', '上传图片'), /非 JSON 内容.*502 Bad Gateway/);
});

test('MossComfy.buildPositivePrompt isolates MOSS mode from raw_prompt', () => {
  const ctx = loadBrowserScript('src/js/comfy.js');
  const emptyMoss = ctx.MossComfy.buildPositivePrompt({
    prompt_mode: 'moss',
    raw_prompt: 'stale raw text',
    moss_summary: '',
    moss_items: [],
    moss_suffix: '@wetgloss'
  });
  assert.equal(emptyMoss, '');

  const validMoss = ctx.MossComfy.buildPositivePrompt({
    prompt_mode: 'moss',
    raw_prompt: 'should be ignored',
    moss_summary: 'rainy night alley',
    moss_items: [{ label: 'character', bbox: [-300, -200, 300, 200], caption: 'silver hair' }],
    moss_suffix: '@wetgloss'
  });
  assert.match(validMoss, /rainy night alley/);
  assert.match(validMoss, /@wetgloss$/);
  assert.doesNotMatch(validMoss, /should be ignored/);
});

test('MossComfy.waitForTextResult fails fast on HTTP 401/403/404', async () => {
  let calls = 0;
  const ctx = loadBrowserScript('src/js/comfy.js', {
    setTimeout: (fn) => { fn(); return 0; },
    fetch: async () => {
      calls += 1;
      return { ok: false, status: 403, text: async () => 'Forbidden' };
    }
  });
  await assert.rejects(
    () => ctx.MossComfy.waitForTextResult('http://127.0.0.1:8188', 'pid-1'),
    /HTTP 403/
  );
  assert.equal(calls, 1);
});

test('MossComfy.waitForTextResult aborts after consecutive network/parse errors', async () => {
  let calls = 0;
  const ctx = loadBrowserScript('src/js/comfy.js', {
    setTimeout: (fn) => { fn(); return 0; },
    fetch: async () => {
      calls += 1;
      return { ok: true, status: 200, text: async () => '<html>gateway error</html>' };
    }
  });
  await assert.rejects(
    () => ctx.MossComfy.waitForTextResult('http://127.0.0.1:8188', 'pid-2'),
    /轮询反推连续失败 8 次/
  );
  assert.equal(calls, 8);
});

test('MossComfy.waitForResult fails fast on HTTP 404 and respects cancellation', async () => {
  let calls = 0;
  const ctx = loadBrowserScript('src/js/comfy.js', {
    setTimeout: (fn) => { fn(); return 0; },
    fetch: async () => {
      calls += 1;
      return { ok: false, status: 404, text: async () => 'Not Found' };
    }
  });
  await assert.rejects(
    () => ctx.MossComfy.waitForResult('http://127.0.0.1:8188', 'pid-3'),
    /HTTP 404/
  );
  assert.equal(calls, 1);

  await assert.rejects(
    () => ctx.MossComfy.waitForResult('http://127.0.0.1:8188', 'pid-4', null, () => true),
    (err) => err && err.cancelled === true
  );
});

test('MossPngParser.tryParseMossPrompt parses valid MOSS bbox JSON and ignores plain text', () => {
  const ctx = loadBrowserScript('src/js/png_parser.js');
  const sample = JSON.stringify({
    summary: { canvas: 'single', caption: '室内双人构图' },
    items: [{ label: 'girl1', bbox: [100, 120, 800, 480], caption: 'silver hair' }]
  }) + ', masterpiece';
  const parsed = ctx.MossPngParser.tryParseMossPrompt(sample);
  assert.ok(parsed);
  assert.equal(parsed.summary, '室内双人构图');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.suffix, 'masterpiece');
  assert.equal(ctx.MossPngParser.tryParseMossPrompt('1girl, solo, blue sky'), null);
});

test('MossComfy.classifyBaseModel supports default and custom rules', () => {
  const ctx = loadBrowserScript('src/js/comfy.js');
  assert.equal(ctx.MossComfy.classifyBaseModel('anima-aesthetic-v1.1.safetensors'), 'anima');
  assert.equal(ctx.MossComfy.classifyBaseModel('moss_image_sft_int8_convrot.safetensors'), 'moss');
  assert.equal(ctx.MossComfy.classifyBaseModel('illustriousXL_v2.safetensors'), 'sdxl');
  assert.equal(ctx.MossComfy.classifyBaseModel('krea2_turbo_fp8.safetensors', [{ family: 'krea2', match: '^krea2' }]), 'krea2');
});

test('MossComfy.parseComfy400Error and waitForResult format Neko-style node errors and handle WS progress', async () => {
  const ctx1 = loadBrowserScript('src/js/comfy.js');
  const err400 = ctx1.MossComfy.parseComfy400Error(400, JSON.stringify({
    error: { message: 'Prompt outputs failed validation' },
    node_errors: {
      '12': { class_type: 'CLIPLoader', errors: [{ message: 'Value not in list', details: 'lumina2' }] }
    }
  }));
  assert.match(err400, /\[节点 #12 CLIPLoader\] Value not in list: lumina2/);
  assert.equal(ctx1.MossComfy.buildWsUrl('https://comfy.example.com/', 'cid 1'), 'wss://comfy.example.com/ws?clientId=cid%201');

  const progressEvents = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      FakeWS.last = this;
    }
    close() {}
  }
  let pollCalls = 0;
  const ctx2 = loadBrowserScript('src/js/comfy.js', {
    WebSocket: FakeWS,
    Capacitor: { isNativePlatform: () => true },
    setTimeout: (fn) => { fn(); return 0; },
    fetch: async () => {
      pollCalls += 1;
      if (pollCalls === 1 && FakeWS.last && FakeWS.last.onmessage) {
        FakeWS.last.onmessage({
          data: JSON.stringify({ type: 'progress', data: { prompt_id: 'p-ws', node: '8', value: 4, max: 8 } })
        });
        return { ok: true, status: 200, text: async () => JSON.stringify({}) };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          'p-ws': {
            status: { completed: true, status_str: 'success' },
            outputs: { '9': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } }
          }
        })
      };
    }
  });
  const res = await ctx2.MossComfy.waitForResult('http://192.168.1.100:8188', 'p-ws', null, null, {
    clientId: 'cid-test',
    onProgress: (p) => progressEvents.push(p)
  });
  assert.equal(res.images.length, 1);
  assert.equal(progressEvents[0].value, 4);
  assert.equal(progressEvents[0].max, 8);
  assert.equal(progressEvents[0].percent, 50);

  const chk = await ctx2.MossComfy.checkPromptOnce('http://192.168.1.100:8188', 'p-ws');
  assert.equal(chk.status, 'done');
  assert.equal(chk.images[0].filename, 'out.png');
});

test('MossStorage recipe share/import and active job persistence round-trip', () => {
  const store = new Map();
  const mockLocalStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    get length() { return store.size; },
    key: (i) => Array.from(store.keys())[i] || null
  };
  const ctx = loadBrowserScript('src/js/storage.js', { localStorage: mockLocalStorage });

  const recipe = ctx.MossStorage.buildShareableRecipe({
    name: '测试配方',
    unet_name: 'anima-aesthetic-v1.1.safetensors',
    steps: 8,
    cfg: 1.0,
    loras: [{ name: 'style_a.safetensors', strength_model: 0.6, strength_clip: 0, enabled: true }]
  });
  assert.equal(recipe.schema, 'moss-recipe/1');
  assert.equal(recipe.family, 'anima');
  const parsed = ctx.MossStorage.parseShareableRecipe(JSON.stringify(recipe));
  assert.equal(parsed.pipeline, 'anima');
  assert.equal(parsed.loras[0].strength_clip, 0);

  ctx.MossStorage.saveActiveJobs([{ id: 'j1', promptId: 'pid-99', baseUrl: 'http://192.168.1.100:8188', title: '896x1184' }]);
  const jobs = ctx.MossStorage.loadActiveJobs();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].promptId, 'pid-99');
});
