// Salas para jugar con amigos. El móvil de quien crea la sala reparte y decide; los demás solo envían su jugada.
(function () {
'use strict';
const G = Game, U = UI, app = U.app, esc = U.esc;
const PREFIX = 'latimba-v1-', TURN = 45, BETWEEN = 6, REBUY = 60;
const token = U.store.get('token', null) || (() => { const t = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join(''); U.store.set('token', t); return t; })();
const params = new URLSearchParams(location.search);
const local = location.protocol === 'file:' || location.hostname === 'localhost';
const peerOpts = () => local && params.get('ps') ? {host: 'localhost', port: +params.get('ps'), path: '/'} : {};
const clean = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12) || 'Jugador';
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), b => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('');

let H = null;   // estado del anfitrión
let me = null;  // estado de este dispositivo
let wake = null;
async function keepAwake() { try { wake = await navigator.wakeLock?.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) keepAwake(); });

function quit() {
  if (H) { clearTimeout(H.timer); clearInterval(H.beat); H.peer?.destroy(); H = null; }
  if (me) { clearInterval(me.beat); clearInterval(me.tick); clearTimeout(me.retry); me.dead = true; me.peer?.destroy(); me = null; }
  wake?.release?.(); wake = null;
  U.home();
}
function screen(html, handlers = {}) {
  U.leave('mp'); U.close(); app.className = '';
  app.innerHTML = `<div class="scroll">${html}</div>`;
  app.oninput = null;
  app.onclick = e => { const b = e.target.closest('[data-a]'); if (b) handlers[b.dataset.a]?.(b.dataset.v, b); };
}
const message = (title, text) => screen(`<h2>${title}</h2><p>${text}</p><button class="btn main" data-a="back" style="margin-top:14px">Volver al inicio</button>`, {back: quit});

// ---------- entrada ----------
function menu(code = '') {
  const name = U.store.get('name', '');
  const saved = U.store.get('mphost', null);
  screen(`<h1>Con amigos</h1><p class="muted">Una mesa de hasta 8. Cada uno ve solo sus cartas.</p>
    <h3>Tu nombre</h3><input type="text" id="name" maxlength="12" value="${esc(name)}" placeholder="Cómo te verán" autocomplete="off">
    <h3>Unirme a una sala</h3><input type="text" id="code" maxlength="4" value="${esc(code)}" placeholder="Código de 4 letras" autocomplete="off" autocapitalize="characters">
    <button class="btn main" data-a="join" style="margin-top:8px">Entrar</button>
    <h3>O monta tú la partida</h3><button class="btn" data-a="create">Crear sala</button>
    ${saved ? `<button class="btn" data-a="reopen">Reabrir mi sala ${esc(saved.code)}</button>` : ''}
    <button class="btn" data-a="back" style="margin-top:20px">Volver</button>`, {
    join: () => { const c = document.getElementById('code').value.trim().toUpperCase(); if (c.length !== 4) return document.getElementById('code').focus(); join(c, myName()); },
    create: () => host({code: newCode(), seats: [{token, name: myName()}], opts: {bots: true, level: 2, speed: 'turbo'}, T: null, phase: 'lobby'}),
    reopen: () => host(saved),
    back: quit
  });
}
function myName() { const n = clean(document.getElementById('name')?.value); U.store.set('name', n); return n; }

