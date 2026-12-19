#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { locatedDistrict, WUHAN_BOUNDS, WUHAN_CENTER } from './src/geo.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const AVATARS = ['tao', 'che', 'miao', 'mian', 'xiong', 'peng'];
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data: blob: https://*.is.autonavi.com; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'self'; form-action 'self'";

// 首批展示用的示例邻居。isDemo=true，界面会明确标注；真实访客的落脚点由 POST /api/pins 写入。
const SEEDS = [
  ['过早搭子','tao','在粮道街认真过早',30.5456,114.3218], ['东湖等日落','mian','在东湖边等一场晚风',30.5650,114.3760], ['樱花邮差','miao','在樱花大道寄一张明信片',30.5410,114.3620],
  ['汉街散步家','xiong','在楚河汉街慢慢走',30.5580,114.3420], ['昙华林画手','peng','在昙华林给旧墙画小猫',30.5550,114.3230], ['黄鹤楼看云','che','在黄鹤楼数江上的船',30.5440,114.3040],
  ['沙湖跑者','tao','绕沙湖跑完第五公里',30.5660,114.3420], ['南湖晚风','xiong','在南湖边背完一页书',30.5170,114.3530], ['光谷夜归人','che','在光谷广场等一班地铁',30.5060,114.3990],
  ['绿道追风','miao','在东湖绿道追晚霞',30.5520,114.3930], ['青山江滩','peng','在青山江滩看货轮',30.6342,114.3970], ['武昌站接站','mian','在武昌站接一位老朋友',30.5280,114.3160],
  ['轮渡打卡','tao','在中华路码头等一班轮渡',30.5560,114.3020], ['南湖读书人','xiong','在图书馆靠窗的位置',30.4860,114.3370], ['汉正街挑年货','miao','在汉正街挑一份武汉年味',30.5660,114.2770],
  ['汉阳造看展','che','在汉阳造看一场小展',30.5480,114.2560], ['龟山望江','mian','在龟山看长江大桥',30.5600,114.2850], ['晴川听钟','peng','在晴川阁听江风',30.5680,114.2890],
  ['数罗汉的人','xiong','在归元寺认真数罗汉',30.5500,114.2680], ['王家湾干饭王','tao','在王家湾找一碗热干面',30.5230,114.2020], ['琴台知音','miao','在古琴台等一位听众',30.5550,114.2650],
  ['四新散步','mian','在四新的公园里迷路',30.5150,114.2350],
  ['江汉关喝茶','mian','在江汉关喝一杯茉莉花茶',30.5830,114.2910], ['江汉路走走','tao','在江汉路从街头走到街尾',30.5840,114.2870], ['黎黄陂路咖啡','che','在黎黄陂路门口晒太阳',30.5910,114.2970],
  ['天地听歌','peng','在武汉天地听街角演出',30.6040,114.3060], ['中山公园喂鸽','xiong','在中山公园喂鸽子',30.5820,114.2690], ['吉庆街夜猫','miao','在吉庆街等夜色降临',30.5880,114.2920],
  ['解放公园观鸟','peng','在解放公园看白鹭',30.5980,114.3060], ['刚到汉口站','che','刚到汉口站，你好武汉',30.6180,114.2550], ['古德寺许愿','mian','在古德寺许个小小的愿',30.6230,114.3030],
  ['园博园摄影师','tao','在园博园拍一张全家福',30.6420,114.2200], ['西北湖夜跑','xiong','在西北湖夜跑五公里',30.5890,114.2720], ['金银湖风筝','tao','在金银湖畔放风筝',30.6540,114.2140],
  ['武汉客厅书虫','che','在武汉客厅翻一本书',30.6350,114.2370],
  ['木兰草原','mian','在黄陂草原上吹一会儿风',30.8740,114.3740], ['汤逊湖骑行','miao','在汤逊湖边骑单车',30.3490,114.3140], ['东西湖摘葡萄','tao','在东西湖摘一串夏黑',30.6225,114.1425],
  ['汉南甜玉米','xiong','在汉南买一根甜玉米',30.3096,114.0812], ['蔡甸藕汤','che','在蔡甸喝一碗排骨藕汤',30.5822,114.0293], ['问津书院','peng','在新洲问津书院晒太阳',30.8420,114.8020]
];

