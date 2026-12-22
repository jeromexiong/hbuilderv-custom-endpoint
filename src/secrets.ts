import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';

const SAFE_STATE_KEY = /^[A-Za-z0-9._:/-]+$/;

export function readStateValue(dbPath: string, key: string): string | undefined {
  if (!dbPath) return undefined;
  if (!SAFE_STATE_KEY.test(key)) throw new Error('无效的状态键名');
  const escaped = key.replace(/'/g, "''");
  const sql = `SELECT value FROM ItemTable WHERE key='${escaped}';`;
  const out = execFileSync('sqlite3', [dbPath, sql], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  return out || undefined;
}

export function parseVSCodeSecretRow(raw: string): Buffer | undefined {
  try {
    const parsed = JSON.parse(raw) as { type?: unknown; data?: unknown };
    if (parsed && parsed.type === 'Buffer' && Array.isArray(parsed.data)) {
      return Buffer.from(parsed.data as number[]);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function deriveMacKey(masterKey: string): Buffer {
  return crypto.pbkdf2Sync(masterKey, 'saltysalt', 1003, 16, 'sha1');
}

export function decryptBufferWithMacKey(data: Buffer, key: Buffer): string {
  if (data.length <= 3) throw new Error('密文长度无效');
  const iv = Buffer.alloc(16, 0x20);
  const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv);
  const out = Buffer.concat([decipher.update(data.subarray(3)), decipher.final()]);
  return out.toString('utf8');
}

export function getMacSafeStorageKey(): string {
  return execFileSync(
    'security',
    ['find-generic-password', '-w', '-s', 'Code Safe Storage', '-a', 'Code Key'],
    { encoding: 'utf8' },
  ).trim();
}

export function decryptMacVSCodeSecret(
  secretDbPath: string,
  secretKey: string,
  options?: { masterKey?: string },
): string | undefined {
  const normalized = secretKey.startsWith('chat.lm.secret.') ? secretKey : `chat.lm.secret.${secretKey}`;
  const raw = readStateValue(secretDbPath, `secret://${normalized}`);
  const data = raw ? parseVSCodeSecretRow(raw) : undefined;
  if (!data) return undefined;
  const masterKey = options?.masterKey ?? getMacSafeStorageKey();
  return decryptBufferWithMacKey(data, deriveMacKey(masterKey));
}
