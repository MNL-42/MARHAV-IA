'use strict';
/* MARHAV IA — application familiale
   Téléphone <-> (MQTT) <-> ESP32 / maquette      Téléphone <-> (HTTPS) <-> serveur MARHAV <-> Groq */

/* ================= outils ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } }
};
const uid = () => Math.random().toString(36).slice(2, 8);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const pad = n => String(n).padStart(2, '0');
const fmtNum = v => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });

/* ================= réglages ================= */
const DEFAULTS = { name: '', server: '', key: '', house: '', model: 'openai/gpt-oss-120b', voice: '', rate: 1, autoSpeak: true, whisper: false, alertSound: true };
const S = Object.assign({}, DEFAULTS, store.get('marhav.settings', {}));
const DEVICE = store.get('marhav.device', null) || (() => { const d = uid() + uid(); store.set('marhav.device', d); return d; })();

(function readShareLink() {
  if (location.hash.length < 2) return;
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.get('maison')) return;
  S.house = p.get('maison');
  if (p.get('cle')) S.key = p.get('cle');
  if (p.get('serveur')) S.server = p.get('serveur');
  history.replaceState(null, '', location.pathname + location.search);
  setTimeout(() => toast('Accès à la maison enregistré.'), 600);
})();
if (!S.house) S.house = 'maison-' + uid() + uid();
const saveS = () => store.set('marhav.settings', S);
saveS();

/* ================= état ================= */
const ROOMS = ['salon', 'cuisine', 'bebe'];
const ROOM_NAME = { salon: 'Salon', cuisine: 'Cuisine', bebe: 'Chambre de bébé' };
const st = {
  lights: { salon: false, cuisine: false, bebe: false },
  fan: 0, fanAuto: true,
  temp: {}, baby: 'dort', smoke: false,
  mqtt: false, esp: false,
  alerts: store.get('marhav.alerts', []),
  reminders: store.get('marhav.reminders', []),
  chat: store.get('marhav.chat', []),
  unread: 0, ai: 'idle'
};
let tab = 'maison', prevTab = 'maison';

function lightLabel(room, on) {
  if (room === 'tous') return on ? 'Toutes les lampes allumées' : 'Toutes les lampes éteintes';
  const fem = room !== 'salon';
  return `${ROOM_NAME[room]} ${on ? (fem ? 'allumée' : 'allumé') : (fem ? 'éteinte' : 'éteint')}`;
}

/* ================= messages à l'écran ================= */
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  $('#toasts').append(t);
  setTimeout(() => t.remove(), 3400);
}

let actx = null, bannerTimer = null;
function beep(times = 3) {
  if (!S.alertSound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    for (let i = 0; i < times; i++) {
      const o = actx.createOscillator(), g = actx.createGain(), t0 = actx.currentTime + i * 0.35;
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(0.25, t0 + 0.02); g.gain.linearRampToValueAtTime(0, t0 + 0.25);
      o.connect(g).connect(actx.destination); o.start(t0); o.stop(t0 + 0.3);
    }
  } catch { /* audio bloqué */ }
}
function showBanner(item) {
  const b = $('#banner');
  b.dataset.niveau = item.niveau === 'urgent' ? 'urgent' : 'attention';
  $('#bannerTitle').textContent = item.titre;
  $('#bannerText').textContent = item.texte;
  b.hidden = false;
  clearTimeout(bannerTimer);
  if (item.niveau !== 'urgent') bannerTimer = setTimeout(hideBanner, 20000);
}
function hideBanner() { $('#banner').hidden = true; if (navigator.vibrate) navigator.vibrate(0); }

async function osNotify(item) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts = { body: item.texte, icon: 'icons/icon-192.png', tag: item.type, vibrate: [200, 100, 200] };
  try {
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    if (reg) reg.showNotification(item.titre, opts); else new Notification(item.titre, opts);
  } catch { /* notification refusée */ }
}

