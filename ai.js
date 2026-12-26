// Rivales por niveles y entrenador
(function (root) {
'use strict';
const C = root.Cards || require('./cards.js');
const G = root.Game || require('./game.js');

// posición: cuántos quedan por hablar detrás antes del flop
function behind(h, pid) {
  const n = h.order.length;
  const pre = n === 2 ? [h.order[1], h.order[0]] : h.order.slice(2).concat(h.order.slice(0, 2));
  const i = pre.indexOf(pid);
  return pre.slice(i + 1).filter(p => !h.p[p].folded && !h.p[p].allin).length;
}
function posName(h, pid) {
  if (pid === h.button) return h.order.length === 2 ? 'botón (ciega pequeña)' : 'botón';
  if (pid === h.sbPid) return 'ciega pequeña';
  if (pid === h.bbPid) return 'ciega grande';
  const b = behind(h, pid);
  return b === 3 ? 'cut-off (justo antes del botón)' : b === 4 ? 'posición media' : 'posición temprana';
}
const OPEN = [0.5, 0.4, 0.42, 0.28, 0.22, 0.18, 0.15, 0.14, 0.13]; // según cuántos quedan detrás
function pushPct(beh, bbs) {
  const base = [0.6, 0.55, 0.4, 0.3, 0.23, 0.18, 0.15, 0.13, 0.12][Math.min(beh, 8)];
  return Math.min(0.95, base * Math.pow(10 / Math.max(bbs, 1.5), 0.75));
}
function spot(T, h, pid) {
  const x = h.p[pid], L = G.legal(T, h, pid), stack = T.players[pid].stack;
  const pot = G.potTotal(h);
  const opps = h.order.filter(p => p !== pid && !h.p[p].folded);
  // fichas efectivas: no se puede ganar ni perder más que el rival más grande
  const maxOpp = Math.max(...opps.map(p => T.players[p].stack + h.p[p].street));
  const eff = Math.min(stack + x.street, maxOpp);
  const lastRaiser = [...h.log].reverse().find(a => a.street === h.street && (a.type === 'raise' || a.type === 'allin') && a.pid !== pid);
  return {x, L, stack, pot, opps, eff, bbs: eff / h.bb, beh: behind(h, pid), pctl: C.percentile(x.hole[0], x.hole[1]),
    raised: h.street === 0 && h.raises > 0, limpers: h.street === 0 && h.raises === 0 ? h.log.filter(a => a.type === 'call' && a.street === 0).length : 0,
    lastRaiser, need: L.toCall > 0 ? L.toCall / (pot + L.toCall) : 0};
}
const oppList = (h, s) => s.opps.map(p => ({max: h.p[p].range, aggr: h.p[p].aggr}));

// Decisión de referencia (la usan el nivel Experto y el entrenador)
function advise(T, h, pid, iters = 1500) {
  const s = spot(T, h, pid), {L, x} = s;
  const eq = C.equity(x.hole, h.board, oppList(h, s), iters);
  const res = {s, eq, type: 'fold', to: 0, why: ''};
  const raiseTo = to => { res.type = L.canRaise ? 'raise' : (L.canCheck ? 'check' : 'call'); res.to = Math.max(L.minTo, Math.min(L.maxTo, Math.round(to / 100) * 100)); };
  const pc = v => Math.round(v * 100) + ' %';
  if (h.street === 0) {
    const r = s.pctl;
    if (!s.raised) {
      if (s.bbs <= 12) {
        const pp = pushPct(s.beh, s.bbs);
        if (r <= pp && L.canRaise) { raiseTo(L.maxTo); res.shove = true; res.why = `Con ${Math.round(s.bbs)} ciegas toca all-in o retirarse, y esta mano entra en el rango de all-in (mejor ${pc(pp)}).`; }
        else if (L.canCheck) { res.type = 'check'; res.why = 'Puedes ver el flop gratis.'; }
        else res.why = `Con ${Math.round(s.bbs)} ciegas y desde aquí, el all-in solo compensa con el mejor ${pc(pp)} de manos.`;
      } else {
        let open = h.order.length === 2 ? 0.7 : OPEN[Math.min(s.beh, 8)];
        if (s.limpers) open *= 0.65;
        if (L.canCheck) {
          if (r <= 0.1) { raiseTo(h.bb * (4 + s.limpers)); res.why = 'Mano fuerte: sube y saca valor en vez de regalar el flop.'; }
          else { res.type = 'check'; res.why = 'Puedes ver el flop gratis.'; }
        } else if (r <= open) { raiseTo(h.bb * (2.5 + s.limpers)); res.why = `Mano buena para abrir desde ${posName(h, pid)} (entra en el mejor ${pc(open)}). Sube, no entres igualando.`; }
        else if (pid === h.sbPid && r <= 0.62 && s.L.toCall <= h.bb / 2) { res.type = 'call'; res.why = 'Completar la ciega pequeña es barato con esta mano.'; }
        else res.why = `Desde ${posName(h, pid)} conviene jugar solo el mejor ${pc(open)} de manos y esta queda fuera.`;
      }
    } else {
      const rr = s.lastRaiser ? h.p[s.lastRaiser.pid].range : 0.2;
      const bet = h.bet / h.bb;
      const big = L.toCall >= s.stack * 0.35 || bet >= 8;
      if (big) {
        const margin = s.beh > 0 && h.order.length > 2 ? 0.05 : 0.01;
        if (eq >= s.need + margin) { if (L.canRaise && s.bbs <= 30) { raiseTo(L.maxTo); res.shove = true; } else res.type = 'call'; res.why = `Ganas aproximadamente el ${pc(eq)} de las veces y solo necesitas el ${pc(s.need)}.`; }
        else res.why = `Necesitas ganar el ${pc(s.need)} de las veces y contra su rango ganas sobre el ${pc(eq)}.`;
      } else if (r <= Math.max(0.03, rr * 0.28)) { raiseTo(s.bbs <= 30 ? L.maxTo : h.bet * 3); res.why = 'Mano premium: resube para sacar valor.'; }
      else if (s.bbs <= 18 && r <= rr * 0.6) { raiseTo(L.maxTo); res.shove = true; res.why = 'Con pocas fichas y buena mano, mejor resubir all-in que igualar.'; }
      else {
        const callR = Math.min(0.5, rr * (pid === h.bbPid ? 1.6 : 0.75) * (bet > 4 ? 0.6 : 1));
        if (r <= callR && s.bbs > 15) { res.type = 'call'; res.why = `Mano jugable contra esa subida (${posName(h, pid)}).`; }
        else res.why = 'Contra una subida esta mano suele ir por detrás: retírate.';
      }
    }
  } else {
    const n = s.opps.length, d = C.draws(x.hole, h.board);
    const valueTh = [0, 0.62, 0.5, 0.42, 0.36, 0.33, 0.3, 0.28, 0.26][n];
    if (L.canCheck) {
      if (eq >= valueTh) { raiseTo(x.street + s.pot * (eq > 0.8 ? 0.75 : 0.6)); res.why = `Vas fuerte (equity ${pc(eq)}): apuesta para que paguen manos peores.`; }
      else if (d.strong && n === 1 && h.street < 3) { raiseTo(s.pot * 0.55); res.semi = true; res.why = `Proyecto fuerte (${d.outs} outs): apostar de farol con opciones de ligar es rentable.`; }
      else { res.type = 'check'; res.why = `Equity ${pc(eq)}: pasa y controla el tamaño del bote.`; }
    } else {
      let adj = eq + (h.street < 3 && d.strong ? 0.06 : 0);
      if (eq >= Math.min(0.9, valueTh + 0.2)) { raiseTo(h.bet * 3 > s.stack ? L.maxTo : h.bet * 3); res.why = `Mano muy fuerte (equity ${pc(eq)}): sube.`; }
      else if (adj >= s.need + 0.02) { res.type = 'call'; res.why = `Ganas sobre el ${pc(eq)} y solo necesitas el ${pc(s.need)}${d.strong && h.street < 3 ? ', más lo que ganes si ligas' : ''}.`; }
      else res.why = adj >= s.need - 0.005 ? `Necesitas el ${pc(s.need)} y ganas sobre el ${pc(eq)}: demasiado justo, mejor guardar las fichas.` : `Necesitas el ${pc(s.need)} y ganas sobre el ${pc(eq)}: retirarse ahorra fichas.`;
    }
  }
  if (res.type === 'fold' && L.canCheck) res.type = 'check';
  if (res.type === 'raise' && res.to >= L.maxTo * 0.85) res.to = L.maxTo;
  return res;
}

function decide(T, h, pid, fast) {
  const P = T.players[pid], lv = P.level, rnd = Math.random;
  const s = spot(T, h, pid), {L, x} = s;
  const raise = to => ({type: 'raise', to: Math.round(Math.max(L.minTo, Math.min(L.maxTo, to > L.maxTo * 0.7 ? L.maxTo : to)) / 100) * 100});
  const fold = {type: L.canCheck ? 'check' : 'fold'}, call = {type: L.canCheck ? 'check' : 'call'};
  if (lv >= 4) {
    const a = advise(T, h, pid, fast ? 80 : 500);
    // mezcla: faroles, trampas y robos
    if (h.street > 0 && L.canRaise) {
      if (a.type === 'check' && s.opps.length === 1 && rnd() < 0.1 * P.aggr) return raise(s.pot * 0.55);
      if (a.type === 'raise' && a.eq > 0.9 && h.street < 2 && rnd() < 0.15) return call;
      if (a.type === 'fold' && s.opps.length === 1 && h.street === 1 && rnd() < 0.02 * P.aggr) return raise(h.bet * 3);
    }
    if (h.street === 0 && !s.raised && !s.limpers && s.beh <= 2 && L.canRaise && a.type === 'fold' && s.pctl < 0.6 * P.loose && rnd() < 0.2) return raise(h.bb * 2.2);
    return a.type === 'raise' ? raise(a.to) : {type: a.type};
  }
  if (lv === 3) {
    const a = advise(T, h, pid, fast ? 50 : 250);
    if (h.street > 0 && a.type === 'call' && s.need > 0.3 && rnd() < 0.15) return fold;
    if (h.street > 0 && a.type === 'check' && s.opps.length === 1 && rnd() < 0.08) return raise(s.pot * 0.5);
    return a.type === 'raise' ? raise(a.to) : {type: a.type};
  }
  // niveles 1 y 2
  const r = s.pctl;
  if (h.street === 0) {
    if (lv === 1) {
      if (r < 0.04 && rnd() < 0.7) return L.canRaise ? raise(h.bet * 3) : call;
      if (rnd() < 0.015 && L.canRaise) return raise(h.bet * 3);
      const lim = (L.toCall > h.bb * 8 || L.toCall > s.stack * 0.4) ? 0.14 : (s.raised ? 0.4 : 0.68);
      return r < lim * P.loose ? call : fold;
    }
    if (s.bbs <= 9 && r < pushPct(s.beh, s.bbs) * 0.8 && L.canRaise) return raise(L.maxTo);
    if (s.raised) {
      if (r < 0.04 * P.aggr && L.canRaise) return raise(h.bet * 3);
      const lim = (L.toCall > s.stack * 0.3 || h.bet > h.bb * 6) ? 0.09 : 0.24;
      return r < lim * P.loose ? call : fold;
    }
    if (r < 0.13 * P.aggr * (s.beh < 3 ? 1.5 : 1) && L.canRaise) return raise(h.bb * (3 + s.limpers));
    return r < 0.38 * P.loose ? call : fold;
  }
  const eq = C.equity(x.hole, h.board, s.opps.map(() => ({})), fast ? 40 : 200);
  const n = s.opps.length, strong = Math.pow(0.72, 1 + 0.45 * (n - 1));
  const d = C.draws(x.hole, h.board);
  if (L.canCheck) {
    if (eq > strong && L.canRaise && rnd() < (lv === 1 ? 0.45 : 0.75)) return raise(s.pot * (lv === 1 ? (rnd() < 0.5 ? 0.3 : 0.8) : 0.55));
    if (lv === 2 && n === 1 && rnd() < 0.12 * P.aggr && L.canRaise) return raise(s.pot * 0.5);
    return call;
  }
  if (eq > strong + 0.15 && L.canRaise && rnd() < (lv === 1 ? 0.25 : 0.5)) return raise(h.bet * 3);
  if (lv === 1) return (eq * 1.35 > s.need || (C.connects(x.hole, h.board) && L.toCall <= s.pot) || d.gut) ? call : fold;
  return (eq + (d.strong && h.street < 3 ? 0.08 : 0) > s.need * 1.05) ? call : fold;
}

// Valora la jugada del usuario frente a la referencia
function review(T, h, pid, action, adv) {
  const s = adv.s, L = s.L, x = s.x, rec = adv.type, type = action.type;
  const out = {grade: 'ok', tag: '', text: '', rec, recTo: adv.to, street: h.street};
  const set = (grade, tag, text) => { out.grade = grade; out.tag = tag; out.text = text; return out; };
  const pre = h.street === 0, short = s.bbs <= 12;
  const pc = v => Math.round(v * 100) + ' %';
  if (type === 'fold') {
    if (L.canCheck) return set('bad', 'gratis', 'Te retiraste pudiendo pasar gratis. Nunca tires una mano que no te cuesta nada seguir viendo.');
    if (rec === 'fold') return set('ok', '', 'Bien retirado. ' + adv.why);
    const clear = pre ? s.pctl < 0.08 || (short && rec === 'raise' && s.pctl < 0.2) : adv.eq > s.need + 0.2;
    return set(clear ? 'bad' : 'meh', 'tight', (clear ? 'Has tirado una mano que había que jugar. ' : 'Retirada demasiado prudente. ') + adv.why);
  }
  if (type === 'check') {
    if (rec === 'raise') return set((!pre && adv.eq > 0.75 && h.street === 3) || (pre && s.pctl < 0.04) ? 'bad' : 'meh', 'valor', adv.why);
    return set('ok', '', 'Correcto pasar.');
  }
  if (type === 'call') {
    if (rec === 'fold') {
      const clear = pre ? s.pctl > 0.45 || L.toCall > s.stack * 0.25 : adv.eq < s.need - 0.1;
      return set(clear ? 'bad' : 'meh', pre ? 'loose' : 'odds', adv.why);
    }
    if (pre && !s.raised && !s.limpers && pid !== h.sbPid && rec === 'raise' && !adv.shove) return set('meh', 'limp', 'Entrar solo igualando la ciega (limp) te quita la iniciativa. Con esta mano es mejor subir a unas 2,5 ciegas.');
    if (pre && rec === 'raise' && adv.shove && L.canRaise && L.toCall < s.stack) return set('meh', 'push', 'Con pocas fichas es mejor ir all-in que solo igualar: ' + adv.why);
    if (rec === 'raise') return set((s.pctl < 0.03 && pre) || adv.eq > 0.85 ? 'meh' : 'ok', 'valor', 'Igualar vale, pero subir sacaba más valor. ' + adv.why);
    return set('ok', '', 'Bien pagado. ' + adv.why);
  }
  // subida
  const to = action.to, allin = to >= L.maxTo;
  if (rec === 'fold' || (rec === 'check' && pre)) {
    if (allin && s.bbs > 25) return set('bad', 'allin', `All-in de ${Math.round(s.bbs)} ciegas con esta mano: arriesgas muchísimo y solo te pagan las mejores.`);
    const clear = pre ? s.pctl > 0.55 || (allin && s.pctl > 0.3) : adv.eq < 0.25 && allin;
    return set(clear ? 'bad' : 'meh', pre ? 'loose' : 'farol', (pre ? '' : 'Farol arriesgado. ') + adv.why);
  }
  if (rec === 'check') {
    if (adv.eq < 0.3) return set('meh', 'farol', `Farol: con equity ${pc(adv.eq)} solo ganas si todos se retiran. Funciona mejor contra un solo rival y con algún proyecto.`);
    return set('meh', 'bote', 'Con una mano media suele ser mejor pasar: si apuestas, te pagan las mejores y se retiran las peores.');
  }
  if (rec === 'call') {
    if (allin && s.stack > s.pot * 2) return set('meh', 'allin', 'All-in demasiado grande para una mano que solo daba para igualar.');
    return set('meh', 'agresivo', 'Subir es agresivo aquí. ' + adv.why);
  }
  // recomendado subir: revisar tamaño
  if (allin && !adv.shove && s.bbs > 25 && adv.to < L.maxTo) return set('meh', 'tamaño', `Buena idea subir, pero el all-in es excesivo con ${Math.round(s.bbs)} ciegas: solo te pagarán manos mejores.`);
  if (pre && !allin && !s.raised && to > h.bb * (5 + s.limpers)) return set('meh', 'tamaño', 'Subida demasiado grande. Antes del flop basta con 2,5 a 3 ciegas (más una por cada limper).');
  if (pre && !allin && s.bbs <= 10) return set('meh', 'push', 'Con menos de 10 ciegas no dejes fichas atrás: all-in directamente.');
  if (!pre && !allin && L.canCheck && to - x.street < s.pot * 0.25) return set('meh', 'tamaño', 'Apuesta muy pequeña: regalas cartas baratas. Prueba entre medio bote y tres cuartos.');
  return set('ok', '', 'Buena jugada. ' + adv.why);
}
const TAGS = {
  gratis: ['Te retiras pudiendo pasar', 'Si no cuesta fichas, pasa siempre.'],
  tight: ['Te retiras demasiado', 'Mira el porcentaje que necesitas para pagar antes de tirar.'],
  loose: ['Juegas demasiadas manos', 'Antes del flop, tirar es gratis. Juega menos manos y más fuertes, sobre todo en posición temprana.'],
  odds: ['Pagas sin que salgan las cuentas', 'Compara lo que cuesta igualar con lo que hay en el bote.'],
  limp: ['Entras igualando la ciega', 'Si la mano merece jugarse, casi siempre merece subirse.'],
  push: ['Mal con pocas fichas', 'Por debajo de 12 ciegas: all-in o retirarse.'],
  valor: ['Dejas fichas por ganar', 'Con manos fuertes, apuesta y sube.'],
  allin: ['All-in desproporcionados', 'Ajusta la apuesta al bote, no a tu stack.'],
  farol: ['Faroles sin respaldo', 'Farolea contra un rival, con proyecto y una historia creíble.'],
  bote: ['Inflas el bote con manos medias', 'Manos medias, botes pequeños.'],
  agresivo: ['Subes cuando bastaba igualar', 'Reserva las subidas para valor y proyectos fuertes.'],
  'tamaño': ['Tamaño de apuesta', 'Preflop 2,5-3 ciegas; después, medio a tres cuartos del bote.']
};
const A = {decide, advise, review, posName, pushPct, TAGS};
root.AI = A;
if (typeof module !== 'undefined') module.exports = A;
})(typeof window !== 'undefined' ? window : globalThis);
