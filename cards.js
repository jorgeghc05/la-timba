// Cartas, evaluador de manos y probabilidades. Carta = 0..51 (valor = c>>2, palo = c&3)
(function (root) {
'use strict';
const RANKS = ['2','3','4','5','6','7','8','9','T','J','Q','K','A'];
const SUITS = ['♠','♥','♦','♣'];
const NAMES = ['doses','treses','cuatros','cincos','seises','sietes','ochos','nueves','dieces','jotas','reinas','reyes','ases'];
const ONE = ['dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','jota','reina','rey','as'];
const label = r => r === 8 ? '10' : RANKS[r];
const deck = () => Array.from({length: 52}, (_, i) => i);
function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
function straightHigh(mask) {
  for (let h = 12; h >= 4; h--) if (((mask >> (h - 4)) & 31) === 31) return h;
  if ((mask & 0x100F) === 0x100F) return 3;
  return -1;
}
const cnt = new Int8Array(13), sm = [0,0,0,0], sc = [0,0,0,0];
function pack(cat, a = 0, b = 0, c = 0, d = 0, e = 0) { return (cat << 20) | (a << 16) | (b << 12) | (c << 8) | (d << 4) | e; }
// Puntuación de la mejor mano de 5 entre 5..7 cartas. Mayor es mejor.
function evaluate(cards) {
  cnt.fill(0); sm[0]=sm[1]=sm[2]=sm[3]=0; sc[0]=sc[1]=sc[2]=sc[3]=0;
  let mask = 0;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i], r = c >> 2, s = c & 3;
    cnt[r]++; sm[s] |= 1 << r; sc[s]++; mask |= 1 << r;
  }
  let flush = -1;
  for (let s = 0; s < 4; s++) if (sc[s] >= 5) flush = s;
  if (flush >= 0) { const h = straightHigh(sm[flush]); if (h >= 0) return pack(8, h); }
  let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  const singles = [];
  for (let r = 12; r >= 0; r--) {
    const n = cnt[r];
    if (n === 4) quad = r;
    else if (n === 3) { if (t1 < 0) t1 = r; else t2 = r; }
    else if (n === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; else singles.push(r); }
    else if (n === 1) singles.push(r);
  }
  if (quad >= 0) {
    let k = -1; for (let r = 12; r >= 0; r--) if (r !== quad && cnt[r]) { k = r; break; }
    return pack(7, quad, k);
  }
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return pack(6, t1, Math.max(t2, p1));
  if (flush >= 0) {
    const k = []; for (let r = 12; r >= 0 && k.length < 5; r--) if (sm[flush] & (1 << r)) k.push(r);
    return pack(5, ...k);
  }
  const h = straightHigh(mask); if (h >= 0) return pack(4, h);
  if (t1 >= 0) return pack(3, t1, singles[0], singles[1]);
  if (p2 >= 0) { let k = singles.length ? singles[0] : -1; return pack(2, p1, p2, Math.max(k, 0)); }
  if (p1 >= 0) return pack(1, p1, singles[0], singles[1], singles[2]);
  return pack(0, singles[0], singles[1], singles[2], singles[3], singles[4]);
}
function handName(score) {
  const cat = score >> 20, a = (score >> 16) & 15, b = (score >> 12) & 15;
  switch (cat) {
    case 8: return a === 12 ? 'Escalera real' : 'Escalera de color al ' + ONE[a];
    case 7: return 'Póker de ' + NAMES[a];
    case 6: return 'Full de ' + NAMES[a] + ' y ' + NAMES[b];
    case 5: return 'Color al ' + ONE[a];
    case 4: return 'Escalera al ' + ONE[a];
    case 3: return 'Trío de ' + NAMES[a];
    case 2: return 'Dobles parejas de ' + NAMES[a] + ' y ' + NAMES[b];
    case 1: return 'Pareja de ' + NAMES[a];
    default: return 'Carta alta ' + ONE[a];
  }
}
// Manos iniciales ordenadas: percentil 0 = la mejor, 1 = la peor
const key = (a, b) => {
  const hi = Math.max(a >> 2, b >> 2), lo = Math.min(a >> 2, b >> 2);
  return RANKS[hi] + RANKS[lo] + (hi === lo ? '' : (a & 3) === (b & 3) ? 's' : 'o');
};
let PCT = null;
function setOrder(list) {
  PCT = {}; let acc = 0;
  for (const k of list) {
    const n = k.length === 2 ? 6 : k[2] === 's' ? 4 : 12;
    PCT[k] = (acc + n / 2) / 1326; acc += n;
  }
}
const percentile = (a, b) => PCT[key(a, b)];
// ¿La mano conecta con la mesa? (pareja que usa tus cartas o proyecto fuerte)
function connects(hole, board) {
  const all = hole.concat(board);
  const s = evaluate(all) >> 20;
  const bs = board.length >= 5 ? evaluate(board) >> 20 : boardCat(board);
  if (s > bs && s >= 1) return true;
  return draws(hole, board).strong;
}
function boardCat(board) {
  const c = {}; for (const x of board) c[x >> 2] = (c[x >> 2] || 0) + 1;
  const v = Object.values(c).sort((a, b) => b - a);
  return v[0] === 4 ? 7 : v[0] === 3 ? 3 : v[0] === 2 ? (v[1] === 2 ? 2 : 1) : 0;
}
function draws(hole, board) {
  const res = {flush: false, open: false, gut: false, strong: false, outs: 0};
  if (board.length < 3 || board.length > 4) return res;
  const all = hole.concat(board), cat = evaluate(all) >> 20;
  for (let s = 0; s < 4; s++) {
    if (all.filter(c => (c & 3) === s).length === 4 && hole.some(c => (c & 3) === s) && cat < 5) res.flush = true;
  }
  if (cat < 4) {
    let mask = 0, bm = 0; for (const c of all) mask |= 1 << (c >> 2); for (const c of board) bm |= 1 << (c >> 2);
    let n = 0;
    for (let r = 0; r < 13; r++) if (!(mask & (1 << r))) {
      const h = straightHigh(mask | (1 << r));
      if (h >= 0 && straightHigh(bm | (1 << r)) < h) n++;
    }
    if (n >= 2) res.open = true; else if (n === 1) res.gut = true;
  }
  res.outs = (res.flush ? 9 : 0) + (res.open ? (res.flush ? 6 : 8) : res.gut ? (res.flush ? 3 : 4) : 0);
  res.strong = res.flush || res.open;
  return res;
}
// Equity por Monte Carlo contra rivales con rango {max: percentil, aggr: bool}
function equity(hole, board, opps, iters, rnd = Math.random) {
  if (!opps.length) return 1;
  const used = new Uint8Array(52);
  for (const c of hole) used[c] = 1; for (const c of board) used[c] = 1;
  const base = []; for (let c = 0; c < 52; c++) if (!used[c]) base.push(c);
  const taken = new Uint8Array(52);
  let total = 0;
  const pick = () => { let c; do { c = base[(rnd() * base.length) | 0]; } while (taken[c]); taken[c] = 1; return c; };
  const hands = opps.map(() => [0, 0]);
  for (let it = 0; it < iters; it++) {
    taken.fill(0);
    for (let i = 0; i < opps.length; i++) {
      const o = opps[i]; let a, b;
      for (let t = 0; t < 25; t++) {
        a = pick(); b = pick();
        let ok = !o.max || o.max >= 1 || PCT[key(a, b)] <= o.max;
        if (ok && o.aggr && board.length >= 3 && rnd() > 0.25 && !connects([a, b], board)) ok = false;
        if (ok || t === 24) break;
        taken[a] = 0; taken[b] = 0;
      }
      hands[i][0] = a; hands[i][1] = b;
    }
    const full = board.slice(); while (full.length < 5) full.push(pick());
    const mine = evaluate(hole.concat(full));
    let ties = 1, lost = false;
    for (const h of hands) {
      const s = evaluate(h.concat(full));
      if (s > mine) { lost = true; break; }
      if (s === mine) ties++;
    }
    if (!lost) total += 1 / ties;
  }
  return total / iters;
}
const C = {RANKS, SUITS, label, deck, shuffle, evaluate, handName, key, setOrder, percentile, equity, draws, connects};
root.Cards = C;
if (typeof module !== 'undefined') module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis);