/* ================= affichage ================= */
function greeting() { const h = new Date().getHours(); return h >= 18 || h < 4 ? 'Bonsoir' : 'Bonjour'; }
function fmtWhen(t) {
  const d = new Date(t), hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? hm : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${hm}`;
}

function renderHouse() {
  ROOMS.forEach(r => {
    const on = st.lights[r], room = $(`.room[data-room="${r}"]`);
    room.classList.toggle('lit', on);
    room.setAttribute('aria-pressed', on);
    room.setAttribute('aria-label', `${ROOM_NAME[r]}, lampe ${on ? 'allumée' : 'éteinte'}`);
    $(`.lamp-btn[data-room="${r}"]`).setAttribute('aria-pressed', on);
  });
  const h = $('#house');
  h.classList.toggle('crying', st.baby === 'pleure');
  h.classList.toggle('moving', st.baby === 'bouge');
  h.classList.toggle('smoky', st.smoke);

  const bl = $('#blades');
  bl.classList.toggle('on', st.fan > 0);
  bl.style.setProperty('--fan-dur', (2.4 - st.fan * 0.022).toFixed(2) + 's');
  $('#fan').value = st.fan;
  $('#fanVal').textContent = st.fan + ' %';
  const fa = $('#fanAuto');
  fa.setAttribute('aria-pressed', st.fanAuto);
  fa.classList.toggle('btn-feuille', st.fanAuto);
  fa.classList.toggle('btn-clair', !st.fanAuto);
  $('#fanHint').textContent = st.fanAuto ? 'En mode auto, MARHAV accélère quand il fait chaud.' : 'Réglage manuel. Touche Auto pour laisser MARHAV décider.';

  [['bebe', 'Bebe'], ['cuisine', 'Cuisine']].forEach(([k, id]) => {
    const v = st.temp[k], g = $('#tag' + id);
    g.hidden = typeof v !== 'number' || isNaN(v);
    if (!g.hidden) $('#txt' + id).textContent = fmtNum(v) + '°';
  });
}

function renderHello() {
  let main = 'Tout est calme', niveau = 'ok', text;
  const hot = Object.values(st.temp).some(t => t >= 35);
  if (st.smoke) { main = 'Fumée dans la cuisine'; niveau = 'urgent'; text = 'Vérifie la cuisson tout de suite.'; }
  else if (st.baby === 'pleure') { main = 'Bébé pleure'; niveau = 'urgent'; text = 'Le berceau a détecté des pleurs.'; }
  else if (hot) { main = 'Il fait très chaud'; niveau = 'attention'; text = 'Le ventilateur peut aider.'; }
  else {
    text = `${greeting()}${S.name ? ' ' + S.name : ''}. ${st.baby === 'bouge' ? 'Bébé bouge un peu.' : 'Bébé dort.'}`;
    if (typeof st.temp.cuisine === 'number') text += ` Il fait ${fmtNum(st.temp.cuisine)} °C dans la cuisine.`;
  }
  $('#hello').dataset.niveau = niveau;
  $('#helloMain').textContent = main;
  $('#helloText').textContent = text;
}

function renderConn() {
  let s = 'demo', t = 'Mode démo';
  if (st.esp) { s = 'on'; t = 'Maison connectée'; } else if (st.mqtt) { s = 'wait'; t = 'Maquette éteinte'; }
  $('#conn').dataset.state = s;
  $('#connText').textContent = t;
}

const ALERT_ICON = { bebe_pleure: 'i-baby', bebe_bouge: 'i-baby', bebe_calme: 'i-baby', fumee: 'i-flame', fumee_fin: 'i-flame', chaleur: 'i-temp', chaleur_fin: 'i-temp', rappel: 'i-bell' };
function renderJournal() {
  const ul = $('#alertList');
  ul.innerHTML = '';
  st.alerts.forEach(a => {
    const li = document.createElement('li');
    li.className = 'item'; li.dataset.niveau = a.niveau;
    li.innerHTML = `<span class="dot"><svg class="ic"><use href="#${ALERT_ICON[a.type] || 'i-warn'}"/></svg></span><div class="txt"><strong></strong><small></small></div><time></time>`;
    $('strong', li).textContent = a.titre;
    $('small', li).textContent = a.texte;
    $('time', li).textContent = fmtWhen(a.t);
    ul.append(li);
  });
  $('#alertEmpty').hidden = st.alerts.length > 0;
  $('#clearAlerts').hidden = st.alerts.length === 0;
  renderBadge();
}
function renderBadge() {
  const b = $('#badge'), n = tab === 'journal' ? 0 : st.unread;
  b.hidden = n === 0; b.textContent = n > 9 ? '9+' : n;
}
function render() { renderHouse(); renderHello(); renderConn(); }

/* ================= navigation ================= */
const wide = matchMedia('(min-width: 900px)');
function go(t) {
  if (wide.matches && t === 'maison') t = 'parler';
  if (t !== 'reglages') prevTab = t;
  tab = t;
  document.body.dataset.tab = t;
  $$('.tab').forEach(b => b.setAttribute('aria-current', b.dataset.tab === t ? 'page' : 'false'));
  if (t === 'journal') st.unread = 0;
  renderBadge();
  window.scrollTo({ top: 0 });
}

/* ================= MQTT : lien avec la maquette ================= */
let client = null, P = '';
function connectMQTT() {
  if (client) { try { client.end(true); } catch { /* déjà fermé */ } client = null; }
  st.mqtt = false; st.esp = false; renderConn();
  if (!window.mqtt) return;
  P = `marhav/${S.house}`;
  try {
    client = mqtt.connect('wss://broker.hivemq.com:8884/mqtt', { clientId: `marhav-web-${DEVICE}-${uid()}`, reconnectPeriod: 4000, connectTimeout: 8000, keepalive: 30, clean: true });
  } catch { return; }
  client.on('connect', () => { st.mqtt = true; renderConn(); client.subscribe(`${P}/#`, { qos: 0 }); });
  client.on('close', () => { st.mqtt = false; st.esp = false; render(); });
  client.on('error', () => { /* la reconnexion est automatique */ });
  client.on('message', (topic, payload, packet) => {
    try { handleMessage(topic.slice(P.length + 1), payload.toString(), packet.retain); } catch (e) { console.warn('MQTT', e); }
  });
}
const pub = (sub, msg, retain = false) => { if (client && client.connected) client.publish(`${P}/${sub}`, String(msg), { retain, qos: 0 }); };