class Store {
  constructor(dataDir, residents = true) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'wuhan.json');
    this.db = { version: 1, pins: [] };
    if (fs.existsSync(this.file)) {
      try { this.db = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.db = { version: 1, pins: [] }; }
    }
    if (!Array.isArray(this.db.pins)) this.db.pins = [];
    if (residents && !this.db.pins.length) {
      const now = Date.now();
      this.db.pins = SEEDS.map(([name, avatar, bio, lat, lng], i) => {
        const district = locatedDistrict(lat, lng);
        if (!district) throw new Error(`示例点位不在武汉范围内：${name} ${lat},${lng}`);
        return { id: `demo_${i + 1}`, token: null, name, avatar, bio, lat, lng, district, isDemo: true, createdAt: new Date(now - (SEEDS.length - i) * 3600_000).toISOString(), updatedAt: new Date(now - (SEEDS.length - i) * 3600_000).toISOString() };
      });
      this.save();
    }
  }
  save() { fs.writeFileSync(this.file, JSON.stringify(this.db, null, 2), 'utf8'); }
  publicPin(p) { return { id: p.id, name: p.name, avatar: p.avatar, bio: p.bio, lat: p.lat, lng: p.lng, district: p.district, isDemo: Boolean(p.isDemo), updatedAt: p.updatedAt }; }
  pins(token) {
    return { app: '落脚 · 武汉', tagline: '在真实的地图上，留一枚自己的小脚印。', version: '0.1.0', center: WUHAN_CENTER, bounds: WUHAN_BOUNDS, pins: this.db.pins.map((p) => this.publicPin(p)), meId: token ? (this.db.pins.find((p) => p.token === token)?.id || null) : null };
  }
  upsert(token, data) {
    const now = new Date().toISOString();
    let pin = this.db.pins.find((p) => p.token === token);
    if (pin) Object.assign(pin, data, { updatedAt: now });
    else { pin = { id: `p_${crypto.randomBytes(5).toString('hex')}`, token, ...data, isDemo: false, createdAt: now, updatedAt: now }; this.db.pins.push(pin); }
    this.save();
    return pin;
  }
  remove(token) { const before = this.db.pins.length; this.db.pins = this.db.pins.filter((p) => p.token !== token); if (this.db.pins.length !== before) { this.save(); return true; } return false; }
}

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const json = (res, status, data, headers = {}) => { const body = JSON.stringify(data); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', ...headers }); res.end(body); };
async function body(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, '请使用 JSON 提交');
  let data = ''; for await (const chunk of req) { data += chunk; if (data.length > 16384) throw new HttpError(413, '提交内容太长啦'); }
  try { const value = JSON.parse(data || '{}'); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value; } catch { throw new HttpError(400, '请求内容不是有效的 JSON'); }
}
const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const len = (s) => [...s].length;
function validatePin(input) {
  const token = String(input.token || '');
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) throw new HttpError(400, '访客标识不正确');
  const name = clean(input.name), bio = clean(input.bio), avatar = String(input.avatar || 'tao');
  if (len(name) < 1 || len(name) > 12) throw new HttpError(400, '称呼需要 1–12 个字');
  if (len(bio) > 30) throw new HttpError(400, '此刻状态最多 30 个字');
  if (!AVATARS.includes(avatar)) throw new HttpError(400, '没有这个 Q 版分身');
  const lat = Number(input.lat), lng = Number(input.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new HttpError(400, '请选择地图上的位置');
  const district = locatedDistrict(lat, lng);
  if (!district) throw new HttpError(400, '这一步跨出武汉啦，请落在武汉市行政区内');
  return { name, bio, avatar, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, district };
}
function staticPath(pathname) {
  let decoded; try { decoded = decodeURIComponent(pathname); } catch { return null; }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  if (!rel || rel.includes('\0') || rel.split(/[\\/]/).some((part) => part.startsWith('.'))) return null;
  const file = path.resolve(PUBLIC, rel); return file.startsWith(path.resolve(PUBLIC) + path.sep) ? file : null;
}

