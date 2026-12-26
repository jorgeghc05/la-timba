// Motor del torneo: estado serializable, apuestas, botes, ciegas, recompras, KOs y premios
(function (root) {
'use strict';
const C = root.Cards || require('./cards.js');
const RULES = {
  entry: 12, stack: 6000,
  rebuys: {r1: {price: 10, chips: 8000}, r2: {price: 6, chips: 4000}},
  addon: {price: 6, chips: 7000},
  prizes: [38, 24, 15, 10, 8], koPrize: 5,
  blinds: [[100,100],[100,200],[100,300],[200,400],[200,500],[300,600],[400,800],[500,1000],[600,1200],[800,1600],[1000,2000],
    [1500,3000],[2000,4000],[3000,6000],[4000,8000],[5000,10000],[6000,12000],[8000,16000],[10000,20000],[15000,30000],[20000,40000]],
  breaks: {5: 50, 11: 10, 17: 10}, rebuyUntil: 5
};
const SPEEDS = {
  turbo: {name: 'Relámpago', early: 4, late: 3},
  normal: {name: 'Normal', early: 8, late: 6},
  real: {name: 'Reloj real', early: 25, late: 20}
};
const NAMES = ['Paco','Lucía','Antonio','Marta','Curro','Elena','Rafa','Nerea','Manolo','Carmen','Iván','Rocío','Sergio','Alba','Dani','Irene','Álex','Inma','Pepe','Sara','Hugo','Lola','Javi','Noa','Quique','Vera','Fran','Celia'];

function newTournament(opts) {
  const n = opts.players || 24, rnd = Math.random;
  const names = C.shuffle(NAMES.slice(), rnd);
  const players = [];
  for (let i = 0; i < n; i++) {
    players.push({id: i, name: i === 0 ? 'Tú' : names[i - 1], hero: i === 0, stack: RULES.stack, kos: 0, rebuys: 0, spent: RULES.entry, addon: false, out: false, place: 0,
      level: opts.difficulty === 5 ? 1 + ((rnd() * 4) | 0) : opts.difficulty, loose: 0.85 + rnd() * 0.3, aggr: 0.85 + rnd() * 0.3});
  }
  const nt = Math.ceil(n / 8), tables = [];
  const order = C.shuffle(players.map(p => p.id), rnd);
  for (let t = 0; t < nt; t++) tables.push({id: t, seats: Array(8).fill(null), button: (rnd() * 8) | 0, hand: null});
  order.forEach((pid, i) => { const t = tables[i % nt]; const free = t.seats.map((s, k) => s === null ? k : -1).filter(k => k >= 0); t.seats[free[(rnd() * free.length) | 0]] = pid; });
  return {v: 1, players, tables, pool: n * RULES.entry, entries: n, level: 0, handsInLevel: 0, levelStarted: Date.now(), speed: opts.speed || 'turbo', difficulty: opts.difficulty,
    rebuysOpen: true, breakLevel: 0, handNo: 0, finished: false, koDone: false};
}
const blinds = T => RULES.blinds[Math.min(T.level, RULES.blinds.length - 1)];
const alive = T => T.players.filter(p => !p.out);
const tableOf = (T, pid) => T.tables.find(t => t.seats.includes(pid));
const nextSeat = (seats, from, ok) => { for (let i = 1; i <= 8; i++) { const s = (from + i) % 8; if (seats[s] !== null && ok(seats[s])) return s; } return -1; };

function startHand(T, table, rnd = Math.random) {
  const ok = pid => !T.players[pid].out && T.players[pid].stack > 0;
  if (table.seats.filter(s => s !== null && ok(s)).length < 2) return null;
  table.button = nextSeat(table.seats, table.button, ok);
  const order = []; // empieza a la izquierda del botón; el botón queda el último
  let s = table.button;
  for (let i = 0; i < 8; i++) { s = (s + 1) % 8; const pid = table.seats[s]; if (pid !== null && ok(pid)) order.push(pid); }
  const deck = C.shuffle(C.deck(), rnd);
  const [sb, bb] = blinds(T);
  const h = {order, deck, board: [], street: 0, bet: 0, minRaise: bb, sb, bb, button: table.seats[table.button], p: {}, toAct: null, done: false, log: [], raises: 0};
  for (const pid of order) h.p[pid] = {hole: [deck.pop(), deck.pop()], folded: false, allin: false, street: 0, total: 0, acted: false, lastBet: 0, start: T.players[pid].stack, range: 1, aggr: false, last: ''};
  const n = order.length;
  const sbPid = n === 2 ? order[1] : order[0], bbPid = n === 2 ? order[0] : order[1];
  h.sbPid = sbPid; h.bbPid = bbPid;
  put(T, h, sbPid, sb); h.p[sbPid].last = 'CP';
  put(T, h, bbPid, bb); h.p[bbPid].last = 'CG';
  h.bet = bb;
  h.toAct = nextActor(h, bbPid);
  if (h.toAct === null) runOut(T, h);
  return h;
}
function put(T, h, pid, amt) {
  const P = T.players[pid], x = h.p[pid];
  const a = Math.min(amt, P.stack);
  P.stack -= a; x.street += a; x.total += a;
  if (P.stack === 0) x.allin = true;
  return a;
}
function needsAction(h, pid) {
  const x = h.p[pid];
  if (x.folded || x.allin) return false;
  if (x.street < h.bet) {
    return true;
  }
  if (x.acted) return false;
  // nadie más puede apostar: no hay nada que decidir
  return h.order.some(o => o !== pid && !h.p[o].folded && !h.p[o].allin);
}
function nextActor(h, after) {
  if (h.order.filter(p => !h.p[p].folded).length < 2) return null;
  const i = h.order.indexOf(after);
  for (let k = 1; k <= h.order.length; k++) { const pid = h.order[(i + k) % h.order.length]; if (needsAction(h, pid)) return pid; }
  return null;
}
function legal(T, h, pid) {
  const x = h.p[pid], stack = T.players[pid].stack;
  const toCall = Math.max(0, h.bet - x.street);
  const maxTo = x.street + stack;
  const reopened = !x.acted || h.bet - x.lastBet >= h.minRaise;
  const someone = h.order.some(o => o !== pid && !h.p[o].folded && !h.p[o].allin);
  const canRaise = reopened && someone && maxTo > h.bet;
  const minTo = Math.min(maxTo, h.street > 0 && h.bet === 0 ? h.bb : h.bet + h.minRaise);
  return {toCall: Math.min(toCall, stack), canCheck: toCall === 0, canRaise, minTo, maxTo};
}
const potTotal = h => h.order.reduce((s, p) => s + h.p[p].total, 0);

// action: {type:'fold'|'check'|'call'|'raise', to}
function act(T, h, action) {
  const pid = h.toAct, x = h.p[pid], L = legal(T, h, pid);
  let type = action.type;
  if (type === 'raise' && !L.canRaise) type = 'call';
  if (type === 'call' && L.toCall === 0) type = 'check';
  if (type === 'check' && L.toCall > 0) type = 'fold';
  let amount = 0;
  if (type === 'fold') { x.folded = true; x.last = 'Se retira'; }
  else if (type === 'check') { x.last = 'Pasa'; }
  else if (type === 'call') {
    amount = put(T, h, pid, L.toCall); x.last = x.allin ? 'All-in' : 'Iguala';
    if (h.street === 0) x.range = Math.min(x.range, h.raises === 0 ? 0.55 : h.raises === 1 ? 0.28 : 0.12);
  } else {
    let to = Math.round(action.to / 100) * 100;
    to = Math.max(L.minTo, Math.min(L.maxTo, to));
    const inc = to - h.bet, wasBet = h.bet;
    amount = put(T, h, pid, to - x.street);
    if (inc >= h.minRaise) h.minRaise = inc;
    h.bet = Math.max(h.bet, x.street); h.raises++;
    x.last = x.allin ? 'All-in' : (wasBet === 0 ? 'Apuesta' : 'Sube');
    if (h.street === 0) {
      let r = h.raises === 1 ? 0.22 : h.raises === 2 ? 0.09 : 0.05;
      if (x.allin) { const bbs = to / h.bb; r = bbs < 8 ? 0.4 : bbs < 15 ? 0.25 : bbs < 25 ? 0.14 : 0.07; }
      x.range = Math.min(x.range, r);
    } else x.aggr = true;
  }
  x.acted = true; x.lastBet = h.bet;
  h.log.push({pid, type: type === 'raise' && x.allin ? 'allin' : type, amount, to: x.street, street: h.street});
  h.toAct = nextActor(h, pid);
  if (h.toAct === null) {
    if (h.order.filter(p => !h.p[p].folded).length < 2) finish(T, h);
    else runOut(T, h);
  }
  return type;
}
// Cierra la calle y reparte la siguiente (una sola si todavía hay decisiones)
function runOut(T, h) {
  if (h.street >= 3) return finish(T, h);
  if (h.order.filter(p => !h.p[p].folded && !h.p[p].allin).length < 2) h.shown = true;
  h.street++;
  const n = h.street === 1 ? 3 : 1;
  for (let i = 0; i < n; i++) h.board.push(h.deck.pop());
  h.bet = 0; h.minRaise = h.bb; h.raises = 0;
  for (const p of h.order) { const x = h.p[p]; x.street = 0; x.acted = false; x.lastBet = 0; if (!x.folded && !x.allin) x.last = ''; }
  h.toAct = nextActor(h, h.order[h.order.length - 1]);
  // si no hay nada que decidir queda pendiente: la interfaz llama a advance()
}
function advance(T, h) { if (!h.done && h.toAct === null) runOut(T, h); }

function finish(T, h) {
  if (h.done) return;
  h.done = true; h.toAct = null;
  // devolver apuesta no igualada
  const byTotal = h.order.slice().sort((a, b) => h.p[b].total - h.p[a].total);
  const extra = h.p[byTotal[0]].total - h.p[byTotal[1]].total;
  if (extra > 0) { T.players[byTotal[0]].stack += extra; h.p[byTotal[0]].total -= extra; }
  const live = h.order.filter(p => !h.p[p].folded);
  const score = {};
  if (live.length > 1) for (const p of live) score[p] = C.evaluate(h.p[p].hole.concat(h.board));
  h.showdown = live.length > 1;
  const levels = [...new Set(live.map(p => h.p[p].total))].sort((a, b) => a - b);
  let prev = 0, carried = 0;
  const pots = [];
  for (let i = 0; i < levels.length; i++) {
    const lv = levels[i], last = i === levels.length - 1;
    let amt = 0;
    for (const p of h.order) { const t = h.p[p].total; amt += Math.max(0, (last ? t : Math.min(t, lv)) - prev); }
    const elig = live.filter(p => h.p[p].total >= lv);
    prev = lv;
    if (!amt) continue;
    let best = -1, win = [];
    for (const p of elig) { const s = live.length > 1 ? score[p] : 0; if (s > best) { best = s; win = [p]; } else if (s === best) win.push(p); }
    pots.push({amt, win, elig, best});
  }
  h.pots = pots; h.won = {}; h.score = score;
  for (const pot of pots) {
    const share = Math.floor(pot.amt / pot.win.length / 100) * 100;
    let rest = pot.amt - share * pot.win.length;
    for (const p of h.order) if (pot.win.includes(p)) {
      const extraChip = Math.min(100, rest); rest -= extraChip;
      T.players[p].stack += share + extraChip; h.won[p] = (h.won[p] || 0) + share + extraChip;
    }
  }
  // KOs: cuenta para quien gana el último bote en el que jugaba el eliminado
  h.busted = h.order.filter(p => T.players[p].stack === 0);
  for (const b of h.busted) {
    const pot = pots.slice().reverse().find(pt => pt.elig.includes(b));
    if (pot) for (const w of pot.win) if (w !== b) T.players[w].kos++;
  }
}
function rebuy(T, pid, kind) {
  const P = T.players[pid], r = RULES.rebuys[kind];
  if (!T.rebuysOpen || P.stack > 0 || P.out) return false;
  P.stack += r.chips; P.rebuys++; P.spent += r.price; T.pool += r.price; return true;
}
function addon(T, pid) {
  const P = T.players[pid];
  if (P.addon || P.out || !T.rebuysOpen) return false;
  P.stack += RULES.addon.chips; P.addon = true; P.spent += RULES.addon.price; T.pool += RULES.addon.price; return true;
}
// Elimina definitivamente a los que no recompran. Con varios a la vez, quien empezó la mano con más fichas queda por delante
function eliminate(T, list) {
  list = list.slice().sort((a, b) => a.start - b.start);
  let n = alive(T).length;
  for (const {pid} of list) {
    const P = T.players[pid];
    P.out = true; P.place = n--;
    const t = tableOf(T, pid); if (t) t.seats[t.seats.indexOf(pid)] = null;
  }
  const left = alive(T);
  if (left.length === 1) { left[0].place = 1; T.finished = true; }
}
function botRebuyChoice(T, pid, rnd = Math.random) {
  const P = T.players[pid];
  const p = Math.max(0.15, 0.82 - P.rebuys * 0.17);
  if (rnd() > p) return null;
  return rnd() < 0.7 ? 'r1' : 'r2';
}
// Reequilibra las mesas. Devuelve los movimientos
function balance(T, rnd = Math.random) {
  const moves = [];
  const count = t => t.seats.filter(s => s !== null).length;
  const hero = tableOf(T, 0);
  const seatIn = (t, pid) => { const free = t.seats.map((s, k) => s === null ? k : -1).filter(k => k >= 0); t.seats[free[(rnd() * free.length) | 0]] = pid; };
  const need = Math.max(1, Math.ceil(alive(T).length / 8));
  while (T.tables.length > need) {
    const cands = T.tables.filter(t => t !== hero).sort((a, b) => count(a) - count(b));
    const gone = cands[0] || T.tables[T.tables.length - 1];
    T.tables.splice(T.tables.indexOf(gone), 1);
    for (const pid of gone.seats) if (pid !== null) {
      const dest = T.tables.slice().sort((a, b) => count(a) - count(b))[0];
      seatIn(dest, pid); moves.push({pid, to: dest.id});
    }
  }
  for (;;) {
    const s = T.tables.slice().sort((a, b) => count(a) - count(b)), min = s[0], max = s[s.length - 1];
    if (!min || count(max) - count(min) < 2) break;
    const movable = max.seats.filter(p => p !== null && p !== 0);
    const pid = movable[(rnd() * movable.length) | 0];
    max.seats[max.seats.indexOf(pid)] = null; seatIn(min, pid); moves.push({pid, to: min.id});
  }
  return moves;
}
const handsForLevel = T => { const s = SPEEDS[T.speed]; return T.level < 5 ? s.early : s.late; };
// Avanza el reloj tras una mano. Devuelve minutos de descanso si toca
function tick(T, now = Date.now()) {
  T.handNo++; T.handsInLevel++;
  const need = handsForLevel(T);
  const up = T.speed === 'real' ? now - T.levelStarted >= need * 60000 : T.handsInLevel >= need;
  if (!up || T.level >= RULES.blinds.length - 1) return 0;
  const finishedLevel = T.level + 1;
  T.level++; T.handsInLevel = 0; T.levelStarted = now;
  const br = RULES.breaks[finishedLevel];
  if (br) { T.breakLevel = finishedLevel; return br; }
  return 0;
}
function endBreak(T) {
  if (T.breakLevel === RULES.rebuyUntil) T.rebuysOpen = false;
  T.breakLevel = 0; T.levelStarted = Date.now();
}
function results(T) {
  const max = Math.max(...T.players.map(p => p.kos));
  const koWinners = max > 0 ? T.players.filter(p => p.kos === max) : [];
  const rows = T.players.slice().sort((a, b) => (a.place || 1) - (b.place || 1)).map(p => {
    const byPlace = p.place >= 1 && p.place <= 5 ? T.pool * RULES.prizes[p.place - 1] / 100 : 0;
    const byKo = koWinners.includes(p) ? T.pool * RULES.koPrize / 100 / koWinners.length : 0;
    return {id: p.id, name: p.name, place: p.place, kos: p.kos, byPlace, byKo, spent: p.spent, total: byPlace + byKo};
  });
  return {rows, maxKo: max, koWinners: koWinners.map(p => p.id), pool: T.pool};
}
const G = {RULES, SPEEDS, newTournament, blinds, alive, tableOf, startHand, legal, act, advance, potTotal, rebuy, addon, eliminate, botRebuyChoice, balance, tick, endBreak, handsForLevel, results};
root.Game = G;
if (typeof module !== 'undefined') module.exports = G;
})(typeof window !== 'undefined' ? window : globalThis);