function handleMessage(t, v, retained) {
  const p = t.split('/');
  if (p[0] === 'etat') {
    if (p[1] === 'lampe' && p[2] in st.lights) st.lights[p[2]] = v === '1';
    else if (p[1] === 'ventilo') st.fan = clamp(parseInt(v, 10) || 0, 0, 100);
    else if (p[1] === 'auto') st.fanAuto = v === '1';
    else if (p[1] === 'en_ligne') st.esp = v === '1';
    render();
  } else if (p[0] === 'capteur') {
    if (p[1] === 'temp' && p[2]) { const n = parseFloat(v); if (!isNaN(n)) st.temp[p[2]] = n; }
    else if (p[1] === 'bebe') st.baby = ['dort', 'bouge', 'pleure'].includes(v) ? v : 'dort';
    else if (p[1] === 'fumee') st.smoke = v === '1';
    render();
  } else if (t === 'event' && !retained) {
    const e = JSON.parse(v);
    if (e.src === DEVICE) return;
    if (e.src) applySim(e.type);
    onEvent(e);
  } else if (t === 'rappels') {
    const list = JSON.parse(v);
    if (Array.isArray(list) && JSON.stringify(list) !== JSON.stringify(st.reminders)) { st.reminders = list; store.set('marhav.reminders', list); renderReminders(); }
  } else if (t === 'rappel_nouveau' && !retained) {
    const j = JSON.parse(v);
    if (j && j.id && !st.reminders.some(r => r.id === j.id)) addReminder({ text: j.text, inMin: j.in_minutes, time: j.at, repeat: j.repeat, who: j.who }, { id: j.id, by: 'esp' });
  }
}

/* ================= commandes ================= */
function setLight(room, on) {
  (room === 'tous' ? ROOMS : [room]).forEach(r => {
    if (!(r in st.lights)) return;
    st.lights[r] = !!on;
    pub(`cmd/lampe/${r}`, on ? '1' : '0');
  });
  render();
}
function localAutoFan() {
  const m = Math.max(-Infinity, ...Object.values(st.temp));
  st.fan = isFinite(m) ? clamp(Math.round(((m - 28) / 10) * 20) * 5, 0, 100) : 0;
}
function setFan(v, auto = false) {
  if (auto) { st.fanAuto = true; pub('cmd/ventilo', 'auto'); if (!st.esp) localAutoFan(); }
  else { st.fanAuto = false; st.fan = clamp(Math.round(v), 0, 100); pub('cmd/ventilo', st.fan); }
  render();
}

/* ================= alertes ================= */
const EVENTS = {
  bebe_pleure: { titre: 'Bébé pleure', texte: 'Le berceau a détecté des pleurs dans la chambre.', niveau: 'urgent', parle: 'Attention, votre bébé pleure.' },
  bebe_bouge: { titre: 'Bébé bouge', texte: 'Mouvement dans le berceau.', niveau: 'info' },
  bebe_calme: { titre: 'Bébé est calme', texte: 'Plus de pleurs depuis un moment.', niveau: 'ok' },
  fumee: { titre: 'Fumée dans la cuisine', texte: 'Vérifie la cuisson tout de suite.', niveau: 'urgent', parle: 'Attention, de la fumée dans la cuisine. Vérifie la cuisson.' },
  fumee_fin: { titre: 'La fumée a disparu', texte: 'Plus de fumée détectée.', niveau: 'ok' },
  chaleur: { titre: 'Il fait très chaud', texte: 'La température est élevée. Le ventilateur peut aider.', niveau: 'attention', parle: 'Il fait très chaud dans la maison.' },
  chaleur_fin: { titre: 'Température normale', texte: 'La chaleur est retombée.', niveau: 'ok' },
  rappel: { titre: 'Rappel', texte: '', niveau: 'attention', parle: e => `Rappel. ${e.msg}` }
};

function onEvent(e) {
  const d = EVENTS[e.type];
  if (!d) return;
  const texte = e.msg || d.texte || '', now = Date.now();
  const last = st.alerts.find(a => a.type === e.type && a.texte === texte);
  if (last && now - last.t < 20000) return;
  const item = { id: uid(), type: e.type, titre: d.titre, texte, niveau: d.niveau, t: now };
  st.alerts.unshift(item);
  st.alerts = st.alerts.slice(0, 100);
  store.set('marhav.alerts', st.alerts);
  if (tab !== 'journal') st.unread++;
  renderJournal();
  if (d.niveau === 'urgent' || d.niveau === 'attention') {
    showBanner(item);
    beep(d.niveau === 'urgent' ? 4 : 2);
    if (navigator.vibrate) navigator.vibrate(d.niveau === 'urgent' ? [300, 150, 300, 150, 300] : [200]);
  } else toast(item.titre);
  const say = typeof d.parle === 'function' ? d.parle(e) : d.parle;
  if (say && S.alertSound) speak(say);
  osNotify(item);
}