export async function startWuhan({ port = 4320, host = '0.0.0.0', dataDir = path.join(ROOT, 'data'), residents = true, quiet = false } = {}) {
  const store = new Store(dataDir, residents);
  const clients = new Set();
  function send(client, event, data) { if (client.res.writableEnded) return; client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
  function broadcast(event, data) { for (const client of clients) send(client, event, data); }
  function onlineCount() { return new Set([...clients].map((c) => c.token || c.id)).size; }
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost'); const pathname = url.pathname;
    try {
      if (pathname === '/api/health') return json(res, 200, { ok: true, app: '落脚 · 武汉', region: '武汉市', pins: store.db.pins.length, online: onlineCount(), center: WUHAN_CENTER, bounds: WUHAN_BOUNDS });
      if (pathname === '/api/state' && req.method === 'GET') return json(res, 200, { ok: true, ...store.pins(url.searchParams.get('token')), online: onlineCount() });
      if (pathname === '/api/events' && req.method === 'GET') {
        const token = url.searchParams.get('token') || null;
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        const client = { id: crypto.randomUUID(), token, res }; clients.add(client);
        send(client, 'hello', { ...store.pins(token), online: onlineCount() }); broadcast('online', { online: onlineCount() });
        const ping = setInterval(() => res.write(': keepalive\n\n'), 20000); ping.unref?.();
        req.on('close', () => { clearInterval(ping); clients.delete(client); broadcast('online', { online: onlineCount() }); });
        return;
      }
      if (pathname === '/api/pins' && req.method === 'POST') {
        const input = await body(req); const data = validatePin(input); const pin = store.upsert(input.token, data); const pub = store.publicPin(pin); broadcast('pin:upsert', { pin: pub, online: onlineCount() }); return json(res, 200, { ok: true, pin: pub, meId: pin.id });
      }
      if (pathname === '/api/pins/remove' && req.method === 'POST') {
        const input = await body(req); const token = String(input.token || ''); const pin = store.db.pins.find((p) => p.token === token && token);
        if (!pin) throw new HttpError(404, '没有找到你的落脚点'); store.remove(token); broadcast('pin:remove', { id: pin.id }); return json(res, 200, { ok: true });
      }
      if (pathname.startsWith('/api/')) throw new HttpError(404, '没有这个接口');
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '不支持这个请求');
      const full = staticPath(pathname); if (!full) throw new HttpError(404, '没有这个文件');
      let stat; try { stat = await fs.promises.stat(full); } catch { throw new HttpError(404, '没有这个文件'); }
      if (!stat.isFile()) throw new HttpError(404, '没有这个文件');
      const ext = path.extname(full).toLowerCase(); const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=0, must-revalidate', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (ext === '.html') headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers); if (req.method === 'HEAD') return res.end(); fs.createReadStream(full).pipe(res); return;
    } catch (error) {
      if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
      const status = error.status || 500; if (status === 500) console.error('[server]', error);
      json(res, status, { error: status === 500 ? '服务器打了个盹，请稍后再试' : error.message });
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const address = server.address();
  const url = `http://localhost:${address.port}`;
  return { server, store, url, port: address.port, close: () => new Promise((resolve) => { for (const c of clients) try { c.res.end(); } catch { /* ignore */ } server.close(resolve); }) };
}

function parseArgs(argv) {
  const opts = {};
  if (process.env.PORT) opts.port = Number(process.env.PORT);
  if (process.env.HOST) opts.host = process.env.HOST;
  if (process.env.WUHAN_DATA_DIR) opts.dataDir = path.resolve(process.env.WUHAN_DATA_DIR);
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a === '--port') opts.port = Number(argv[++i]); else if (a === '--host') opts.host = argv[++i]; else if (a === '--data-dir') opts.dataDir = path.resolve(argv[++i]); else if (a === '--no-residents') opts.residents = false; else if (a === '--quiet') opts.quiet = true; }
  return opts;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const app = await startWuhan(opts);
  if (!opts.quiet) console.log(`\n  ◈ 落脚 · 武汉 已经铺开地图\n  ➜ 本机打开：${app.url}\n  ➜ 地图底座：点击地图，放下自己的标记\n  ➜ 数据目录：${opts.dataDir || path.join(ROOT, 'data')}\n`);
  const stop = async () => { await app.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
