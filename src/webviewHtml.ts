import * as fs from 'node:fs';
import * as path from 'node:path';

function loadTemplate(): string {
  const candidates = [
    path.join(__dirname, '..', 'media', 'panel.html'),
    path.join(__dirname, 'media', 'panel.html'),
  ];
  for (const file of candidates) {
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src \${cspSource}; script-src 'nonce-\${nonce}';">
<link rel="stylesheet" href="\${styleUri}"><title>自定义模型</title></head>
<body><div id="app"></div><script nonce="\${nonce}" src="\${scriptUri}"></script></body></html>`;
}

export function renderHtml(
  nonce: string,
  cspSource: string,
  scriptUri: string,
  styleUri: string,
): string {
  return loadTemplate()
    .replace(/\$\{nonce\}/g, nonce)
    .replace(/\$\{cspSource\}/g, cspSource)
    .replace(/\$\{scriptUri\}/g, scriptUri)
    .replace(/\$\{styleUri\}/g, styleUri);
}