/* démonstration : simule la maquette sans matériel */
function applySim(type) {
  switch (type) {
    case 'bebe_pleure': st.baby = 'pleure'; break;
    case 'bebe_calme': st.baby = 'dort'; break;
    case 'bebe_bouge': st.baby = 'bouge'; setTimeout(() => { if (st.baby === 'bouge') { st.baby = 'dort'; render(); } }, 6000); break;
    case 'fumee': st.smoke = true; break;
    case 'fumee_fin': st.smoke = false; break;
    case 'chaleur': st.temp.cuisine = 37; break;
    case 'chaleur_fin': st.temp.cuisine = 27; break;
  }
  if (!st.esp && st.fanAuto) localAutoFan();
  render();
}
function simulate(type) {
  applySim(type);
  onEvent({ type });
  pub('event', JSON.stringify({ type, src: DEVICE }));
}

/* ================= rappels ================= */
function nextDue(r) {
  if (r.repeat === 'daily') { const [h, m] = r.time.split(':').map(Number), d = new Date(); d.setHours(h, m, 0, 0); return d.getTime(); }
  return r.at;
}
function upcoming(r) { const d = nextDue(r); return r.repeat === 'daily' && d < Date.now() ? d + 864e5 : d; }

function saveReminders(publish = true) {
  store.set('marhav.reminders', st.reminders);
  if (publish) pub('rappels', JSON.stringify(st.reminders), true);
}

