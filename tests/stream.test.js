const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadInterrogate() {
  const code = fs.readFileSync(path.join(ROOT, 'src/js/interrogate.js'), 'utf8');
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    AbortController,
    TextDecoder,
    TextEncoder,
    setTimeout,
    clearTimeout
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'src/js/interrogate.js' });
  return sandbox.MossInterrogate;
}

function sseChunk(content, finish) {
  return 'data: ' + JSON.stringify({ choices: [{ delta: { content }, finish_reason: finish || null }] }) + '\n\n';
}

function sseResponse(lines) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: {
      getReader() {
        return {
          read() {
            if (i >= lines.length) return Promise.resolve({ done: true, value: undefined });
            return Promise.resolve({ done: false, value: enc.encode(lines[i++]) });
          }
        };
      }
    }
  };
}

test('streamChatCompletion stops at maxContinue=2 and hands back the partial text', async () => {
  const api = loadInterrogate();
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    const round = body.messages.filter((m) => m.role === 'assistant').length;
    return sseResponse([sseChunk('段' + (round + 1)), sseChunk('', 'length')]);
  };
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl });
  assert.equal(calls, 3, '初次 + 2 次续写，第三次 length 后必须收手，不能无限续');
  assert.equal(r.continuations, 2);
  assert.equal(r.text, '段1段2段3');
  assert.equal(r.partialText, '段1段2段3', '未闭合时已收内容也要交出去，不能丢');
  assert.equal(r.interrupted, true);
  assert.equal(r.finishReason, 'length');
});

test('streamChatCompletion echoes generated text on continuation and keeps it when that call fails', async () => {
  const api = loadInterrogate();
  let calls = 0;
  let echoed = null;
  const fetchImpl = async (url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    const assists = body.messages.filter((m) => m.role === 'assistant');
    if (assists.length === 0) return sseResponse([sseChunk('{"reply":"只有前半'), sseChunk('', 'length')]);
    echoed = assists[0].content;
    throw new Error('network down');
  };
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl });
  assert.equal(calls, 2);
  assert.equal(echoed, '{"reply":"只有前半', '续写请求必须把已生成正文作为 assistant 历史带回去');
  assert.equal(r.text, '{"reply":"只有前半');
  assert.equal(r.interrupted, true);
  assert.equal(r.continuations, 1);
});

test('streamChatCompletion parses a normal SSE stream and reports stop', async () => {
  const api = loadInterrogate();
  const fetchImpl = async () => sseResponse([sseChunk('你好'), sseChunk('，世界'), sseChunk('', 'stop'), 'data: [DONE]\n\n']);
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl });
  assert.equal(r.text, '你好，世界');
  assert.equal(r.finishReason, 'stop');
  assert.equal(r.interrupted, false);
  assert.equal(r.streamed, true);
  assert.equal(r.continuations, 0);
});

test('streamChatCompletion falls back to a plain JSON body when the server ignores stream', async () => {
  const api = loadInterrogate();
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify({ choices: [{ message: { content: '整包回退OK' }, finish_reason: 'stop' }] })
  });
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl });
  assert.equal(r.text, '整包回退OK');
  assert.equal(r.streamed, false);
  assert.equal(r.interrupted, false);
});

test('streamChatCompletion auto-continues once after finish_reason=length and stitches the halves', async () => {
  const api = loadInterrogate();
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls++;
    const body = JSON.parse(init.body);
    const isContinue = body.messages.some((m) => m.role === 'assistant');
    if (!isContinue) return sseResponse([sseChunk('{"reply":"前半'), sseChunk('', 'length')]);
    return sseResponse([sseChunk('段"}'), sseChunk('', 'stop'), 'data: [DONE]\n\n']);
  };
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl });
  assert.equal(calls, 2);
  assert.equal(r.continuations, 1);
  assert.equal(r.text, '{"reply":"前半段"}');
  assert.equal(r.finishReason, 'stop');
  assert.equal(r.interrupted, false);
});

test('streamChatCompletion keeps partialText when the stream breaks mid-way', async () => {
  const api = loadInterrogate();
  const enc = new TextEncoder();
  let i = 0;
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader() {
        return {
          read() {
            if (i === 0) {
              i++;
              return Promise.resolve({ done: false, value: enc.encode(sseChunk('半截内容')) });
            }
            return Promise.reject(new Error('socket hang up'));
          }
        };
      }
    }
  });
  const r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl, maxContinue: 0 });
  assert.equal(r.text, '半截内容');
  assert.equal(r.partialText, '半截内容');
  assert.equal(r.interrupted, true);
});

test('streamChatCompletion does not continue on content_filter or a plain JSON without finish_reason', async () => {
  const api = loadInterrogate();
  let calls = 0;
  const filterFetch = async () => {
    calls++;
    return sseResponse([sseChunk('被拦了'), sseChunk('', 'content_filter')]);
  };
  let r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl: filterFetch });
  assert.equal(calls, 1);
  assert.equal(r.interrupted, false);
  assert.equal(r.text, '被拦了');

  calls = 0;
  const plainFetch = async () => {
    calls++;
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      text: async () => JSON.stringify({ choices: [{ message: { content: '没有 finish_reason 的整包' } }] })
    };
  };
  r = await api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl: plainFetch });
  assert.equal(calls, 1);
  assert.equal(r.interrupted, false);
  assert.equal(r.text, '没有 finish_reason 的整包');
});

test('streamChatCompletion surfaces an in-stream error object instead of treating it as empty content', async () => {
  const api = loadInterrogate();
  const fetchImpl = async () => sseResponse(['data: ' + JSON.stringify({ error: { message: 'quota exceeded' } }) + '\n\n']);
  await assert.rejects(
    () => api.streamChatCompletion('/x', {}, { messages: [{ role: 'user', content: 'hi' }] }, { fetchImpl }),
    /流内报错.*quota exceeded/
  );
});
