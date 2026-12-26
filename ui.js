(function () {
'use strict';
const C = Cards, G = Game, A = AI;
const app = document.getElementById('app'), sheet = document.getElementById('sheet'), panel = sheet.firstElementChild;
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem('timba.' + k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('timba.' + k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem('timba.' + k); } catch {} }
};
const cfg = Object.assign({difficulty: 2, players: 24, speed: 'turbo', coach: 'always', pace: 'normal', four: false, sound: false}, store.get('cfg', {}));
let T = null, timer = null, screen = 'home', betTo = 0, coachBox = null, skipping = false, clockTimer = null;
const saveCfg = () => store.set('cfg', cfg);
const save = () => { if (T) store.set('game', T); };
const fmt = n => n >= 100000 ? Math.round(n / 1000) + 'k' : n.toLocaleString('es-ES');
const short = n => n >= 10000 ? (Math.round(n / 100) / 10).toLocaleString('es-ES') + 'k' : n.toLocaleString('es-ES');
const eur = n => (Math.round(n * 100) / 100).toLocaleString('es-ES', {maximumFractionDigits: 2}) + ' €';
const DIFF = {1: ['Principiante', 'Paga casi todo y rara vez sube. Para aprender.'], 2: ['Aficionado', 'El nivel típico de una timba entre amigos.'], 3: ['Avanzado', 'Selecciona manos, usa la posición y calcula el bote.'], 4: ['Experto', 'Además farolea, roba ciegas y tiende trampas.'], 5: ['Mezclado', 'Cada rival tiene un nivel distinto, como en la vida real.']};
const card = (c, cls = '') => c === null ? `<span class="card back ${cls}"></span>` :
  `<span class="card ${cls} ${'shdc'[c & 3]}" aria-label="${C.label(c >> 2)} de ${['picas','corazones','diamantes','tréboles'][c & 3]}">${C.label(c >> 2)}<i>${C.SUITS[c & 3]}\uFE0E</i></span>`;
const chipClass = v => v >= 1000 ? 'c1000' : v >= 500 ? 'c500' : v >= 200 ? 'c200' : 'c100';

let audio = null;
function beep(f = 660, d = 0.07) {
  if (!cfg.sound) return;
  try { audio = audio || new AudioContext(); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; g.gain.value = 0.06; o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + d); } catch {}
}
function stop() { clearTimeout(timer); timer = null; }
function later(fn, ms) { stop(); timer = setTimeout(fn, ms); }
const pace = ms => skipping ? 0 : cfg.pace === 'fast' ? ms * 0.35 : ms;

function openSheet(html, handlers = {}, dismiss = true) {
  panel.innerHTML = html + (dismiss ? '<button class="btn" data-a="close" style="margin-top:12px">Cerrar</button>' : '');
  sheet.hidden = false; panel.scrollTop = 0;
  sheet.dataset.dismiss = dismiss ? '1' : '';
  panel.onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'close') return closeSheet();
    handlers[b.dataset.a]?.(b.dataset.v, b);
  };
}
function closeSheet() { sheet.hidden = true; if (screen === 'game' && T && !T.wait) later(step, pace(400)); }
sheet.addEventListener('click', e => { if (e.target === sheet && sheet.dataset.dismiss) closeSheet(); });