function addReminder({ text, inMin, time, repeat, who }, { id, by } = {}) {
  text = (text || '').trim().slice(0, 120);
  if (!text) return null;
  const w = (who || 'tous').trim();
  const r = { id: id || uid() + uid(), text, repeat: repeat === 'daily' ? 'daily' : 'none', who: /^(tous|tout le monde)$/i.test(w) ? 'tous' : w, by: by || DEVICE };
  const hm = /^(\d{1,2}):(\d{2})$/.exec(time || '');
  if (r.repeat === 'daily') {
    if (!hm) return null;
    r.time = `${pad(+hm[1])}:${hm[2]}`;
  } else if (inMin > 0) {
    r.at = Date.now() + Math.round(inMin) * 60000;
  } else if (hm) {
    const d = new Date(); d.setHours(+hm[1], +hm[2], 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    r.at = d.getTime();
  } else return null;
  st.reminders.push(r);
  saveReminders();
  renderReminders();
  return r;
}

function reminderWhen(r) {
  if (r.repeat === 'daily') return { main: r.time, sub: 'chaque jour' };
  const d = new Date(r.at), today = new Date().toDateString(), tomorrow = new Date(Date.now() + 864e5).toDateString();
  return { main: `${pad(d.getHours())}:${pad(d.getMinutes())}`, sub: d.toDateString() === today ? 'aujourd’hui' : d.toDateString() === tomorrow ? 'demain' : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}` };
}

function renderReminders() {
  const ul = $('#remList');
  ul.innerHTML = '';
  if (!st.reminders.length) { ul.innerHTML = '<li class="empty">Aucun rappel. Ajoute le premier ci-dessus, ou demande-le à MARHAV.</li>'; return; }
  [...st.reminders].sort((a, b) => upcoming(a) - upcoming(b)).forEach(r => {
    const w = reminderWhen(r), li = document.createElement('li');
    li.className = 'item';
    li.innerHTML = '<div class="when"><span></span><small></small></div><div class="txt"><span></span><small></small></div><button class="del" aria-label="Supprimer ce rappel"><svg class="ic"><use href="#i-x"/></svg></button>';
    $('.when span', li).textContent = w.main;
    $('.when small', li).textContent = w.sub;
    $('.txt span', li).textContent = r.text;
    $('.txt small', li).textContent = r.who && r.who !== 'tous' ? `Pour ${r.who}` : '';
    $('.del', li).addEventListener('click', () => {
      st.reminders = st.reminders.filter(x => x.id !== r.id);
      saveReminders(); renderReminders();
    });
    ul.append(li);
  });
}

function checkReminders() {
  const now = Date.now(), fired = store.get('marhav.fired', {});
  let changed = false;
  st.reminders.forEach(r => {
    if (r.who && r.who !== 'tous' && S.name && r.who.toLowerCase() !== S.name.toLowerCase()) return;
    if (r.who && r.who !== 'tous' && !S.name) return;
    const due = nextDue(r);
    if (now >= due && now - due < 6 * 3600e3 && (fired[r.id] || 0) < due) {
      fired[r.id] = due; changed = true;
      onEvent({ type: 'rappel', msg: r.text });
      if (r.by === DEVICE) pub('cmd/rappel', r.text);
    }
  });
  if (changed) store.set('marhav.fired', fired);
  const keep = st.reminders.filter(r => r.repeat === 'daily' || now - r.at < 24 * 3600e3);
  if (keep.length !== st.reminders.length) { st.reminders = keep; saveReminders(false); renderReminders(); }
}

/* ================= serveur MARHAV (Groq) ================= */
async function api(path, body, { method = 'POST' } = {}) {
  const base = (S.server || '').trim().replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (S.key) headers['x-marhav-key'] = S.key;
  let res;
  try { res = await fetch(`${base}/api/${path}`, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body) }); }
  catch { const e = new Error('network'); e.network = true; throw e; }
  let data = null;
  try { data = await res.json(); } catch { /* réponse vide */ }
  if (!res.ok) { const e = new Error((data && data.error) || `Erreur ${res.status}`); e.status = res.status; throw e; }
  return data;
}
function friendly(e) {
  if (e.network) return 'Je n’arrive pas à joindre le serveur MARHAV. Vérifie la connexion et l’adresse du serveur dans Réglages.';
  if (e.status === 401) return 'La clé famille est incorrecte. Vérifie-la dans Réglages.';
  if (e.status === 429) return 'Trop de demandes pour le moment. Réessaie dans quelques secondes.';
  return e.message || 'Une erreur est survenue.';
}

const MODEL_LABEL = {
  'openai/gpt-oss-120b': 'GPT-OSS 120B, le plus intelligent',
  'openai/gpt-oss-20b': 'GPT-OSS 20B, le plus rapide',
  'llama-3.3-70b-versatile': 'Llama 3.3 70B',
  'llama-3.1-8b-instant': 'Llama 3.1 8B'
};
const FALLBACK_MODELS = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'];
function fillModels(ids) {
  const sel = $('#model');
  sel.innerHTML = '';
  [...new Set([S.model, ...ids])].forEach(id => {
    const o = document.createElement('option');
    o.value = id; o.textContent = MODEL_LABEL[id] || id.split('/').pop();
    sel.append(o);
  });
  sel.value = S.model;
}
async function loadModels() {
  try { const r = await api('chat?models=1', null, { method: 'GET' }); fillModels(r.models.map(m => m.id)); }
  catch { fillModels(FALLBACK_MODELS); }
}

/* ================= discussion ================= */
function localISO() {
  const d = new Date(), o = -d.getTimezoneOffset(), a = Math.abs(o);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${o >= 0 ? '+' : '-'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
function snapshot() {
  return {
    heure: new Date().toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }),
    heure_iso: localISO(),
    lampes: { ...st.lights },
    ventilateur: { vitesse: st.fan, auto: st.fanAuto },
    temperatures: { ...st.temp },
    bebe: st.baby,
    fumee: st.smoke,
    rappels: st.reminders.length,
    personne: S.name || null
  };
}
function history() {
  return st.chat.filter(m => m.kind === 'me' || m.kind === 'ai').slice(-10).map(m => ({ role: m.kind === 'me' ? 'user' : 'assistant', content: m.text }));
}

const chatEl = $('#chat');
function addMsg(kind, text, persist = true) {
  const w = $('#welcome'); if (w) w.remove();
  const m = { kind, text, t: Date.now() };
  if (persist) { st.chat.push(m); st.chat = st.chat.slice(-40); store.set('marhav.chat', st.chat); }
  const li = document.createElement('li');
  li.className = 'msg ' + kind; li.textContent = text;
  chatEl.append(li);
  $('#suggest').hidden = true;
  li.scrollIntoView({ block: 'end', behavior: 'smooth' });
}
function renderChat() {
  chatEl.innerHTML = '';
  if (!st.chat.length) {
    const li = document.createElement('li');
    li.id = 'welcome'; li.className = 'msg ai';
    li.textContent = 'Bonjour ! Je suis MARHAV. Demande-moi d’allumer une lampe, de régler le ventilateur ou de te rappeler quelque chose. Tu peux aussi simplement discuter.';
    chatEl.append(li);
  }
  st.chat.forEach(m => { const li = document.createElement('li'); li.className = 'msg ' + m.kind; li.textContent = m.text; chatEl.append(li); });
  $('#suggest').hidden = st.chat.length > 0;
}

function applyActions(actions = []) {
  const done = [];
  actions.forEach(a => {
    if (a.type === 'light') { setLight(a.room, a.on); done.push(lightLabel(a.room, a.on)); }
    else if (a.type === 'fan') {
      if (a.auto) { setFan(0, true); done.push('Ventilateur en automatique'); }
      else { setFan(a.speed); done.push(a.speed > 0 ? `Ventilateur à ${clamp(Math.round(a.speed), 0, 100)} %` : 'Ventilateur arrêté'); }
    } else if (a.type === 'reminder') {
      const r = addReminder({ text: a.text, inMin: a.in_minutes, time: a.at, repeat: a.repeat, who: a.who });
      done.push(r ? `Rappel ajouté : ${r.text}` : 'Rappel non créé : il manque l’heure');
    }
  });
  return done;
}

/* secours sans internet : quelques ordres simples compris sans IA */
function localIntent(text) {
  const s = text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const on = /\b(allume|allumer|ouvre)\b/.test(s), off = /\b(eteins|eteindre|eteint|coupe|ferme)\b/.test(s);
  if (/ventilo|ventilateur/.test(s)) {
    if (/auto/.test(s)) return { reply: 'D’accord, le ventilateur passe en automatique.', actions: [{ type: 'fan', auto: true }] };
    if (off || /arrete|stop/.test(s)) return { reply: 'Ventilateur arrêté.', actions: [{ type: 'fan', speed: 0 }] };
    if (on || /marche|fort|max/.test(s)) return { reply: 'Ventilateur à fond.', actions: [{ type: 'fan', speed: 100 }] };
  }
  if (on || off) {
    let room = null;
    if (/\b(tout|toute|toutes|partout|maison)\b/.test(s)) room = 'tous';
    else if (/salon|sejour/.test(s)) room = 'salon';
    else if (/cuisine/.test(s)) room = 'cuisine';
    else if (/bebe|chambre|berceau/.test(s)) room = 'bebe';
    if (room) return { reply: `D’accord. ${lightLabel(room, on)}.`, actions: [{ type: 'light', room, on }] };
  }
  return null;
}

let busy = false;
async function ask(text, { viaVoice = false } = {}) {
  text = text.trim();
  if (!text) return;
  if (busy) { toast('Un instant, je finis de répondre.'); return; }
  busy = true;
  addMsg('me', text);
  setAi('think');
  let reply = '';
  try {
    const r = await api('chat', { messages: history(), model: S.model, state: snapshot(), source: 'app', who: S.name });
    applyActions(r.actions).forEach(a => addMsg('act', a, false));
    reply = (r.reply || '').trim() || 'C’est fait.';
    addMsg('ai', reply);
  } catch (e) {
    const fb = (e.network || e.status >= 500) ? localIntent(text) : null;
    if (fb) {
      applyActions(fb.actions).forEach(a => addMsg('act', a, false));
      reply = fb.reply;
      addMsg('ai', `${reply} (Mode secours : pas de connexion à l’IA.)`);
    } else addMsg('err', friendly(e));
  }
  setAi('idle');
  busy = false;
  if (reply && (S.autoSpeak || viaVoice)) await speak(reply);
}

/* ================= voix : écouter et parler ================= */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const CAPTION = { idle: 'Dis-moi quelque chose.', listen: 'Je t’écoute…', think: 'Je réfléchis…', talk: 'Je parle…' };
function setAi(s) {
  st.ai = s;
  document.body.dataset.ai = s;
  $('#avatar').dataset.state = s;
  $('#aiCaption').textContent = CAPTION[s];
}

let voices = [], speechToken = 0;
function frVoices() { return voices.filter(v => /^fr/i.test(v.lang)); }
function pickVoice() {
  const fr = frVoices();
  if (S.voice) { const v = fr.find(x => x.name === S.voice); if (v) return v; }
  return fr.find(v => /fr-FR/i.test(v.lang) && /google|natural|online/i.test(v.name)) || fr.find(v => /fr-FR/i.test(v.lang)) || fr[0] || null;
}
function fillVoiceSelect() {
  const sel = $('#setVoice');
  sel.innerHTML = '<option value="">Voix automatique</option>';
  frVoices().forEach(v => { const o = document.createElement('option'); o.value = v.name; o.textContent = `${v.name} (${v.lang})`; sel.append(o); });
  sel.value = S.voice;
}
function loadVoices() { if ('speechSynthesis' in window) { voices = speechSynthesis.getVoices(); fillVoiceSelect(); } }
function speakOnce(text) {
  return new Promise(res => {
    const u = new SpeechSynthesisUtterance(text), v = pickVoice();
    u.lang = 'fr-FR'; u.rate = S.rate;
    if (v) { u.voice = v; u.lang = v.lang; }
    u.onend = u.onerror = () => res();
    speechSynthesis.speak(u);
  });
}
function stopSpeaking() { speechToken++; if ('speechSynthesis' in window) speechSynthesis.cancel(); }
async function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  const clean = text.replace(/[*_#`>~]/g, '').replace(/\p{Extended_Pictographic}/gu, '').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  stopSpeaking();
  const mine = speechToken;
  setAi('talk');
  for (const part of clean.match(/[^.!?…]+[.!?…]*/g) || [clean]) {
    if (mine !== speechToken) break;
    await speakOnce(part.trim());
  }
  if (mine === speechToken && st.ai === 'talk') setAi('idle');
}
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } } catch { /* ignoré */ }
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch { /* ignoré */ }
}

