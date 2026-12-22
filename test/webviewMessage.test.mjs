import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseWebviewMessage } = require('../dist/webviewMessage.js');
const { renderHtml } = require('../dist/webviewHtml.js');

test('parses valid messages', () => {
  for (const type of ['ready', 'refresh', 'importVSCode']) {
    const res = parseWebviewMessage({ type });
    assert.equal(res.ok, true);
    assert.equal(res.message.type, type);
  }
  const save = parseWebviewMessage({ type: 'saveGroup', group: { name: 'g', models: [] }, apiKey: 'k' });
  assert.equal(save.ok, true);
  const del = parseWebviewMessage({ type: 'deleteGroup', groupId: 'g1' });
  assert.equal(del.ok, true);
  const act = parseWebviewMessage({ type: 'activateModel', groupId: 'g1', modelId: 'm1' });
  assert.equal(act.ok, true);
});

test('rejects malformed messages', () => {
  assert.equal(parseWebviewMessage(null).ok, false);
  assert.equal(parseWebviewMessage([]).ok, false);
  assert.equal(parseWebviewMessage('x').ok, false);
  assert.equal(parseWebviewMessage({ type: 'unknown' }).ok, false);
  assert.equal(parseWebviewMessage({ type: 'deleteGroup', groupId: '../etc' }).ok, false);
  assert.equal(parseWebviewMessage({ type: 'activateModel', groupId: 'g1' }).ok, false);
  assert.equal(parseWebviewMessage({ type: 'saveGroup', group: 'x' }).ok, false);
});

test('renderHtml includes nonce CSP and script/style uris', () => {
  const html = renderHtml('abc123', 'vscode-resource:', 'file:///main.js', 'file:///style.css');
  assert.ok(html.includes("script-src 'nonce-abc123'"));
  assert.ok(html.includes('file:///main.js'));
  assert.ok(html.includes('file:///style.css'));
  assert.equal(html.includes('chat.lm.secret'), false);
});
