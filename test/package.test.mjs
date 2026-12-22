import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

test('package manifest has required contribution points', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'hbuilderv-custom-endpoint');
  assert.equal(pkg.publisher, 'local');
  assert.equal(pkg.main, './dist/extension.js');
  assert.ok(pkg.contributes.viewsContainers.activitybar.some(c => c.id === 'customEndpoints'));
  assert.ok(pkg.contributes.views.customEndpoints.some(v => v.id === 'customEndpoints.view' && v.type === 'webview'));
  for (const cmd of ['customEndpoints.refresh', 'customEndpoints.importVSCode', 'customEndpoints.addGroup']) {
    assert.ok(pkg.contributes.commands.some(c => c.command === cmd));
  }
  assert.ok(fs.existsSync(path.join(root, 'media', 'icon.svg')));
  assert.ok(fs.existsSync(path.join(root, 'README.md')));
});

test('dist extension is bundled after compile', () => {
  assert.ok(fs.existsSync(path.join(root, 'dist', 'extension.js')));
});