let listening = false, handsFree = false, stopRequested = false, rec = null, stopRec = null;
const showLive = t => { $('#live').textContent = t || ''; };
function setListening(on) {
  listening = on;
  $('#mic').setAttribute('aria-pressed', on);
  $('#mic').setAttribute('aria-label', on ? 'Arrêter l’écoute' : 'Parler à MARHAV');
  if (on) setAi('listen'); else { showLive(''); if (st.ai === 'listen') setAi('idle'); }
}

function listenBrowser() {
  return new Promise((resolve, reject) => {
    rec = new SR();
    rec.lang = 'fr-FR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let fin = '', last = '';
    rec.onresult = e => {
      let t = '';
      for (const r of e.results) { t += r[0].transcript; if (r.isFinal) fin = t; }
      last = t; showLive(t);
    };
    rec.onerror = e => { if (e.error === 'no-speech' || e.error === 'aborted') resolve(''); else reject(new Error(e.error)); };
    rec.onend = () => resolve((fin || last).trim());
    rec.start();
  });
}

async function recordVAD() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), chunks = [];
  mr.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const ctx = new (window.AudioContext || window.webkitAudioContext)(), an = ctx.createAnalyser(), buf = new Uint8Array(1024);
  an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  return new Promise(resolve => {
    let speaking = false, lastVoice = 0, finished = false;
    const startAt = Date.now();
    const finish = keep => {
      if (finished) return; finished = true;
      clearInterval(iv);
      mr.onstop = () => {
        stream.getTracks().forEach(t => t.stop()); ctx.close();
        resolve(keep && chunks.length ? new Blob(chunks, { type: mr.mimeType || mime || 'audio/webm' }) : null);
      };
      if (mr.state !== 'inactive') mr.stop(); else mr.onstop();
    };
    stopRec = () => finish(speaking);
    const iv = setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
      const now = Date.now();
      if (Math.sqrt(sum / buf.length) > 0.035) { speaking = true; lastVoice = now; showLive('Je t’entends…'); }
      if (speaking && now - lastVoice > 1300) finish(true);
      else if (!speaking && now - startAt > 7000) finish(false);
      else if (now - startAt > 15000) finish(speaking);
    }, 80);
    mr.start(250);
  });
}
const blobToB64 = b => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(',')[1]); f.onerror = rej; f.readAsDataURL(b); });
async function listenWhisper() {
  const blob = await recordVAD();
  stopRec = null;
  if (!blob) return '';
  showLive('Je transcris…');
  const r = await api('stt', { audio: await blobToB64(blob), mime: blob.type, lang: 'fr' });
  return (r.text || '').trim();
}

