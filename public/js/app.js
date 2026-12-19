/* 落脚 · 武汉 —— 地图底座：真实武汉地图、手动落脚、标记同步。没有聊天/回复/触碰。 */
const AVATARS = [
  { id: 'tao', name: '桃桃' }, { id: 'che', name: '阿澈' }, { id: 'miao', name: '橘座' },
  { id: 'mian', name: '绵绵' }, { id: 'xiong', name: '团子' }, { id: 'peng', name: '波波' }
];
const AVATAR_IDS = new Set(AVATARS.map((a) => a.id));
const STORAGE_KEY = 'wuhan_footprint_token_v1';
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = {
  pins: new Map(), markers: new Map(), meId: null, token: null, geo: null,
  mode: null, selectedId: null, pending: null, formAvatar: 'tao', online: 0, es: null,
  tileErrors: 0, toastTimer: null, busy: false
};
let map = null;
let tileLayer = null;
let toastTimer = null;

const dom = {
  map: $('#map'), loading: $('#loading'), onlineCount: $('#onlineCount'), modeHint: $('#modeHint'), modeText: $('#modeText'),
  meCard: $('#meCard'), meEmpty: $('#meEmpty'), meFilled: $('#meFilled'), btnStart: $('#btnStart'), meAvatar: $('#meAvatar'), meName: $('#meName'), meBio: $('#meBio'), meDistrict: $('#meDistrict'), meDemoBadge: $('#meDemoBadge'),
  btnMove: $('#btnMove'), btnEdit: $('#btnEdit'), btnRemove: $('#btnRemove'),
  pinCard: $('#pinCard'), pinCardClose: $('#pinCardClose'), cardAvatar: $('#cardAvatar'), cardName: $('#cardName'), cardBadge: $('#cardBadge'), cardDistrict: $('#cardDistrict'), cardBio: $('#cardBio'), cardDemoNote: $('#cardDemoNote'), cardTime: $('#cardTime'),
  toast: $('#toast'), modal: $('#identityModal'), modalClose: $('#modalClose'), modalCancel: $('#modalCancel'), modalTitle: $('#modalTitle'), modalSubtitle: $('#modalSubtitle'), modalSubmit: $('#modalSubmit'), identityForm: $('#identityForm'), pickedDistrict: $('#pickedDistrict'), avatarPicker: $('#avatarPicker'), nameInput: $('#nameInput'), bioInput: $('#bioInput'), nameCount: $('#nameCount'), bioCount: $('#bioCount'), formError: $('#formError'),
  btnFit: $('#btnFit'), btnZoomIn: $('#btnZoomIn'), btnZoomOut: $('#btnZoomOut')
};