// ---------- anfitrión ----------
function host(state, tries = 0) {
  screen('<h2>Abriendo la sala…</h2><button class="btn" data-a="back">Cancelar</button>', {back: quit});
  H?.peer?.destroy();
  H = Object.assign(state, {conns: new Map(), seen: new Map(), timer: null, deadline: 0, waiting: H?.waiting || state.waiting || {}});
  const room = H;
  H.peer = new Peer(PREFIX + H.code, peerOpts());
  H.peer.on('open', () => {
    if (H !== room) return;
    keepAwake();
    me = {isHost: true, code: H.code, view: null, betTo: 0};
    me.tick = setInterval(countdown, 500);
    H.beat = setInterval(() => {
      let changed = false;
      for (const s of H.seats) if (s.token !== token && H.conns.has(s.token) && Date.now() - H.seen.get(s.token) > 14000) { H.conns.get(s.token).close(); H.conns.delete(s.token); changed = true; }
      if (changed) presenceChanged();
    }, 4000);
    if (H.phase === 'lobby') sendLobby(); else resumeGame();
  });
  H.peer.on('connection', conn => {
    let who = null;
    conn.on('data', m => {
      if (H !== room || !m || typeof m !== 'object') return;
      if (m.t === 'join' && typeof m.token === 'string' && m.token !== token) {
        let seat = H.seats.find(s => s.token === m.token);
        if (!seat) {
          if (H.phase !== 'lobby') return conn.send({t: 'no', why: 'La partida ya ha empezado.'});
          if (H.seats.length >= 8) return conn.send({t: 'no', why: 'La sala está llena.'});
          let name = clean(m.name); if (H.seats.some(s => s.name === name)) name = name.slice(0, 10) + ' ' + (H.seats.length + 1);
          seat = {token: m.token, name}; H.seats.push(seat);
        }
        who = m.token; H.conns.set(who, conn); H.seen.set(who, Date.now());
        presenceChanged();
      } else if (who && H.conns.get(who) === conn) {
        H.seen.set(who, Date.now());
        if (m.t === 'ping') conn.send({t: 'pong'});
        else handle(who, m);
      }
    });
    conn.on('close', () => { if (H === room && who && H.conns.get(who) === conn) { H.conns.delete(who); presenceChanged(); } });
  });
  H.peer.on('disconnected', () => { setTimeout(() => { if (H === room && !H.peer.destroyed) H.peer.reconnect(); }, 2000); });
  H.peer.on('error', e => {
    if (H !== room) return;
    if (e.type === 'unavailable-id' && tries < 5) return setTimeout(() => { if (H === room) host(state, tries + 1); }, 3000);
    if (!H.peer.open && !me) { quitSoft(); message('No se ha podido abrir la sala', 'Revisa tu conexión a internet y vuelve a intentarlo.'); }
  });
}
function quitSoft() { H?.peer?.destroy(); H = null; }
function presenceChanged() {
  if (H.phase === 'lobby') sendLobby();
  else {
    broadcast();
    // si el que tenía el turno se ha caído, no esperamos los 45 segundos
    const h = H.T.tables[0].hand;
    if (H.phase === 'hand' && h && !h.done && h.toAct !== null && H.seats[h.toAct]) loop();
  }
}
const online = s => s.token === token || H.conns.has(s.token);
function send(seatToken, msg) { if (seatToken === token) receive(msg); else H.conns.get(seatToken)?.send(msg); }
function sendLobby() {
  save();
  for (const s of H.seats) if (online(s)) send(s.token, {t: 'lobby', code: H.code, players: H.seats.map(p => ({name: p.name, on: online(p)})), opts: H.opts});
}
function save() { U.store.set('mphost', {code: H.code, seats: H.seats, opts: H.opts, T: H.T, phase: H.phase, waiting: H.waiting}); }
function startGame() {
  H.seats = H.seats.filter(online);
  const n = H.opts.bots ? 8 : H.seats.length;
  if (n < 2) return;
  const T = G.newTournament({players: n, difficulty: H.opts.level, speed: H.opts.speed});
  H.seats.forEach((s, i) => { T.players[i].name = s.name; });
  for (let i = H.seats.length; i < n; i++) if (H.seats.some(s => s.name === T.players[i].name) || T.players[i].name === 'Tú') T.players[i].name = 'Bot ' + i;
  H.T = T; H.waiting = {}; nextHand();
}
const isHuman = pid => pid < H.seats.length;
function after(ms, fn) { clearTimeout(H.timer); const room = H; H.timer = setTimeout(() => { if (H === room) fn(); }, ms); }
function nextHand() {
  const tb = H.T.tables[0];
  tb.hand = G.startHand(H.T, tb);
  H.phase = 'hand'; H.deadline = 0;
  if (!tb.hand) { H.T.finished = true; return over(); }
  loop();
}
function loop() {
  const T = H.T, h = T.tables[0].hand;
  clearTimeout(H.timer);
  if (h.done) { H.phase = 'between'; H.deadline = 0; broadcast(); return after(BETWEEN * 1000, endHand); }
  H.phase = 'hand';
  if (h.toAct === null) { H.deadline = 0; broadcast(); return after(1100, () => { G.advance(T, h); loop(); }); }
  const pid = h.toAct;
  if (!isHuman(pid)) { H.deadline = 0; broadcast(); return after(800, () => { G.act(T, h, AI.decide(T, h, pid, false)); loop(); }); }
  const wait = online(H.seats[pid]) ? TURN : 6;
  if (H.turnKey !== T.handNo + ':' + h.log.length || !H.turnEnd || wait < TURN) { H.turnKey = T.handNo + ':' + h.log.length; H.turnEnd = Date.now() + wait * 1000; }
  H.deadline = H.turnEnd;
  broadcast();
  after(Math.max(0, H.deadline - Date.now()), () => { G.act(T, h, {type: G.legal(T, h, pid).canCheck ? 'check' : 'fold'}); loop(); });
}
function handle(who, m) {
  const pid = H.seats.findIndex(s => s.token === who);
  if (pid < 0 || !H.T) return;
  const T = H.T, h = T.tables[0].hand;
  if (m.t === 'act' && H.phase === 'hand' && h && h.toAct === pid && m.key === T.handNo + ':' + h.log.length && ['fold', 'check', 'call', 'raise'].includes(m.type)) {
    G.act(T, h, {type: m.type, to: Number(m.to) || 0}); loop();
  } else if (m.t === 'rebuy' && H.phase === 'rebuy' && H.waiting[pid]) {
    if (m.k === 'r1' || m.k === 'r2') G.rebuy(T, pid, m.k);
    delete H.waiting[pid];
    if (!Object.keys(H.waiting).length) finishHand(); else broadcast();
  } else if (m.t === 'addon' && H.phase === 'break' && H.waiting[pid]) {
    if (m.yes) G.addon(T, pid);
    delete H.waiting[pid]; broadcast();
  }
}
function endHand() {
  const T = H.T, h = T.tables[0].hand;
  H.waiting = {};
  if (T.rebuysOpen) for (const pid of h.busted) if (isHuman(pid) && T.players[pid].stack === 0) H.waiting[pid] = true;
  if (Object.keys(H.waiting).length) { H.phase = 'rebuy'; H.deadline = Date.now() + REBUY * 1000; broadcast(); return after(REBUY * 1000, finishHand); }
  finishHand();
}
function finishHand() {
  clearTimeout(H.timer);
  const T = H.T, tb = T.tables[0], h = tb.hand, gone = [];
  H.waiting = {};
  if (h) for (const pid of h.busted) {
    if (T.players[pid].stack > 0) continue;
    const k = !isHuman(pid) && T.rebuysOpen && G.botRebuyChoice(T, pid);
    if (k) G.rebuy(T, pid, k); else gone.push({pid, start: h.p[pid].start});
  }
  G.eliminate(T, gone); tb.hand = null;
  if (T.finished) return over();
  const br = G.tick(T);
  if (br) {
    H.phase = 'break'; H.breakMin = br; H.deadline = Date.now() + br * 60000;
    if (T.breakLevel === 5) for (const p of G.alive(T)) if (isHuman(p.id) && !p.addon) H.waiting[p.id] = true;
    return broadcast();
  }
  nextHand();
}
function endBreak() {
  if (H.phase !== 'break') return;
  const T = H.T;
  if (T.breakLevel === 5) for (const p of G.alive(T)) if (!isHuman(p.id) && Math.random() < 0.9) G.addon(T, p.id);
  G.endBreak(T); H.waiting = {}; nextHand();
}
function over() { H.phase = 'over'; H.deadline = 0; H.T.finished = true; broadcast(); }
function resumeGame() {
  if (H.phase === 'hand') { H.turnEnd = 0; loop(); }
  else if (H.phase === 'between') { broadcast(); after(2000, endHand); }
  else if (H.phase === 'rebuy') { H.deadline = Date.now() + REBUY * 1000; broadcast(); after(REBUY * 1000, finishHand); }
  else broadcast();
}
// Lo que se envía a cada uno: nunca el mazo ni las cartas ajenas
function viewFor(pid) {
  const T = H.T, tb = T.tables[0], h = tb.hand;
  let hand = null;
  if (h) {
    const p = {};
    for (const id of h.order) {
      const x = h.p[id], show = id === pid || (!x.folded && (h.shown || (h.done && h.showdown)));
      p[id] = {hole: show ? x.hole : [null, null], folded: x.folded, allin: x.allin, street: x.street, total: x.total, last: x.last};
    }
    hand = {order: h.order, board: h.board, button: h.button, bet: h.bet, bb: h.bb, street: h.street, raises: h.raises, toAct: h.toAct, done: h.done, shown: h.shown, showdown: h.showdown, pots: h.pots, won: h.won, p};
  }
  const [sb, bb] = G.blinds(T), need = G.handsForLevel(T);
  const secs = Math.max(0, Math.round(need * 60 - (Date.now() - T.levelStarted) / 1000));
  return {t: 'view', me: pid, phase: H.phase, hand,
    table: {seats: tb.seats},
    players: T.players.map((p, i) => ({name: p.name, stack: p.stack, kos: p.kos, out: p.out, place: p.place, addon: p.addon, off: !!H.seats[i] && !online(H.seats[i])})),
    clock: {level: T.level + 1, sb, bb, next: T.speed === 'real' ? `${(secs / 60) | 0}:${String(secs % 60).padStart(2, '0')}` : `${Math.max(1, need - T.handsInLevel)} ${need - T.handsInLevel <= 1 ? 'mano' : 'manos'}`, left: G.alive(T).length, of: T.entries, pool: T.pool},
    left: H.deadline ? Math.max(0, H.deadline - Date.now()) : 0,
    key: h ? T.handNo + ':' + h.log.length : '',
    legal: h && !h.done && h.toAct === pid ? G.legal(T, h, pid) : null,
    ask: H.waiting[pid] ? H.phase : '', pending: Object.keys(H.waiting).length, breakMin: H.breakMin, breakLevel: T.breakLevel,
    results: H.phase === 'over' ? G.results(T) : null};
}
function broadcast() {
  save();
  H.seats.forEach((s, pid) => { if (online(s)) send(s.token, viewFor(pid)); });
}