async function listenOnce() {
  setListening(true);
  try {
    if (!S.whisper && SR) {
      try { return await listenBrowser(); }
      catch (e) {
        if (e.message === 'not-allowed') { toast('Autorise le micro dans ton navigateur.'); return ''; }
        return await listenWhisper();
      }
    }
    return await listenWhisper();
  } catch (e) {
    toast(e.network || e.status ? friendly(e) : 'Le micro ne répond pas. Essaie d’écrire ton message.');
    return '';
  } finally { setListening(false); }
}

async function converse() {
  stopRequested = false;
  let empty = 0;
  do {
    const text = await listenOnce();
    if (stopRequested) break;
    if (!text) {
      if (!handsFree) toast('Je n’ai rien entendu. Essaie encore.');
      if (!handsFree || ++empty >= 2) break;
      continue;
    }
    empty = 0;
    await ask(text, { viaVoice: true });
  } while (handsFree && !stopRequested);
}
function stopListening() {
  stopRequested = true;
  try { if (rec) rec.abort(); } catch { /* ignoré */ }
  if (stopRec) stopRec();
  stopSpeaking();
  if (st.ai !== 'think') setAi('idle');
}
function micPress() {
  unlockAudio();
  if (listening || st.ai === 'talk' || busy) { stopListening(); return; }
  converse();
}