function avatarSrc(id) { return `/assets/avatars/${AVATAR_IDS.has(id) ? id : 'tao'}.svg`; }
function toast(message, kind = 'info') {
  dom.toast.textContent = message;
  dom.toast.className = `toast is-visible${kind === 'error' ? ' is-error' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 3200);
}
async function api(url, options = {}) {
  const opts = { ...options, headers: { ...(options.headers || {}) } };
  if (opts.body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.body); }
  const response = await fetch(url, opts); let data = null;
  try { data = await response.json(); } catch { /* empty */ }
  if (!response.ok) { const e = new Error(data?.error || '操作没有成功，请稍后再试'); e.status = response.status; throw e; }
  return data;
}
function token() {
  if (state.token) return state.token;
  try { const old = localStorage.getItem(STORAGE_KEY); if (old && /^[A-Za-z0-9_-]{16,80}$/.test(old)) { state.token = old; return old; } } catch { /* ignore */ }
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  state.token = [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 32);
  try { localStorage.setItem(STORAGE_KEY, state.token); } catch { /* ignore */ }
  return state.token;
}
function inRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function locateDistrict(latlng) {
  if (!state.geo) return null;
  for (const f of state.geo.features) {
    const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const polygon of polygons) if (inRing(latlng.lng, latlng.lat, polygon[0])) return f.properties.name;
  }
  return null;
}
function boundsForLeaflet(b) { return [[b.minLat, b.minLng], [b.maxLat, b.maxLng]]; }
function initMap(data) {
  map = L.map(dom.map, { zoomControl: false, attributionControl: false, minZoom: 9, maxZoom: 18, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 120, maxBounds: [[29.72, 113.37], [31.62, 115.42]], maxBoundsViscosity: 0.7 });
  tileLayer = L.tileLayer('https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scl=1&style=8&x={x}&y={y}&z={z}', { subdomains: '1234', minZoom: 9, maxZoom: 18, keepBuffer: 3 });
  tileLayer.on('tileerror', () => { state.tileErrors += 1; if (state.tileErrors === 4) { dom.map.classList.add('is-tiles-offline'); toast('高德地图瓦片暂时没加载出来，请检查网络后刷新。', 'error'); } });
  tileLayer.addTo(map);
  L.geoJSON(state.geo, { style: { color: '#147c78', weight: 1.6, opacity: .85, fillColor: '#38bba7', fillOpacity: .035 }, interactive: false }).addTo(map);
  // 打开时先给市中心一个可读的画面；右侧「全城」按钮可一键缩放到武汉全域。
  map.setView([30.565, 114.31], 10.25, { animate: false });
  const zoomClass = () => map.getZoom() < 10.75;
  dom.map.classList.toggle('map-is-wide', zoomClass());
  map.on('zoomend', () => dom.map.classList.toggle('map-is-wide', zoomClass()));
  map.on('click', (e) => { if (!state.mode) { closePinCard(); return; } handlePick(e.latlng); });
  map.on('dragstart', () => { if (!state.mode) closePinCard(); });
  map.on('click zoomstart', () => { if (state.mode) toast('正在选落脚点，请在地图上点一下。'); });
}
function updateOnline(n) { state.online = Number(n) || 0; dom.onlineCount.textContent = String(Math.max(1, state.online)); }

/* ------------------------------ 标记与名片 ------------------------------ */
function makePinElement(pin) {
  const el = document.createElement('button');
  el.type = 'button'; el.className = `wpin${pin.isDemo ? ' is-demo' : ' is-real'}${pin.id === state.meId ? ' is-me' : ''}${pin.id === state.selectedId ? ' is-selected' : ''}`;
  el.dataset.avatar = AVATAR_IDS.has(pin.avatar) ? pin.avatar : 'tao'; el.dataset.id = pin.id;
  el.setAttribute('aria-label', `查看 ${pin.name} 的落脚点`);
  el.innerHTML = `<span class="wpin-bubble"><img src="${avatarSrc(pin.avatar)}" alt="" draggable="false"></span><span class="wpin-name">${esc(pin.name)}</span>`;
  el.addEventListener('click', (event) => { L.DomEvent.stopPropagation(event); event.stopPropagation(); selectPin(pin.id); });
  return el;
}
function renderPin(pin, { fresh = false } = {}) {
  const old = state.markers.get(pin.id); if (old) old.remove();
  const icon = L.divIcon({ className: 'wmap-pin-wrap', html: makePinElement(pin), iconSize: [76, 88], iconAnchor: [38, 80] });
  const marker = L.marker([pin.lat, pin.lng], { icon, keyboard: false, riseOnHover: true, zIndexOffset: pin.id === state.meId ? 2000 : pin.isDemo ? 0 : 500 }).addTo(map);
  state.markers.set(pin.id, marker);
  if (fresh) { const el = marker.getElement()?.querySelector('.wpin'); if (el) { el.classList.add('is-new'); setTimeout(() => el.classList.remove('is-new'), 650); } }
}
function clearMarker(id) { const marker = state.markers.get(id); if (marker) marker.remove(); state.markers.delete(id); }
function setAllPins(pins) {
  state.pins = new Map(pins.map((p) => [p.id, p]));
  for (const marker of state.markers.values()) marker.remove(); state.markers.clear();
  for (const pin of state.pins.values()) renderPin(pin);
  if (state.selectedId && !state.pins.has(state.selectedId)) closePinCard(); else if (state.selectedId) renderPinCard(state.pins.get(state.selectedId));
  renderMeCard();
}
function relativeTime(iso) {
  const time = new Date(iso).getTime(); if (!Number.isFinite(time)) return '';
  const sec = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (sec < 60) return '刚刚落脚'; if (sec < 3600) return `${Math.floor(sec / 60)} 分钟前`; if (sec < 86400) return `${Math.floor(sec / 3600)} 小时前`;
  return `${Math.floor(sec / 86400)} 天前`;
}
function renderPinCard(pin) {
  dom.cardAvatar.src = avatarSrc(pin.avatar); dom.cardAvatar.alt = `${pin.name} 的 Q 版分身`; dom.cardName.textContent = pin.name; dom.cardDistrict.textContent = pin.district; dom.cardBio.textContent = pin.bio || '只留下了一个脚印，没有写状态。';
  const isMe = pin.id === state.meId, badge = isMe ? ['me', '我的落点'] : pin.isDemo ? ['demo', '示例邻居'] : ['guest', '真实访客'];
  dom.cardBadge.className = `micro-badge ${badge[0]}`; dom.cardBadge.textContent = badge[1]; dom.cardDemoNote.hidden = !pin.isDemo; dom.cardTime.textContent = relativeTime(pin.updatedAt);
}
function selectPin(id) {
  const pin = state.pins.get(id); if (!pin) return;
  const changed = state.selectedId !== id; state.selectedId = id;
  for (const [pid, marker] of state.markers) marker.getElement()?.querySelector('.wpin')?.classList.toggle('is-selected', pid === id);
  renderPinCard(pin); dom.pinCard.hidden = false;
  if (changed) { dom.pinCard.style.animation = 'none'; void dom.pinCard.offsetWidth; dom.pinCard.style.animation = ''; }
}
function closePinCard() {
  state.selectedId = null; dom.pinCard.hidden = true;
  for (const marker of state.markers.values()) marker.getElement()?.querySelector('.wpin')?.classList.remove('is-selected');
}
function renderMeCard() {
  const me = state.meId ? state.pins.get(state.meId) : null;
  dom.meEmpty.hidden = Boolean(me); dom.meFilled.hidden = !me;
  if (!me) return;
  dom.meAvatar.src = avatarSrc(me.avatar); dom.meAvatar.alt = `${me.name} 的 Q 版分身`; dom.meName.textContent = me.name; dom.meBio.textContent = me.bio || '还没写下此刻的一句话。'; dom.meDistrict.textContent = me.district; dom.meDemoBadge.hidden = !me.isDemo;
}

/* ------------------------------ 模式与落脚表单 ------------------------------ */
function setMode(mode) {
  state.mode = mode; dom.modeHint.hidden = !mode; dom.map.classList.toggle('is-picking', Boolean(mode)); dom.meCard.classList.toggle('is-tucked', Boolean(mode));
  if (mode === 'add') dom.modeText.textContent = '在地图上点一下，选一个武汉的落脚点';
  else if (mode === 'move') dom.modeText.textContent = '正在搬家：在地图上点一下新的落脚点';
}
function beginAdd() { closePinCard(); closeModal(); setMode('add'); }
function beginMove() {
  const me = state.pins.get(state.meId); if (!me) return beginAdd();
  closePinCard(); setMode('move'); toast('在地图上点一下新位置，我会帮你把标记搬过去。');
}
const DEFAULT_NAMES = ['江城的旅人', '晚风收信人', '路过的小云', '东湖的晚风', '周末散步家', '热干面观察员'];
function updateCounts() { dom.nameCount.textContent = String([...dom.nameInput.value].length); dom.bioCount.textContent = String([...dom.bioInput.value].length); }
function renderAvatarPicker() {
  dom.avatarPicker.innerHTML = AVATARS.map((a) => `<button type="button" class="avatar-choice${state.formAvatar === a.id ? ' is-selected' : ''}" role="radio" aria-checked="${state.formAvatar === a.id}" data-avatar="${a.id}" aria-label="${a.name}"><img src="${avatarSrc(a.id)}" alt=""><span>${a.name}</span></button>`).join('');
}
function openIdentityModal({ lat, lng, district, mode }) {
  const me = mode === 'edit' ? state.pins.get(state.meId) : null;
  state.pending = { lat, lng, district, mode };
  state.formAvatar = me?.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)].id;
  dom.modalTitle.textContent = mode === 'edit' ? '改一改你的落脚名片' : '把脚印留在武汉';
  dom.modalSubtitle.textContent = mode === 'edit' ? '换个分身或称呼吧，你的落脚位置不会变。' : '先选一个身份。之后还可以改名片，或者随时搬个家。';
  dom.modalSubmit.textContent = mode === 'edit' ? '把名片收好' : '就在这里落脚';
  dom.pickedDistrict.textContent = district; dom.nameInput.value = me?.name || DEFAULT_NAMES[Math.floor(Math.random() * DEFAULT_NAMES.length)]; dom.bioInput.value = me?.bio || '';
  dom.formError.hidden = true; dom.formError.textContent = ''; renderAvatarPicker(); updateCounts();
  dom.modal.hidden = false; setTimeout(() => { dom.nameInput.focus(); dom.nameInput.select(); }, 60);
}
function closeModal() { dom.modal.hidden = true; state.pending = null; }
function showFormError(message) { dom.formError.textContent = message; dom.formError.hidden = false; }
async function submitIdentity(event) {
  event.preventDefault(); if (state.busy || !state.pending) return;
  const name = dom.nameInput.value.replace(/\s+/g, ' ').trim(), bio = dom.bioInput.value.replace(/\s+/g, ' ').trim(), mode = state.pending.mode;
  if (!name) return showFormError('先给自己取一个称呼吧，1–12 个字都可以。');
  if ([...name].length > 12) return showFormError('称呼最多 12 个字。');
  if ([...bio].length > 30) return showFormError('此刻的一句话最多 30 个字。');
  state.busy = true; dom.modalSubmit.disabled = true; dom.formError.hidden = true;
  try {
    const info = await api('/api/pins', { method: 'POST', body: { token: token(), name, avatar: state.formAvatar, bio, lat: state.pending.lat, lng: state.pending.lng } });
    const pin = info.pin; state.meId = info.meId; state.pins.set(pin.id, pin); renderPin(pin, { fresh: true }); renderMeCard();
    closeModal(); setMode(null); selectPin(pin.id);
    toast(mode === 'edit' ? '名片已经焕新。' : `落脚成功，你在 ${pin.district} 留了个小脚印。`);
    if (!state.es || state.es.readyState === 2) connectEvents();
    else if (!state.tokenAttached) { state.tokenAttached = true; state.es.close(); connectEvents(); }
  } catch (error) { showFormError(error.message); } finally { state.busy = false; dom.modalSubmit.disabled = false; }
}
async function handlePick(latlng) {
  const district = locateDistrict(latlng);
  if (!district) { toast('这一步跨出武汉啦。请落在武汉市行政区范围内～', 'error'); return; }
  if (state.mode === 'add') { setMode(null); openIdentityModal({ lat: latlng.lat, lng: latlng.lng, district, mode: 'add' }); return; }
  if (state.mode === 'move') {
    const me = state.pins.get(state.meId); if (!me) { setMode(null); return; }
    if (state.busy) return; state.busy = true;
    try {
      const info = await api('/api/pins', { method: 'POST', body: { token: token(), name: me.name, avatar: me.avatar, bio: me.bio, lat: latlng.lat, lng: latlng.lng } });
      state.meId = info.meId; state.pins.set(info.pin.id, info.pin); renderPin(info.pin, { fresh: true }); renderMeCard(); setMode(null); selectPin(info.pin.id);
      toast(`搬好了，新位置在 ${info.pin.district}。`); map.panTo([info.pin.lat, info.pin.lng], { animate: true, duration: 0.4 });
    } catch (error) { toast(error.message, 'error'); } finally { state.busy = false; }
  }
}
async function removeMine() {
  const me = state.pins.get(state.meId); if (!me) return;
  if (!window.confirm('要收起你的落脚标记吗？收起后其他人就看不到它了，之后可以随时重新落脚。')) return;
  try {
    await api('/api/pins/remove', { method: 'POST', body: { token: token() } });
    clearMarker(me.id); state.pins.delete(me.id); if (state.selectedId === me.id) closePinCard(); state.meId = null; renderMeCard(); toast('已收起你的标记，想再来时随时落脚。');
  } catch (error) { toast(error.message, 'error'); }
}

/* ------------------------------ 实时同步 ------------------------------ */
function connectEvents() {
  if (state.es) { state.es.close(); state.es = null; }
  const source = new EventSource('/api/events' + (state.token ? `?token=${encodeURIComponent(state.token)}` : '')); state.es = source; state.tokenAttached = Boolean(state.token);
  source.addEventListener('hello', (event) => { if (state.es !== source) return; const data = JSON.parse(event.data); state.meId = data.meId || null; state.tokenAttached = Boolean(state.token); setAllPins(data.pins || []); updateOnline(data.online); dom.loading.classList.add('is-hidden'); });
  source.addEventListener('online', (event) => { if (state.es !== source) return; try { updateOnline(JSON.parse(event.data).online); } catch { /* ignore */ } });
  source.addEventListener('pin:upsert', (event) => {
    if (state.es !== source) return; const { pin } = JSON.parse(event.data); const existed = state.pins.has(pin.id); state.pins.set(pin.id, pin); renderPin(pin, { fresh: !existed });
    if (pin.id === state.meId) renderMeCard(); if (state.selectedId === pin.id) renderPinCard(pin); refreshPinClasses();
  });
  source.addEventListener('pin:remove', (event) => {
    if (state.es !== source) return; const { id } = JSON.parse(event.data); clearMarker(id); state.pins.delete(id); if (state.meId === id) state.meId = null; if (state.selectedId === id) closePinCard(); renderMeCard();
  });
  source.onerror = () => { if (state.es === source) toast('实时连接正在重连，已落下的标记不会丢。'); };
}
function refreshPinClasses() {
  for (const [id, marker] of state.markers) { const el = marker.getElement()?.querySelector('.wpin'); if (!el) continue; el.classList.toggle('is-me', id === state.meId); el.classList.toggle('is-selected', id === state.selectedId); }
}

/* ------------------------------ 绑定与启动 ------------------------------ */
function bind() {
  dom.btnStart.addEventListener('click', beginAdd); dom.btnMove.addEventListener('click', beginMove); dom.btnRemove.addEventListener('click', removeMine);
  dom.btnEdit.addEventListener('click', () => { const me = state.pins.get(state.meId); if (me) openIdentityModal({ lat: me.lat, lng: me.lng, district: me.district, mode: 'edit' }); });
  dom.btnFit.addEventListener('click', () => { closePinCard(); map.fitBounds(boundsForLeaflet(state.bounds), { paddingTopLeft: [34, 92], paddingBottomRight: [34, 28], maxZoom: 10, animate: true }); });
  dom.btnZoomIn.addEventListener('click', () => map.zoomIn(0.5, { animate: true })); dom.btnZoomOut.addEventListener('click', () => map.zoomOut(0.5, { animate: true }));
  dom.pinCardClose.addEventListener('click', closePinCard); dom.modalClose.addEventListener('click', () => { closeModal(); setMode(null); }); dom.modalCancel.addEventListener('click', () => { closeModal(); setMode(null); });
  dom.modal.querySelector('[data-close-modal]').addEventListener('click', () => { closeModal(); setMode(null); });
  dom.identityForm.addEventListener('submit', submitIdentity); dom.nameInput.addEventListener('input', updateCounts); dom.bioInput.addEventListener('input', updateCounts);
  dom.avatarPicker.addEventListener('click', (event) => { const btn = event.target.closest('.avatar-choice'); if (!btn) return; state.formAvatar = btn.dataset.avatar; renderAvatarPicker(); });
  document.addEventListener('keydown', (event) => { if (event.key !== 'Escape') return; if (!dom.modal.hidden) { closeModal(); setMode(null); } else if (state.mode) setMode(null); else if (!dom.pinCard.hidden) closePinCard(); });
  window.addEventListener('resize', () => { if (map) map.invalidateSize({ pan: false }); });
}
async function boot() {
  bind();
  try {
    let saved = null; try { saved = localStorage.getItem(STORAGE_KEY); } catch { /* ignore */ }
    if (saved && /^[A-Za-z0-9_-]{16,80}$/.test(saved)) state.token = saved;
    const [initial, geo] = await Promise.all([api('/api/state' + (state.token ? `?token=${encodeURIComponent(state.token)}` : '')), fetch('/data/wuhan-districts.json').then((r) => r.json())]);
    state.geo = geo; state.bounds = initial.bounds; state.meId = initial.meId;
    initMap(initial); setAllPins(initial.pins); updateOnline(initial.online); dom.loading.classList.add('is-hidden'); connectEvents();
  } catch (error) {
    dom.loading.textContent = '地图服务暂时连不上，请确认程序正在运行后刷新。'; dom.loading.style.background = '#964b3e'; console.error(error);
  }
}
boot();