// ---------- invitado ----------
function join(code, name) {
  if (me) { clearInterval(me.beat); clearInterval(me.tick); clearTimeout(me.retry); me.dead = true; me.peer?.destroy(); }
  me = {isHost: false, code, name, view: null, betTo: 0, last: Date.now(), joined: false, fails: 0};
  screen('<h2>Entrando…</h2><button class="btn" data-a="back">Cancelar</button>', {back: quit});
  keepAwake();
  me.tick = setInterval(countdown, 500);
  connect(me);
  me.beat = setInterval(() => {
    if (me.conn?.open) me.conn.send({t: 'ping'});
    if (Date.now() - me.last > (me.joined ? 14000 : 9000)) reconnect(me);
  }, 4000);
}
function connect(s) {
  s.peer?.destroy();
  s.peer = new Peer(peerOpts());
  s.last = Date.now();
  s.peer.on('open', () => {
    if (s.dead) return;
    const conn = s.conn = s.peer.connect(PREFIX + s.code, {reliable: true});
    conn.on('open', () => conn.send({t: 'join', token, name: s.name}));
    conn.on('data', m => { if (s.dead || s.conn !== conn) return; s.last = Date.now(); s.joined = true; s.fails = 0; receive(m); });
    conn.on('close', () => { if (!s.dead && s.conn === conn) reconnect(s); });
  });
  s.peer.on('error', () => { if (!s.dead) reconnect(s); });
}
function reconnect(s) {
  if (s.dead || s.retry) return;
  s.fails++;
  if (!s.joined && s.fails > 2) { const c = s.code; quitGuest(); return message('No encuentro la sala ' + esc(c), 'Comprueba el código y que quien la creó tenga el juego abierto. Algunas redes móviles bloquean la conexión: probad con la misma wifi.'); }
  if (s.joined) { const el = document.getElementById('net'); if (el) el.textContent = 'Reconectando…'; }
  s.last = Date.now();
  s.retry = setTimeout(() => { s.retry = null; if (!s.dead) connect(s); }, 2500);
}
function quitGuest() { if (me) { clearInterval(me.beat); clearInterval(me.tick); clearTimeout(me.retry); me.dead = true; me.peer?.destroy(); me = null; } }

