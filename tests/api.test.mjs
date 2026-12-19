import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startWuhan } from '../server.mjs';
import { locatedDistrict } from '../src/geo.mjs';

let app, base, dataDir;
const TOKEN_A = 'visitor_token_abcdefgh_0001';
const TOKEN_B = 'visitor_token_abcdefgh_0002';

before(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wuhan-map-test-'));
  app = await startWuhan({ port: 0, host: '127.0.0.1', dataDir, quiet: true });
  base = `http://127.0.0.1:${app.port}`;
});
after(async () => { await app?.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });

async function post(route, body) {
  const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let data = null; try { data = await response.json(); } catch { /* ignore */ }
  return { status: response.status, data };
}
function sseReader(token) {
  const controller = new AbortController();
  const events = []; const waiters = [];
  async function pump() {
    const response = await fetch(`${base}/api/events?token=${token}`, { signal: controller.signal });
    assert.equal(response.status, 200); assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true }); let i;
        while ((i = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, i); buffer = buffer.slice(i + 2); let type = 'message'; const data = [];
          for (const line of frame.split('\n')) { if (line.startsWith('event:')) type = line.slice(6).trim(); if (line.startsWith('data:')) data.push(line.slice(5).trim()); }
          if (!data.length) continue; const event = { type, data: JSON.parse(data.join('\n')) };
          const wi = waiters.findIndex((w) => w.type === type && w.predicate(event.data));
          if (wi >= 0) { const [w] = waiters.splice(wi, 1); clearTimeout(w.timer); w.resolve(event.data); } else events.push(event);
        }
      }
    } catch (error) { if (error.name !== 'AbortError') throw error; }
  }
  const ready = pump();
  function next(type, predicate = () => true, timeout = 4000) {
    const i = events.findIndex((e) => e.type === type && predicate(e.data));
    if (i >= 0) return Promise.resolve(events.splice(i, 1)[0].data);
    return new Promise((resolve, reject) => {
      const waiter = { type, predicate, resolve }; waiters.push(waiter);
      waiter.timer = setTimeout(() => { const k = waiters.indexOf(waiter); if (k >= 0) waiters.splice(k, 1); reject(new Error(`SSE timeout: ${type}`)); }, timeout);
    });
  }
  return { next, close: () => { controller.abort(); return ready.catch(() => {}); } };
}

test('健康检查、静态资源、武汉边界与示例邻居', async () => {
  const health = await fetch(base + '/api/health').then((r) => r.json());
  assert.equal(health.ok, true); assert.equal(health.region, '武汉市'); assert.equal(health.pins, 41); assert.equal(health.bounds.minLat < 30, true);
  const home = await fetch(base + '/'); assert.equal(home.status, 200); const html = await home.text();
  assert.match(html, /落脚/); assert.match(html, /id="map"/); assert.match(html, /leaflet\.js/);
  assert.match(home.headers.get('content-security-policy'), /is\.autonavi\.com/);
  for (const file of ['/js/app.js', '/css/style.css', '/vendor/leaflet/leaflet.js', '/assets/avatars/tao.svg', '/data/wuhan-districts.json']) { const r = await fetch(base + file); assert.equal(r.status, 200, file); }
  const state = await fetch(base + '/api/state').then((r) => r.json());
  assert.equal(state.pins.length, 41); assert.equal(state.pins.every((p) => p.isDemo), true); assert.equal(state.meId, null);
  const districts = new Set(state.pins.map((p) => p.district)); assert.equal(districts.size, 13);
  for (const pin of state.pins) { assert.equal(locatedDistrict(pin.lat, pin.lng), pin.district); assert.equal('token' in pin, false); }
  assert.equal((await fetch(base + '/api/nope')).status, 404);
});

