import { createServer } from 'node:http';
import { readFile, stat, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, extname, resolve, sep } from 'node:path';
import { createAmap, ApiError } from './amap.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.loadEnvFile(resolve(ROOT, '.env'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('无法读取项目根目录的 .env');
  }
}
const PUBLIC = resolve(ROOT, 'public');
const HOST = process.env.HOST?.trim() || '127.0.0.1';
const PORT = Number(process.env.PORT || 18387);
const KEY = process.env.AMAP_WEB_KEY?.trim() || '';
const ORIGIN = process.env.PUBLIC_ORIGIN?.trim() || `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
const DAILY = Math.max(1, Number(process.env.AMAP_DAILY_LIMIT || 1000));
const QPS = Math.min(10, Math.max(0.2, Number(process.env.AMAP_QPS || 2)));
const amap = createAmap({ key: KEY, dailyLimit: Number.isFinite(DAILY) ? DAILY : 1000, qps: Number.isFinite(QPS) ? QPS : 2 });
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.ico': 'image/x-icon', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.mjs': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json'
};
function send(res, status, body, type = 'application/json; charset=utf-8') {
  const text = Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options':'nosniff', 'referrer-policy':'strict-origin-when-cross-origin', 'x-frame-options':'SAMEORIGIN' });
  res.end(text);
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (process.env.PUBLIC_ORIGIN && host !== new URL(ORIGIN).host) return false;
  if (HOST === '127.0.0.1' && !['localhost', '127.0.0.1'].includes(host?.split(':')[0]) && host !== new URL(ORIGIN).host) return false;
  return !origin || origin === (process.env.PUBLIC_ORIGIN ? new URL(ORIGIN).origin : 'http://' + host);
}
async function serveFile(pathname, res) {
  let name;
  try { name = decodeURIComponent(pathname === '/' ? '/index.html' : pathname); } catch { return false; }
  if (!name.startsWith('/') || name.includes('\0') || name.includes('..') || name.split('/').some(part => part.startsWith('.'))) return false;
  if (name.includes('\\') || name.includes(':') || !Object.hasOwn(mime, extname(name))) return false;
  if ((process.env.NODE_ENV === 'production' || HOST !== '127.0.0.1' || process.env.PUBLIC_ORIGIN) && name.toLowerCase().endsWith('/local.js')) return false;
  const path = await realpath(resolve(PUBLIC, '.' + name)).catch(() => null);
  if (!path || !path.startsWith(PUBLIC + sep) || !Object.hasOwn(mime, extname(path))) return false;
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return false;
  send(res, 200, await readFile(path), mime[extname(path)] || 'application/octet-stream');
  return true;
}
const app = async (req, res) => {
  try {
    if (req.method !== 'GET' || !sameOrigin(req)) return send(res, 403, { error: '禁止的请求来源。' });
    const url = new URL(req.url, ORIGIN);
    if (url.pathname === '/api/status') return send(res, 200, { enabled: Boolean(KEY) });
    if (['/api/walk','/api/search','/api/base','/api/nearby'].includes(url.pathname)) {
      const site = req.headers['sec-fetch-site'];
      if (req.headers['x-walk-app'] !== '1' || (site && site !== 'same-origin')) return send(res, 403, { error: '缺少同源应用请求标记。' });
      const result = await amap(url.pathname.slice(5), url.searchParams);
      if (url.pathname === '/api/base') return send(res, 200, result.body, result.type);
      return send(res, 200, result);
    }
    if (await serveFile(url.pathname, res)) return;
    return send(res, 404, { error: '未找到该地址。' });
  } catch (error) {
    if (error instanceof ApiError) return send(res, error.status, { error: error.message });
    return send(res, 500, { error: '服务内部错误。' });
  }
};
const server = createServer(app);
server.on('clientError', (_, socket) => socket.destroy());
if (process.argv[1] === fileURLToPath(import.meta.url)) server.listen(PORT, HOST, () => console.log(`四季漫步服务已启动 http://${HOST}:${PORT}`));
export { app, server };