// ---------- pantalla (anfitrión e invitados) ----------
function receive(m) {
  if (!me) return;
  if (m.t === 'no') { quitGuest(); return message('No puedes entrar', esc(m.why)); }
  if (m.t === 'lobby') return lobby(m);
  if (m.t === 'view') {
    const myTurn = m.legal && me.view?.key !== m.key;
    if (me.view?.key !== m.key) me.betTo = 0;
    me.view = m; me.end = m.left ? Date.now() + m.left : 0;
    if (myTurn) U.beep(880);
    draw();
  }
}
function invite() {
  const u = new URL(location.href); u.search = ''; u.searchParams.set('sala', me.code); u.hash = '';
  return u.href;
}
function lobby(m) {
  const share = location.protocol !== 'file:';
  const opt = (k, list) => `<div class="seg">${list.map(([v, l]) => `<button data-a="opt" data-v="${k}:${v}" aria-pressed="${String(m.opts[k]) === String(v)}">${l}</button>`).join('')}</div>`;
  screen(`<h2>Sala</h2><div class="code">${esc(m.code)}</div>
    ${share ? `<button class="btn" data-a="copy">Copiar enlace de invitación</button><p class="hint" id="link"></p>` : '<div class="warn">Estás abriendo el juego desde un archivo del PC. Tus amigos solo pueden entrar si la carpeta está subida a internet.</div>'}
    <h3>Jugadores (${m.players.length} de 8)</h3><ul class="people">${m.players.map((p, i) => `<li>${esc(p.name)}${i === 0 ? ' (crea la sala)' : ''}${p.on ? '' : ' (sin conexión)'}</li>`).join('')}</ul>
    ${me.isHost ? `<h3>Huecos libres</h3>${opt('bots', [[true, 'Llenar con bots'], [false, 'Solo amigos']])}
      ${m.opts.bots ? `<h3>Nivel de los bots</h3>${opt('level', [1,2,3,4,5].map(v => [v, U.DIFF[v][0]]))}` : ''}
      <h3>Ciegas</h3>${opt('speed', [['turbo', 'Relámpago'], ['normal', 'Normal'], ['real', 'Reloj real']])}
      <button class="btn main" data-a="start" style="margin-top:16px" ${!m.opts.bots && m.players.length < 2 ? 'disabled' : ''}>Repartir</button>
      <p class="hint">No cierres ni bloquees este móvil: es el que reparte las cartas.</p>`
    : '<p>Esperando a que repartan…</p>'}
    <button class="btn" data-a="back" style="margin-top:14px">Salir</button>`, {
    copy: async () => { const link = invite(); try { await navigator.clipboard.writeText(link); document.getElementById('link').textContent = 'Copiado. Pégalo en vuestro grupo.'; } catch { document.getElementById('link').textContent = link; } },
    opt: v => { const [k, x] = v.split(':'); H.opts[k] = k === 'bots' ? x === 'true' : k === 'level' ? +x : x; sendLobby(); },
    start: startGame,
    back: () => { if (me.isHost) U.store.del('mphost'); quit(); }
  });
}
function sendAction(msg) { if (me.isHost) handle(token, msg); else me.conn?.open && me.conn.send(msg); }
function draw() {
  const v = me.view;
  if (!document.getElementById('mpdock')) {
    U.leave('mp'); U.close();
    app.className = 'playing' + (U.cfg.four ? ' four' : '');
    app.innerHTML = '<header class="clock" id="clock"></header><section class="table" id="table"></section><footer class="dock" id="mpdock"></footer>';
  }
  app.onclick = click;
  app.oninput = e => { if (e.target.id === 'bet') setBet(+e.target.value, true); };
  const c = v.clock, T = {players: v.players}, tb = {seats: v.table.seats, hand: v.hand};
  document.getElementById('clock').innerHTML = `<div><span>Nivel</span><b>${c.level}</b></div><div><span>Ciegas</span><b>${U.short(c.sb)}/${U.short(c.bb)}</b></div><div><span>Suben en</span><b>${c.next}</b></div><div><span>Quedan</span><b>${c.left}/${c.of}</b></div><div><span>Premios</span><b>${U.eur(c.pool)}</b></div><button data-a="menu" aria-label="Menú">☰</button>`;
  document.getElementById('table').innerHTML = U.drawTable(T, tb, v.me, 'Sala ' + me.code);
  dock();
}
function dock() {
  const v = me.view, el = document.getElementById('mpdock'), h = v.hand, P = v.players[v.me];
  const info = (a, b = '') => `<div class="info"><span id="net">${a}</span><span>${b}</span></div>`;
  if (v.phase === 'over') {
    const R = v.results, row = R.rows.find(r => r.id === v.me);
    el.innerHTML = `${info(P.place === 1 ? '¡Has ganado!' : `Has quedado ${P.place}º de ${v.clock.of}`, `Balance ${row.total - row.spent >= 0 ? '+' : ''}${U.eur(row.total - row.spent)}`)}<button class="btn main" data-a="results">Ver premios</button><button class="btn" data-a="leave">Salir</button>`;
    return;
  }
  if (v.phase === 'rebuy') {
    el.innerHTML = v.ask ? `${info('Te has quedado sin fichas', '<span id="count"></span>')}<div class="row"><button class="btn main" data-a="rebuy" data-v="r1">8.000 por 10 €</button><button class="btn main" data-a="rebuy" data-v="r2">4.000 por 6 €</button></div><button class="btn" data-a="rebuy" data-v="no">No recompro</button>`
      : info('Esperando las recompras', '<span id="count"></span>');
    return countdown();
  }
  if (v.phase === 'break') {
    el.innerHTML = `${info(`Descanso de ${v.breakMin} minutos`, '<span id="count"></span>')}
      ${v.ask ? '<div class="row"><button class="btn main" data-a="addon" data-v="1">Add-on: 7.000 por 6 €</button><button class="btn" data-a="addon" data-v="0">Sin add-on</button></div>' : P.addon && v.breakLevel === 5 ? '<p>Add-on hecho.</p>' : ''}
      ${me.isHost ? `<button class="btn ${v.ask ? '' : 'main'}" data-a="resume">Volver a jugar${v.pending ? ` (faltan ${v.pending} por decidir)` : ''}</button>` : '<p class="muted">Quien creó la sala reanuda la partida.</p>'}`;
    return countdown();
  }
  const mine = h && h.p[v.me];
  if (!h || !v.legal) {
    const turn = h && !h.done && h.toAct !== null ? 'Le toca a ' + esc(v.players[h.toAct].name) : h && h.done ? 'Siguiente mano enseguida' : 'Repartiendo';
    el.innerHTML = info(P.out ? `Eliminado, quedaste ${P.place}º. Puedes seguir mirando.` : mine && !h.done ? U.handName(h, v.me) : '', turn) + (P.out ? '<button class="btn" data-a="leave">Salir</button>' : '');
    return;
  }
  const L = v.legal, pot = h.order.reduce((s, p) => s + h.p[p].total, 0);
  const half = f => h.bet + Math.round((pot + L.toCall) * f / 100) * 100;
  const clamp = x => Math.max(L.minTo, Math.min(L.maxTo, Math.round(x / 100) * 100));
  me.betTo = clamp(me.betTo || (h.street === 0 ? (h.raises ? h.bet * 3 : h.bb * 3) : h.bet ? h.bet * 3 : pot * 0.6));
  el.innerHTML = `${info(U.handName(h, v.me), 'Tu turno: <span id="count"></span>')}
    ${L.canRaise ? `<div class="presets">${[['Mín', L.minTo], ['½ bote', half(0.5)], ['¾ bote', half(0.75)], ['Bote', half(1)], ['All-in', L.maxTo]].map(([l, x]) => `<button data-a="preset" data-v="${x}">${l}</button>`).join('')}</div>
    <div class="slider"><button data-a="minus" aria-label="Apostar menos">−</button><input type="range" id="bet" min="${L.minTo}" max="${L.maxTo}" step="100" value="${me.betTo}" aria-label="Cantidad a apostar"><button data-a="plus" aria-label="Apostar más">+</button></div>` : ''}
    <div class="actions"><button class="fold" data-a="fold">Retirarse</button><button class="call" data-a="call">${L.canCheck ? 'Pasar' : 'Igualar ' + U.short(L.toCall)}</button><button class="raise" data-a="raise" id="raiseBtn" ${L.canRaise ? '' : 'disabled'}>${raiseLabel()}</button></div>`;
  countdown();
}
function raiseLabel() {
  const v = me.view, L = v.legal;
  return !L.canRaise ? 'Subir' : me.betTo >= L.maxTo ? `All-in ${U.short(L.maxTo)}` : `${v.hand.bet === 0 ? 'Apostar' : 'Subir a'} ${U.short(me.betTo)}`;
}
function setBet(x, slider) {
  const L = me.view.legal; if (!L) return;
  me.betTo = Math.max(L.minTo, Math.min(L.maxTo, Math.round(x / 100) * 100));
  const r = document.getElementById('bet'); if (r && !slider) r.value = me.betTo;
  document.getElementById('raiseBtn').textContent = raiseLabel();
}
function countdown() {
  const el = document.getElementById('count'); if (!el || !me?.end) return;
  const s = Math.max(0, Math.ceil((me.end - Date.now()) / 1000));
  el.textContent = s >= 90 ? `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}` : `${s} s`;
}
function click(e) {
  const b = e.target.closest('[data-a]'); if (!b || !me?.view) return;
  const a = b.dataset.a, v = me.view, x = b.dataset.v;
  const act = (type, to) => { if (!v.legal || me.sent === v.key) return; me.sent = v.key; setTimeout(() => { if (me) me.sent = ''; }, 1500); sendAction({t: 'act', key: v.key, type, to}); };
  if (a === 'fold') act(v.legal?.canCheck ? 'check' : 'fold');
  else if (a === 'call') act(v.legal?.canCheck ? 'check' : 'call');
  else if (a === 'raise') act('raise', me.betTo);
  else if (a === 'preset') setBet(+x);
  else if (a === 'minus') setBet(me.betTo - v.hand.bb);
  else if (a === 'plus') setBet(me.betTo + v.hand.bb);
  else if (a === 'rebuy') sendAction({t: 'rebuy', k: x});
  else if (a === 'addon') sendAction({t: 'addon', yes: x === '1'});
  else if (a === 'resume') endBreak();
  else if (a === 'leave') { if (me.isHost && v.phase === 'over') U.store.del('mphost'); quit(); }
  else if (a === 'results') {
    const R = v.results;
    U.openSheet(`<h2>Premios de un bote de ${U.eur(R.pool)}</h2><table class="list"><tr><th></th><th>Jugador</th><th>KOs</th><th>Premio</th></tr>${R.rows.map(r => `<tr class="${r.id === v.me ? 'me' : ''}"><td>${r.place}º</td><td>${esc(r.name)}${r.byKo ? ' (más KOs)' : ''}</td><td>${r.kos}</td><td>${r.total ? U.eur(r.total) : ''}</td></tr>`).join('')}</table>`);
  }
  else if (a === 'menu') {
    U.openSheet(`<h2>Sala ${esc(me.code)}</h2><p>${me.isHost ? 'Tú repartes: si sales, la partida se para hasta que reabras la sala.' : 'Si sales, puedes volver a entrar con el mismo código.'}</p><button class="btn" data-a="help">Manos, reglas y ciegas</button><button class="btn" data-a="out">Salir de la partida</button>`, {help: U.help, out: quit});
  }
}
window.MP = {menu};
if (params.get('sala') && !window.claude) menu(params.get('sala').toUpperCase().slice(0, 4));
})();