/* ================= branchements ================= */
function initUI() {
  $$('.tab').forEach(b => b.addEventListener('click', () => go(b.dataset.tab)));
  $('#btnSettings').addEventListener('click', () => go(tab === 'reglages' ? prevTab : 'reglages'));
  wide.addEventListener('change', () => go(tab));
  $('#bannerOk').addEventListener('click', hideBanner);

  // maison
  $$('.room').forEach(r => {
    const toggle = () => setLight(r.dataset.room, !st.lights[r.dataset.room]);
    r.addEventListener('click', toggle);
    r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
  });
  $$('.lamp-btn').forEach(b => b.addEventListener('click', () => setLight(b.dataset.room, !st.lights[b.dataset.room])));
  $('#allOff').addEventListener('click', () => setLight('tous', false));
  $('#fan').addEventListener('input', e => { st.fanAuto = false; st.fan = +e.target.value; render(); });
  $('#fan').addEventListener('change', e => setFan(+e.target.value));
  $('#fanAuto').addEventListener('click', () => setFan(0, true));

  // discussion
  $('#composer').addEventListener('submit', e => { e.preventDefault(); unlockAudio(); const i = $('#msg'), t = i.value; i.value = ''; ask(t); });
  $('#mic').addEventListener('click', micPress);
  $('#handsFree').addEventListener('change', e => { handsFree = e.target.checked; if (!handsFree && listening) stopListening(); });
  $('#model').addEventListener('change', e => { S.model = e.target.value; saveS(); toast('Modèle changé.'); });
  $$('#suggest .chip').forEach(c => c.addEventListener('click', () => { unlockAudio(); ask(c.textContent); }));

  // rappels
  $$('#remQuick .chip').forEach(c => c.addEventListener('click', () => {
    const text = $('#remText').value.trim();
    if (!text) { toast('Écris d’abord ce qu’il faut rappeler.'); $('#remText').focus(); return; }
    if (addReminder({ text, inMin: +c.dataset.min, who: $('#remWho').value })) { $('#remText').value = ''; toast('Rappel ajouté.'); }
  }));
  $('#remForm').addEventListener('submit', e => {
    e.preventDefault();
    const text = $('#remText').value.trim(), time = $('#remTime').value;
    if (!text) { toast('Écris d’abord ce qu’il faut rappeler.'); $('#remText').focus(); return; }
    if (!time) { toast('Choisis une heure, ou touche « Dans 10 min ».'); return; }
    if (addReminder({ text, time, repeat: $('#remDaily').checked ? 'daily' : 'none', who: $('#remWho').value })) {
      $('#remText').value = ''; $('#remDaily').checked = false; toast('Rappel ajouté.');
    }
  });

  // journal
  $('#clearAlerts').addEventListener('click', () => { st.alerts = []; store.set('marhav.alerts', []); renderJournal(); });

  // réglages
  $('#setName').value = S.name;
  $('#setHouse').value = S.house;
  $('#setKey').value = S.key;
  $('#setServer').value = S.server;
  $('#setRate').value = S.rate;
  $('#setAuto').checked = S.autoSpeak;
  $('#setWhisper').checked = S.whisper;
  $('#setSound').checked = S.alertSound;
  $('#setName').addEventListener('input', e => { S.name = e.target.value.trim(); saveS(); renderHello(); });
  $('#setHouse').addEventListener('change', e => {
    const v = e.target.value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    if (v) S.house = v;
    e.target.value = S.house; saveS(); connectMQTT(); toast('Code de la maison enregistré.');
  });
  $('#setKey').addEventListener('change', e => { S.key = e.target.value.trim(); saveS(); loadModels(); });
  $('#setServer').addEventListener('change', e => { S.server = e.target.value.trim(); saveS(); loadModels(); });
  $('#setVoice').addEventListener('change', e => { S.voice = e.target.value; saveS(); });
  $('#setRate').addEventListener('change', e => { S.rate = +e.target.value; saveS(); });
  $('#setAuto').addEventListener('change', e => { S.autoSpeak = e.target.checked; saveS(); });
  $('#setWhisper').addEventListener('change', e => { S.whisper = e.target.checked; saveS(); });
  $('#setSound').addEventListener('change', e => { S.alertSound = e.target.checked; saveS(); });
  $('#btnVoiceTest').addEventListener('click', () => { unlockAudio(); speak('Bonjour, je suis MARHAV. Je veille sur la maison.'); });
  $('#btnNewCode').addEventListener('click', () => {
    S.house = 'maison-' + uid() + uid(); saveS(); $('#setHouse').value = S.house; connectMQTT();
    toast('Nouveau code créé. Pense à le mettre dans le code ESP32.');
  });
  $('#btnTest').addEventListener('click', async () => {
    try { const r = await api('chat?models=1', null, { method: 'GET' }); toast(`Serveur joignable, ${r.models.length} modèles disponibles.`); loadModels(); }
    catch (e) { toast(friendly(e)); }
  });
  $('#btnShare').addEventListener('click', async () => {
    const p = new URLSearchParams({ maison: S.house });
    if (S.key) p.set('cle', S.key);
    if (S.server) p.set('serveur', S.server);
    const u = new URL(location.href); u.search = ''; u.hash = p.toString();
    try {
      if (navigator.share) await navigator.share({ title: 'MARHAV IA', text: 'Rejoins la maison sur MARHAV IA', url: u.toString() });
      else { await navigator.clipboard.writeText(u.toString()); toast('Lien copié. Envoie-le à la famille.'); }
    } catch (e) { if (e.name !== 'AbortError') window.prompt('Copie ce lien et envoie-le à la famille :', u.toString()); }
  });
  $('#btnNotif').addEventListener('click', async () => {
    if (!('Notification' in window)) { toast('Ce navigateur ne gère pas les notifications.'); return; }
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Notifications activées.' : 'Notifications refusées.');
  });
  $$('#demo .chip').forEach(c => c.addEventListener('click', () => { unlockAudio(); simulate(c.dataset.sim); }));

  document.addEventListener('pointerdown', unlockAudio, { once: true });
}

function init() {
  initUI();
  renderChat();
  renderReminders();
  renderJournal();
  render();
  setAi('idle');
  go(wide.matches ? 'parler' : 'maison');
  fillModels(FALLBACK_MODELS);
  loadModels();
  loadVoices();
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = loadVoices;
  connectMQTT();
  setInterval(checkReminders, 15000);
  checkReminders();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
init();