// ---------- portada ----------
function home() {
  stop(); clearInterval(clockTimer); screen = 'home'; sheet.hidden = true;
  app.className = cfg.four ? 'four' : '';
  const saved = store.get('game', null), errors = store.get('errors', []);
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<button data-a="set" data-k="${key}" data-v="${v}" aria-pressed="${String(cfg[key]) === String(v)}">${l}</button>`).join('')}</div>`;
  const stacks = [[100, 10], [200, 5], [500, 4], [1000, 2]].map(([v, n]) => `<div class="stack"><div class="pile">${`<span class="disc c${v}"></span>`.repeat(n)}</div><span class="num">${n}×${v}</span></div>`).join('');
  app.innerHTML = `<div class="scroll">
    <h1>La Timba</h1><p class="muted">Torneo de Hold'em sin límite con tus reglas. Gratis y con dinero de mentira.</p>
    <div class="stacks" aria-label="Stack inicial de 6.000 fichas">${stacks}</div>
    ${saved && !saved.finished && !saved.players[0].out ? `<h3>Partida a medias</h3><button class="btn main" data-a="resume">Continuar<small>Nivel ${saved.level + 1}, quedan ${saved.players.filter(p => !p.out).length} jugadores</small></button>` : ''}
    <h3>Rivales</h3>${seg('difficulty', [1,2,3,4,5].map(v => [v, DIFF[v][0]]))}<p class="hint">${DIFF[cfg.difficulty][1]}</p>
    <h3>Formato</h3>${seg('players', [[24, 'Torneo de 24'], [8, 'Una mesa de 8']])}<p class="hint">${cfg.players == 24 ? '3 mesas de 8 que se van juntando.' : 'Mismas reglas, partida más corta.'}</p>
    <h3>Ritmo de las ciegas</h3>${seg('speed', [['turbo', 'Relámpago'], ['normal', 'Normal'], ['real', 'Reloj real']])}<p class="hint">${cfg.speed === 'turbo' ? 'Suben cada 3 o 4 manos.' : cfg.speed === 'normal' ? 'Suben cada 6 u 8 manos.' : '25 minutos por nivel y 20 a partir del sexto.'}</p>
    <h3>Entrenador</h3>${seg('coach', [['always', 'Cada jugada'], ['errors', 'Solo fallos'], ['end', 'Al final'], ['off', 'Apagado']])}
    <p class="hint"></p>
    <button class="btn main" data-a="start">Empezar torneo<small>Entrada ficticia de 12 €</small></button>
    <button class="btn" data-a="friends">Jugar con amigos<small>Cada uno en su móvil, con un código de sala</small></button>
    <h3>Aprender</h3>
    <button class="btn" data-a="drill">Repasar mis fallos (${errors.length})</button>
    <button class="btn" data-a="help">Manos, reglas y ciegas</button>
    <button class="btn" data-a="stats">Mi historial</button>
  </div>`;
  app.onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'set') { const k = b.dataset.k; cfg[k] = ['difficulty', 'players'].includes(k) ? +b.dataset.v : b.dataset.v; saveCfg(); const top = app.firstElementChild.scrollTop; home(); app.firstElementChild.scrollTop = top; }
    else if (a === 'start') {
      const go = () => { T = G.newTournament(cfg); T.wait = null; T.reviews = []; save(); sheet.hidden = true; table(); step(); };
      if (saved && !saved.finished && !saved.players[0].out) openSheet('<h2>Ya tienes una partida a medias</h2><p>Si empiezas otra, la anterior se borra.</p><button class="btn main" data-a="go">Empezar de cero</button>', {go});
      else go();
    }
    else if (a === 'resume') { T = saved; table(); resume(); }
    else if (a === 'friends') {
      if (window.claude || !window.MP) openSheet('<h2>Jugar con amigos</h2><p>Las salas no funcionan dentro de Claude, porque aquí los móviles no pueden conectarse entre sí. Funcionan en la versión web del juego (la carpeta La Timba subida a internet).</p>');
      else MP.menu();
    }
    else if (a === 'help') help();
    else if (a === 'stats') stats();
    else if (a === 'drill') drill();
  };
}
function resume() {
  if (T.wait === 'rebuy') return askRebuy();
  if (T.wait === 'break') return showBreak();
  if (T.wait === 'over') return showOver();
  step();
}