test('限定武汉：市域外、非法字段和未授权标识都拒绝', async () => {
  const good = { token: TOKEN_A, name: '测试落脚', avatar: 'tao', bio: '在黄鹤楼看江', lat: 30.544, lng: 114.304 };
  const outside = await post('/api/pins', { ...good, lat: 30.6, lng: 113.6 });
  assert.equal(outside.status, 400); assert.match(outside.data.error, /武汉/);
  assert.equal((await post('/api/pins', { ...good, name: '   ' })).status, 400);
  assert.equal((await post('/api/pins', { ...good, bio: '字'.repeat(31) })).status, 400);
  assert.equal((await post('/api/pins', { ...good, avatar: '<svg>' })).status, 400);
  assert.equal((await post('/api/pins', { ...good, token: 'short' })).status, 400);
  assert.equal((await post('/api/pins', { ...good, lat: 'abc' })).status, 400);
  assert.equal((await fetch(base + '/api/state').then((r) => r.json())).pins.length, 41);
});

test('真实访客新增加入、改名片、搬家、持久化与收起', async () => {
  const create = await post('/api/pins', { token: TOKEN_A, name: '首落者', avatar: 'xiong', bio: '先到黄鹤楼打个卡', lat: 30.544, lng: 114.304 });
  assert.equal(create.status, 200); assert.equal(create.data.pin.district, '武昌区'); assert.equal(create.data.pin.isDemo, false); assert.match(create.data.pin.id, /^p_/);
  const id = create.data.pin.id;
  const stateWithMe = await fetch(base + '/api/state?token=' + TOKEN_A).then((r) => r.json());
  assert.equal(stateWithMe.meId, id); assert.equal(stateWithMe.pins.length, 42);
  const update = await post('/api/pins', { token: TOKEN_A, name: '江城的风', avatar: 'peng', bio: '搬到东湖边', lat: 30.565, lng: 114.376 });
  assert.equal(update.status, 200); assert.equal(update.data.pin.id, id); assert.equal(update.data.pin.district, '武昌区'); assert.equal(update.data.pin.name, '江城的风'); assert.equal(update.data.pin.avatar, 'peng');
  const raw = fs.readFileSync(path.join(dataDir, 'wuhan.json'), 'utf8'); const db = JSON.parse(raw);
  assert.equal(db.pins.length, 42); assert.equal(db.pins.find((p) => p.id === id).lng, 114.376);
  const bad = await post('/api/pins', { token: TOKEN_A, name: '江城的风', avatar: 'peng', bio: '越界', lat: 29.5, lng: 114.3 }); assert.equal(bad.status, 400);
  const removed = await post('/api/pins/remove', { token: TOKEN_A }); assert.equal(removed.status, 200);
  assert.equal((await fetch(base + '/api/state').then((r) => r.json())).pins.length, 41);
  assert.equal((await post('/api/pins/remove', { token: TOKEN_A })).status, 404);
});

test('SSE：第二个访客实时看到新增、搬家与移除', async () => {
  const probe = sseReader(TOKEN_B); const hello = await probe.next('hello');
  assert.equal(hello.pins.length, 41); assert.equal(hello.online, 1);
  const created = await post('/api/pins', { token: TOKEN_A, name: '邻居甲', avatar: 'miao', bio: '出现在你的地图上', lat: 30.566, lng: 114.277 });
  const seen = await probe.next('pin:upsert', (d) => d.pin.id === created.data.pin.id);
  assert.equal(seen.pin.district, '硚口区'); assert.equal(seen.pin.name, '邻居甲');
  await post('/api/pins', { token: TOKEN_A, name: '邻居甲', avatar: 'miao', bio: '我搬到汉阳了', lat: 30.549, lng: 114.266 });
  const moved = await probe.next('pin:upsert', (d) => d.pin.id === created.data.pin.id && d.pin.district === '汉阳区');
  assert.equal(moved.pin.bio, '我搬到汉阳了');
  await post('/api/pins/remove', { token: TOKEN_A });
  const gone = await probe.next('pin:remove', (d) => d.id === created.data.pin.id); assert.equal(gone.id, created.data.pin.id);
  await probe.close();
});
