import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { validateGroupInput } = require('../dist/validation.js');

function validGroup(overrides = {}) {
  return {
    name: ' mimo-tp ',
    apiType: 'chat-completions',
    baseUrl: 'https://example.com/v1',
    models: [
      {
        id: 'mimo-v2.6-flash',
        name: 'Mimo Flash',
        url: 'https://example.com/v1',
        maxInputTokens: 1024000,
        maxOutputTokens: 128000,
        vision: true,
        toolCalling: true,
        thinking: true,
      },
    ],
    ...overrides,
  };
}

test('valid group passes and trims values', () => {
  const res = validateGroupInput(validGroup());
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.name, 'mimo-tp');
    assert.equal(res.value.models[0].id, 'mimo-v2.6-flash');
    assert.equal(res.value.apiType, 'chat-completions');
    assert.ok(res.value.id);
  }
});

test('invalid apiType rejected', () => {
  const res = validateGroupInput(validGroup({ apiType: 'responses' }));
  assert.equal(res.ok, false);
});

test('empty name rejected', () => {
  const res = validateGroupInput(validGroup({ name: '   ' }));
  assert.equal(res.ok, false);
});

test('invalid url rejected', () => {
  const res = validateGroupInput(validGroup({ baseUrl: 'ftp://example.com' }));
  assert.equal(res.ok, false);
});

test('empty models rejected', () => {
  const res = validateGroupInput(validGroup({ models: [] }));
  assert.equal(res.ok, false);
});

test('duplicate model id rejected', () => {
  const g = validGroup();
  g.models.push({ ...g.models[0] });
  const res = validateGroupInput(g);
  assert.equal(res.ok, false);
});

test('boolean strings coerced', () => {
  const g = validGroup();
  g.models[0].vision = 'false';
  g.models[0].thinking = 'true';
  const res = validateGroupInput(g);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.models[0].vision, false);
    assert.equal(res.value.models[0].thinking, true);
  }
});