// ---------- mesa ----------
const POS = [[50, 87], [13, 72], [10, 47], [14, 22], [50, 9], [86, 22], [90, 47], [87, 72]];
const BETPOS = [[50, 66], [31, 63], [28, 50], [30, 27], [50, 22], [70, 27], [72, 50], [69, 63]];
function table() {
  screen = 'game'; coachBox = null; skipping = false;
  app.className = 'playing' + (cfg.four ? ' four' : '');
  app.innerHTML = `<header class="clock" id="clock"></header><section class="table" id="table"></section><footer class="dock" id="dock"></footer>`;
  app.onclick = e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const a = b.dataset.a;
    if (a === 'menu') menu();
    else if (a === 'fold') heroAct({type: 'fold'});
    else if (a === 'call') heroAct({type: 'call'});
    else if (a === 'raise') heroAct({type: 'raise', to: betTo});
    else if (a === 'preset') setBet(+b.dataset.v);
    else if (a === 'minus') setBet(betTo - stepSize());
    else if (a === 'plus') setBet(betTo + stepSize());
    else if (a === 'hint') hint();
    else if (a === 'next') endRound();
    else if (a === 'skip') { skipping = true; render(); later(step, 0); }
  };
  app.oninput = e => { if (e.target.id === 'bet') setBet(+e.target.value, true); };
  clearInterval(clockTimer);
  clockTimer = setInterval(() => { if (screen === 'game' && T && T.speed === 'real') clock(); }, 1000);
}
const myTable = () => G.tableOf(T, 0);
function clock() {
  const [sb, bb] = G.blinds(T), need = G.handsForLevel(T);
  let next;
  if (T.speed === 'real') { const s = Math.max(0, Math.round(need * 60 - (Date.now() - T.levelStarted) / 1000)); next = `${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`; }
  else next = `${Math.max(1, need - T.handsInLevel)} ${need - T.handsInLevel <= 1 ? 'mano' : 'manos'}`;
  document.getElementById('clock').innerHTML = `<div><span>Nivel</span><b>${T.level + 1}</b></div><div><span>Ciegas</span><b>${short(sb)}/${short(bb)}</b></div>
    <div><span>Suben en</span><b>${next}</b></div><div><span>Quedan</span><b>${G.alive(T).length}/${T.entries}</b></div><div><span>Premios</span><b>${eur(T.pool)}</b></div><button data-a="menu" aria-label="Menú">☰</button>`;
}
function render() {
  if (screen !== 'game') return;
  clock();
  const tb = myTable() || T.tables[0];
  document.getElementById('table').innerHTML = drawTable(T, tb, 0, T.note || '');
  dock(tb.hand);
}
const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// Dibuja la mesa vista por el jugador `me` (sirve para solitario y para salas)
function drawTable(T, tb, me, note) {
  const h = tb.hand;
  const mySeat = Math.max(0, tb.seats.indexOf(me));
  let html = '<div class="felt"></div>';
  for (let i = 0; i < 8; i++) {
    const seat = (mySeat + i) % 8, pid = tb.seats[seat];
    if (pid === null) continue;
    const P = T.players[pid], x = h && h.p[pid], mine = pid === me;
    const win = h && h.done && h.won[pid];
    const reveal = x && !x.folded && (h.shown || (h.done && h.showdown));
    let cards = '';
    if (x && mine) cards = x.hole.map(c => card(c, 'big' + (x.folded ? ' dim' : ''))).join('');
    else if (x && !x.folded) cards = x.hole.map(c => card(reveal ? c : null, 'mini')).join('');
    html += `<div class="seat ${mine ? 'me' : ''} ${x && x.folded ? 'out' : ''} ${h && h.toAct === pid ? 'turn' : ''} ${win ? 'win' : ''}" style="left:${POS[i][0]}%;top:${POS[i][1]}%">
      <div class="cards">${cards}</div>
      <div class="tag">${h && h.button === seat ? '<span class="dealer" title="Botón">D</span>' : ''}<div class="n">${mine ? 'Tú' : esc(P.name)}${P.kos ? ` ☠${P.kos}` : ''}${P.off ? ' (sin red)' : ''}</div><b>${P.stack === 0 && x && !h.done ? 'All-in' : short(P.stack)}</b>
      ${win ? `<span class="act">+${short(h.won[pid])}</span>` : x && x.last && !h.done ? `<span class="act">${x.last}</span>` : ''}</div></div>`;
    if (x && x.street > 0 && !h.done) html += `<div class="bet" style="left:${BETPOS[i][0]}%;top:${BETPOS[i][1]}%"><span class="chip ${chipClass(x.street)}"></span>${short(x.street)}</div>`;
  }
  if (h) {
    const board = [0,1,2,3,4].map(i => i < h.board.length ? card(h.board[i]) : '<span class="card empty"></span>').join('');
    const pot = h.order.reduce((s, p) => s + h.p[p].total, 0);
    html += `<div class="center"><div class="pot">Bote ${fmt(pot)}</div><div class="board">${board}</div><div class="msg">${h.done ? resultText(T, h, me) : esc(note)}</div></div>`;
  }
  return html;
}
function resultText(T, h, me) {
  const who = p => p === me ? 'tú' : esc(T.players[p].name);
  return h.pots.map((pt, i) => {
    const names = pt.win.map(who).join(' y ');
    const verb = pt.win.length > 1 ? 'se reparten' : pt.win[0] === me ? 'ganas' : 'gana';
    const line = `${names} ${verb} ${short(pt.amt)}${h.showdown ? ' con ' + C.handName(pt.best).toLowerCase() : ''}`;
    const label = h.pots.length > 1 ? (i ? 'Bote lateral: ' : 'Principal: ') : '';
    return label + (label ? line : line[0].toUpperCase() + line.slice(1));
  }).join('<br>');
}
const coachHtml = r => `<div class="coach ${r.grade}" role="status"><b>${{ok: '✓ Bien.', meh: '! Mejorable.', bad: '✕ Error.', tip: 'Pista.'}[r.grade]}</b>${r.street === undefined ? '' : `<span style="opacity:.65">${['Antes del flop', 'En el flop', 'En el turn', 'En el river'][r.street]}:</span> `}${r.text}</div>`;
function handName(h, me = 0) {
  const x = h.p[me]; if (!x || x.folded) return '';
  if (!h.board.length) {
    const [a, b] = x.hole.map(c => c >> 2).sort((m, n) => n - m);
    if (a === b) return 'Pareja en mano';
    return `${C.label(a)} y ${C.label(b)}${(x.hole[0] & 3) === (x.hole[1] & 3) ? ' del mismo palo' : ''}`;
  }
  const d = C.draws(x.hole, h.board);
  return C.handName(C.evaluate(x.hole.concat(h.board))) + (d.flush ? ', proyecto de color' : '') + (d.open ? ', escalera abierta' : d.gut ? ', escalera interior' : '');
}
function dock(h) {
  const el = document.getElementById('dock'); if (!el) return;
  const show = coachBox && (cfg.coach === 'always' || coachBox.grade === 'tip' || (cfg.coach === 'errors' && coachBox.grade !== 'ok'));
  const box = show ? coachHtml(coachBox) : '';
  if (!h) { el.innerHTML = box; return; }
  if (h.done) {
    const list = cfg.coach === 'off' || cfg.coach === 'end' ? [] : (h.reviews || []).filter(r => cfg.coach === 'always' || r.grade !== 'ok');
    el.innerHTML = list.slice(-2).map(coachHtml).join('') + `<button class="btn main" data-a="next">Siguiente mano</button>`;
    return;
  }
  if (h.toAct !== 0) {
    const out = !h.p[0] || h.p[0].folded;
    el.innerHTML = box + `<div class="info"><span>${handName(h)}</span><span>${h.toAct !== null ? 'Piensa ' + T.players[h.toAct].name : 'Repartiendo'}</span></div>` +
      (out && !skipping ? '<button class="btn" data-a="skip">Saltar al final de la mano</button>' : '');
    return;
  }
  const L = G.legal(T, h, 0), pot = G.potTotal(h);
  betTo = Math.max(L.minTo, Math.min(L.maxTo, Math.round((betTo || defaultBet(h, L)) / 100) * 100));
  const allInCall = L.toCall >= T.players[0].stack;
  const half = f => h.bet + Math.round((pot + L.toCall) * f / 100) * 100;
  const presets = h.street === 0 && h.raises === 0 ? [['Mín', L.minTo], ['2,5 cg', h.bb * 2.5], ['3 cg', h.bb * 3], ['Bote', half(1)], ['All-in', L.maxTo]] : [['Mín', L.minTo], ['½ bote', half(0.5)], ['¾ bote', half(0.75)], ['Bote', half(1)], ['All-in', L.maxTo]];
  el.innerHTML = box + `<div class="info"><span>${handName(h)}</span><span>${L.toCall ? `Igualar es el ${Math.round(L.toCall / (pot + L.toCall) * 100)} % del bote final` : ''}</span><button data-a="hint" style="color:var(--gold);font-weight:600">Pista</button></div>
    ${L.canRaise ? `<div class="presets">${presets.map(([l, v]) => `<button data-a="preset" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="slider"><button data-a="minus" aria-label="Apostar menos">−</button><input type="range" id="bet" min="${L.minTo}" max="${L.maxTo}" step="100" value="${betTo}" aria-label="Cantidad a apostar"><button data-a="plus" aria-label="Apostar más">+</button></div>` : ''}
    <div class="actions"><button class="fold" data-a="fold">Retirarse</button><button class="call" data-a="call">${L.canCheck ? 'Pasar' : (allInCall ? 'All-in ' : 'Igualar ') + short(L.toCall)}</button>
    <button class="raise" data-a="raise" id="raiseBtn" ${L.canRaise ? '' : 'disabled'}>${raiseLabel(h, L)}</button></div>`;
}
const raiseLabel = (h, L) => !L.canRaise ? 'Subir' : betTo >= L.maxTo ? `All-in ${short(L.maxTo)}` : `${h.bet === 0 ? 'Apostar' : 'Subir a'} ${short(betTo)}`;
function defaultBet(h, L) { return h.street === 0 ? (h.raises ? h.bet * 3 : h.bb * 2.5 + 0) : h.bet ? h.bet * 3 : Math.round(G.potTotal(h) * 0.6 / 100) * 100; }
const stepSize = () => { const h = myTable().hand; return Math.max(100, h.bb > 1000 ? h.bb / 2 : h.bb); };
function setBet(v, fromSlider) {
  const h = myTable().hand, L = G.legal(T, h, 0);
  betTo = Math.max(L.minTo, Math.min(L.maxTo, Math.round(v / 100) * 100));
  const r = document.getElementById('bet'); if (r && !fromSlider) r.value = betTo;
  document.getElementById('raiseBtn').textContent = raiseLabel(h, L);
}

// ---------- flujo ----------
function step() {
  stop();
  if (screen !== 'game' || !sheet.hidden) return;
  const tb = myTable();
  let h = tb.hand;
  if (!h) {
    skipping = false; coachBox = null; betTo = 0;
    h = tb.hand = G.startHand(T, tb);
    if (!h) return endRound();
    h.reviews = [];
    save(); render(); return later(step, pace(700));
  }
  if (h.done) { render(); save(); if (skipping) skipping = false; return; }
  if (h.toAct === 0) { skipping = false; T.note = T.note || ''; render(); beep(880); return; }
  if (h.toAct === null) { G.advance(T, h); T.note = ''; render(); save(); return later(step, pace(h.done ? 200 : 900)); }
  const pid = h.toAct;
  render();
  later(() => {
    G.act(T, h, A.decide(T, h, pid, false));
    beep(330, 0.03); save(); render();
    later(step, pace(h.toAct === null && !h.done ? 700 : 150));
  }, pace(520));
}
function record(h, action) {
  if (cfg.coach === 'off') return;
  const adv = A.advise(T, h, 0, 2500), r = A.review(T, h, 0, action, adv);
  h.reviews.push(r); coachBox = r;
  const s = store.get('stats', {n: 0, ok: 0, meh: 0, bad: 0, tags: {}, games: []});
  s.n++; s[r.grade]++; if (r.tag) s.tags[r.tag] = (s.tags[r.tag] || 0) + 1; store.set('stats', s);
  if (r.grade !== 'ok') {
    const x = h.p[0], L = adv.s.L;
    T.reviews.push({grade: r.grade, tag: r.tag, hand: T.handNo + 1, hole: x.hole, board: h.board.slice(), text: r.text});
    if (r.grade === 'bad' || r.tag !== 'tamaño') {
      const list = store.get('errors', []);
      list.unshift({hole: x.hole, board: h.board.slice(), pos: A.posName(h, 0), pot: G.potTotal(h), toCall: L.toCall, bb: h.bb, bbs: Math.round(adv.s.bbs), opps: adv.s.opps.length, rec: adv.type, raised: adv.s.raised, limpers: adv.s.limpers, text: adv.why, tag: r.tag, hits: 0});
      store.set('errors', list.slice(0, 60));
    }
  }
}
function heroAct(action) {
  const h = myTable().hand;
  if (!h || h.toAct !== 0) return;
  const L = G.legal(T, h, 0);
  if (action.type === 'fold' && L.canCheck) {
    return openSheet('<h2>Puedes pasar gratis</h2><p>Nadie ha apostado: retirarte ahora no te ahorra ninguna ficha.</p><button class="btn main" data-a="check">Mejor paso</button><button class="btn" data-a="force">Retirarme igualmente</button>', {
      check: () => { sheet.hidden = true; heroAct({type: 'call'}); }, force: () => { sheet.hidden = true; doAct(h, action); }});
  }
  doAct(h, action.type === 'call' && L.canCheck ? {type: 'check'} : action);
}
function doAct(h, action) {
  record(h, action);
  G.act(T, h, action); betTo = 0; beep(520, 0.04); save(); render();
  later(step, pace(450));
}
function hint() {
  const h = myTable().hand, a = A.advise(T, h, 0, 3000);
  const verb = {fold: 'Retírate', check: 'Pasa', call: 'Iguala', raise: a.to >= a.s.L.maxTo ? 'Ve all-in' : `${h.bet ? 'Sube a' : 'Apuesta'} ${short(a.to)}`}[a.type];
  coachBox = {grade: 'tip', text: `<b>${verb}.</b> ${a.why} <span style="opacity:.7">Ganas aproximadamente el ${Math.round(a.eq * 100)} % de las veces.</span>`};
  render();
}

// Termina la mano propia, juega las otras mesas y prepara la siguiente
function handleBusts(tb) {
  const h = tb.hand, gone = [];
  for (const pid of h.busted) {
    if (pid === 0) continue;
    const k = T.rebuysOpen && G.botRebuyChoice(T, pid);
    if (k) G.rebuy(T, pid, k); else gone.push({pid, start: h.p[pid].start});
  }
  G.eliminate(T, gone);
}
function endRound() {
  stop();
  if (T.wait) return;
  const tb = myTable(), h = tb.hand;
  if (h && !h.done) return;
  if (h && h.busted.includes(0) && T.players[0].stack === 0 && T.rebuysOpen) { T.wait = 'rebuy'; save(); return askRebuy(); }
  finishRound();
}
function askRebuy() {
  render();
  const r = G.RULES.rebuys;
  const choose = k => { G.rebuy(T, 0, k); T.wait = null; sheet.hidden = true; finishRound(); };
  openSheet(`<h2>Te has quedado sin fichas</h2><p>Puedes recomprar tantas veces como quieras hasta que acabe el descanso del nivel 5. Llevas gastados ${eur(T.players[0].spent)} ficticios.</p>
    <button class="btn main" data-a="r" data-v="r1">${fmt(r.r1.chips)} fichas por ${r.r1.price} €</button><button class="btn main" data-a="r" data-v="r2">${fmt(r.r2.chips)} fichas por ${r.r2.price} €</button><button class="btn" data-a="quit">Me retiro del torneo</button>`,
    {r: choose, quit: () => { T.wait = null; sheet.hidden = true; finishRound(); }}, false);
}
function finishRound() {
  const mine = myTable(), h = mine.hand;
  const before = mine.id;
  if (h) {
    // el héroe y los bots eliminados en la misma mano se ordenan juntos
    const gone = [];
    for (const pid of h.busted) {
      if (T.players[pid].stack > 0) continue;
      const k = pid !== 0 && T.rebuysOpen && G.botRebuyChoice(T, pid);
      if (k) G.rebuy(T, pid, k); else gone.push({pid, start: h.p[pid].start});
    }
    G.eliminate(T, gone);
    mine.hand = null;
  }
  if (!T.finished) for (const tb of T.tables) {
    if (tb === mine || T.finished) continue;
    playSilent(tb);
  }
  if (T.players[0].out) return showOver();
  if (T.finished) return showOver();
  G.balance(T);
  T.note = myTable().id !== before ? 'Te han cambiado de mesa' : G.alive(T).length <= 8 && T.entries > 8 && T.tables.length === 1 && !T.final ? 'Mesa final' : '';
  if (G.alive(T).length <= 8) T.final = true;
  const br = G.tick(T);
  if (br) { T.wait = 'break'; T.breakEnd = Date.now() + br * 60000; T.breakMin = br; save(); return showBreak(); }
  save(); step();
}
function playSilent(tb) {
  const h = G.startHand(T, tb); if (!h) return;
  tb.hand = h;
  while (!h.done) { if (h.toAct === null) G.advance(T, h); else G.act(T, h, A.decide(T, h, h.toAct, true)); }
  handleBusts(tb); tb.hand = null;
}
function showBreak() {
  render();
  const first = T.breakLevel === 5, P = T.players[0];
  const draw = () => openSheet(`<h2>Descanso de ${T.breakMin} minutos</h2><p>${first ? 'Hora del bocadillo. Es el último momento para el add-on; al volver se cierran las recompras.' : 'Estira las piernas. Puedes seguir cuando quieras.'}</p>
    ${first ? (P.addon ? '<p><b>Add-on hecho:</b> +7.000 fichas.</p>' : `<button class="btn main" data-a="addon">Add-on: 7.000 fichas por 6 €<small>Tienes ${fmt(P.stack)}. Solo uno.</small></button>`) : ''}
    <button class="btn ${first && !P.addon ? '' : 'main'}" data-a="go">${first && !P.addon ? 'Seguir sin add-on' : 'Volver a la mesa'}</button>`, {
    addon: () => { G.addon(T, 0); save(); render(); draw(); },
    go: () => {
      if (first) for (const p of G.alive(T)) if (p.id !== 0 && Math.random() < (p.stack > 40000 ? 0.6 : 0.92)) G.addon(T, p.id);
      G.endBreak(T); T.wait = null; T.note = first ? 'Se cierran las recompras' : ''; sheet.hidden = true; save(); step();
    }}, false);
  draw();
}
function simulateRest() {
  let guard = 0;
  while (!T.finished && guard++ < 3000) {
    for (const tb of T.tables.slice()) { if (T.finished) break; playSilent(tb); }
    if (T.finished) break;
    G.balance(T);
    if (G.tick(T)) { if (T.breakLevel === 5) for (const p of G.alive(T)) if (Math.random() < 0.9) G.addon(T, p.id); G.endBreak(T); }
  }
}
function showOver() {
  T.wait = 'over'; save();
  const me = T.players[0];
  if (!T.finished) {
    render();
    return openSheet(`<h2>${me.place === 1 ? '¡Campeón!' : `Has quedado ${me.place}º de ${T.entries}`}</h2><p>Llevas ${me.kos} KO. El premio de más eliminaciones se decide al acabar el torneo.</p><button class="btn main" data-a="sim">Ver cómo acaba</button>`,
      {sim: () => { simulateRest(); save(); showOver(); }}, false);
  }
  const R = G.results(T), row = R.rows.find(r => r.id === 0), net = row.total - row.spent;
  if (!T.logged) {
    T.logged = true;
    const s = store.get('stats', {n: 0, ok: 0, meh: 0, bad: 0, tags: {}, games: []});
    s.games.unshift({date: new Date().toLocaleDateString('es-ES'), place: me.place, of: T.entries, kos: me.kos, diff: T.difficulty, net});
    s.games = s.games.slice(0, 30); store.set('stats', s); save();
  }
  render();
  const tags = {}; for (const r of T.reviews) if (r.tag) tags[r.tag] = (tags[r.tag] || 0) + 1;
  const top = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 3);
  openSheet(`<h2>${me.place === 1 ? '¡Has ganado el torneo!' : `Has quedado ${me.place}º de ${T.entries}`}</h2>
    <p>Gastado ${eur(row.spent)}, ganado ${eur(row.total)}. Balance: <b>${net >= 0 ? '+' : ''}${eur(net)}</b>.</p>
    <h3>Premios de un bote de ${eur(R.pool)}</h3>
    <table class="list"><tr><th></th><th>Jugador</th><th>KOs</th><th>Premio</th></tr>${R.rows.filter((r, i) => i < 5 || r.byKo || r.id === 0).map(r => `<tr class="${r.id === 0 ? 'me' : ''}"><td>${r.place}º</td><td>${r.name}${r.byKo ? ' (más KOs)' : ''}</td><td>${r.kos}</td><td>${r.total ? eur(r.total) : ''}</td></tr>`).join('')}</table>
    ${top.length ? `<h3>Qué mejorar</h3>${top.map(([t, n]) => `<div class="item"><b>${A.TAGS[t][0]}</b> (${n} ${n > 1 ? 'veces' : 'vez'})<br><span class="muted">${A.TAGS[t][1]}</span></div>`).join('')}<button class="btn" data-a="all">Ver todas las jugadas falladas</button>` : cfg.coach === 'off' ? '' : '<p style="margin-top:12px">No he visto fallos en este torneo.</p>'}
    <button class="btn main" data-a="home" style="margin-top:10px">Volver al inicio</button>`, {
    home: () => { store.del('game'); T = null; home(); },
    all: () => openSheet(`<h2>Jugadas falladas</h2>${T.reviews.map(r => `<div class="item"><b>Mano ${r.hand}</b><div class="cardrow">${r.hole.map(c => card(c, 'mini')).join('')}<span class="muted">mesa</span>${r.board.map(c => card(c, 'mini')).join('') || '<span class="muted">antes del flop</span>'}</div>${r.text}</div>`).join('')}<button class="btn main" data-a="back">Volver</button>`, {back: showOver}, false)
  }, false);
}

// ---------- menús y aprendizaje ----------
function menu() {
  stop();
  const t = (k, label, on, off) => `<button class="btn" data-a="t" data-v="${k}">${label}: ${on ? 'sí' : 'no'}</button>`;
  const draw = () => openSheet(`<h2>Menú</h2>
    <button class="btn" data-a="coach">Entrenador: ${{always: 'cada jugada', errors: 'solo fallos', end: 'al final', off: 'apagado'}[cfg.coach]}</button>
    <button class="btn" data-a="pace">Velocidad de los rivales: ${cfg.pace === 'fast' ? 'rápida' : 'normal'}</button>
    ${t('four', 'Baraja de cuatro colores', cfg.four)}${t('sound', 'Sonido', cfg.sound)}
    <button class="btn" data-a="help">Manos, reglas y ciegas</button>
    <button class="btn" data-a="home">Guardar y salir</button>`, {
    coach: () => { const o = ['always', 'errors', 'end', 'off']; cfg.coach = o[(o.indexOf(cfg.coach) + 1) % 4]; saveCfg(); draw(); },
    pace: () => { cfg.pace = cfg.pace === 'fast' ? 'normal' : 'fast'; saveCfg(); draw(); },
    t: k => { cfg[k] = !cfg[k]; saveCfg(); app.className = 'playing' + (cfg.four ? ' four' : ''); draw(); },
    help: () => help(), home: () => { save(); home(); }});
  draw();
}
function help() {
  const ex = [['Escalera real', 'A♠ K♠ Q♠ J♠ T♠'], ['Escalera de color', '9♥ 8♥ 7♥ 6♥ 5♥'], ['Póker', 'Q♠ Q♥ Q♦ Q♣ 4♠'], ['Full', 'J♠ J♥ J♦ 8♣ 8♠'], ['Color', 'A♦ J♦ 8♦ 5♦ 2♦'], ['Escalera', 'T♠ 9♥ 8♦ 7♣ 6♠'], ['Trío', '7♠ 7♥ 7♦ K♣ 3♠'], ['Dobles parejas', 'A♠ A♥ 5♦ 5♣ 9♠'], ['Pareja', 'K♠ K♥ T♦ 6♣ 2♠'], ['Carta alta', 'A♠ J♥ 8♦ 5♣ 3♠']];
  const parse = s => C.RANKS.indexOf(s[0]) * 4 + C.SUITS.indexOf(s[1]);
  const B = G.RULES.blinds;
  openSheet(`<h2>Manos, de mejor a peor</h2>${ex.map(([n, c], i) => `<div class="cardrow">${c.split(' ').map(s => card(parse(s), 'mini')).join('')}<span>${i + 1}. ${n}</span></div>`).join('')}
    <h3>Tus reglas</h3><p>Entrada de 12 € y 6.000 fichas. Recompras sin límite hasta el final del descanso tras el nivel 5, cuando te quedas sin fichas: 8.000 por 10 € o 4.000 por 6 €. Un add-on de 7.000 por 6 € en ese descanso. Sin ante.</p>
    <p>Premios: 38, 24, 15, 10 y 8 % para los cinco primeros, y 5 % para quien más elimine (se reparte si hay empate).</p>
    <h3>Ciegas</h3><table class="list"><tr><th>Nivel</th><th>Ciegas</th><th>Minutos</th></tr>${B.map((b, i) => `<tr><td>${i + 1}</td><td>${fmt(b[0])} / ${fmt(b[1])}${G.RULES.breaks[i + 1] ? `, y descanso de ${G.RULES.breaks[i + 1]} min` : ''}</td><td>${i < 5 ? 25 : 20}</td></tr>`).join('')}</table>
    <h3>Palabras útiles</h3><p><b>cg</b>: ciega grande. <b>Outs</b>: cartas que te completan la jugada. <b>Equity</b>: tu parte esperada del bote si se llegara al final. <b>Posición</b>: hablar el último es ventaja.</p>`);
}
function stats() {
  const s = store.get('stats', {n: 0, ok: 0, meh: 0, bad: 0, tags: {}, games: []});
  if (!s.n && !s.games.length) return openSheet('<h2>Mi historial</h2><p>Aquí verás tus puestos y tus fallos más repetidos. Juega tu primer torneo para empezar.</p>');
  const pc = v => s.n ? Math.round(v / s.n * 100) : 0;
  const top = Object.entries(s.tags).sort((a, b) => b[1] - a[1]).slice(0, 4);
  openSheet(`<h2>Mi historial</h2><p>${s.n} decisiones revisadas: ${pc(s.ok)} % bien, ${pc(s.meh)} % mejorables y ${pc(s.bad)} % errores.</p>
    ${top.length ? '<h3>Lo que más fallas</h3>' + top.map(([t, n]) => `<div class="item"><b>${A.TAGS[t][0]}</b> (${n})<br><span class="muted">${A.TAGS[t][1]}</span></div>`).join('') : ''}
    ${s.games.length ? `<h3>Torneos</h3><table class="list"><tr><th>Puesto</th><th>Nivel</th><th>KOs</th><th>Balance</th></tr>${s.games.map(g => `<tr><td>${g.place}º/${g.of}</td><td>${DIFF[g.diff][0]}</td><td>${g.kos}</td><td>${g.net >= 0 ? '+' : ''}${eur(g.net)}</td></tr>`).join('')}</table>` : ''}
    <button class="btn" data-a="wipe" style="margin-top:12px">Borrar historial</button>`, {
    wipe: () => openSheet('<h2>¿Borrar historial y fallos?</h2><p>No se puede deshacer.</p><button class="btn main" data-a="yes">Borrar</button>', {yes: () => { store.del('stats'); store.del('errors'); home(); }})
  });
}
function drill(i = 0) {
  const list = store.get('errors', []);
  if (!list.length) return openSheet('<h2>Repasar mis fallos</h2><p>Todavía no hay ninguno. Cuando falles una jugada con el entrenador activado, aparecerá aquí para repetirla.</p>');
  i = i % list.length;
  const e = list[i];
  const q = `<h2>¿Qué harías?</h2><p class="muted">Situación ${i + 1} de ${list.length}</p>
    <p>Estás en ${e.pos} con ${e.bbs} ciegas grandes, contra ${e.opps} ${e.opps > 1 ? 'rivales' : 'rival'}. ${e.raised ? 'Han subido antes que tú.' : e.limpers ? 'Han entrado igualando.' : ''} Bote: ${fmt(e.pot)}. ${e.toCall ? `Igualar cuesta ${fmt(e.toCall)}.` : 'Puedes pasar.'} Ciega grande: ${fmt(e.bb)}.</p>
    <div class="cardrow">${e.hole.map(c => card(c, 'big')).join('')}</div>
    <div class="cardrow">${e.board.length ? '<span class="muted">Mesa</span>' + e.board.map(c => card(c)).join('') : '<span class="muted">Antes del flop</span>'}</div>`;
  const opts = e.toCall ? [['fold', 'Retirarse'], ['call', 'Igualar'], ['raise', 'Subir']] : [['check', 'Pasar'], ['raise', e.board.length ? 'Apostar' : 'Subir']];
  openSheet(q + opts.map(([v, l]) => `<button class="btn" data-a="pick" data-v="${v}">${l}</button>`).join(''), {
    pick: v => {
      const good = v === e.rec, l = store.get('errors', []);
      if (good) { l[i].hits++; if (l[i].hits >= 2) l.splice(i, 1); store.set('errors', l); }
      const name = {fold: 'retirarse', check: 'pasar', call: 'igualar', raise: 'subir'}[e.rec];
      openSheet(q + `<div class="coach ${good ? 'ok' : 'bad'}" style="max-height:none;margin:8px 0"><b>${good ? '✓ Correcto.' : `✕ Mejor ${name}.`}</b>${e.text}</div>
        ${good && e.hits + 1 >= 2 ? '<p class="muted">Acertada dos veces: sale de la lista.</p>' : ''}<button class="btn main" data-a="more">Siguiente</button>`,
        {more: () => drill(good && e.hits + 1 >= 2 ? i : i + 1)});
    }
  });
}
document.addEventListener('keydown', e => {
  if (screen !== 'game' || !sheet.hidden || !T) return;
  const h = myTable()?.hand; if (!h) return;
  if (h.done && e.key === 'Enter') return endRound();
  if (h.toAct !== 0) return;
  if (e.key === 'f') heroAct({type: 'fold'}); else if (e.key === 'c') heroAct({type: 'call'}); else if (e.key === 'r' && G.legal(T, h, 0).canRaise) heroAct({type: 'raise', to: betTo});
});
window.UI = {app, sheet, openSheet, home, help, drawTable, card, handName, short, fmt, eur, esc, beep, cfg, saveCfg, store, DIFF,
  leave(name) { stop(); clearInterval(clockTimer); screen = name; }, close() { sheet.hidden = true; }};
home();
window.__t = () => T;
})();
