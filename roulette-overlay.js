/* Roulette predictor add-on.
   Runs inside the page that shows the wheel's video. It stays dormant for everyone
   except a device that has turned it on, by opening the page once with #predictor
   at the end of its address, or by running the bookmark. */
(function () {
  'use strict';
  if (window.__rpo) { window.__rpo.toggle(); return; }
  var ON = 'roulette-overlay-on', q = location.hash + ' ' + location.search, on = false;
  // Loaded on request (bookmark or Shortcut): the script's own address ends in ?go.
  var cs = document.currentScript, go = !!window.__rpoGo || !!(cs && cs.src && /[?&#]go\b/.test(cs.src));
  try { on = localStorage.getItem(ON) === '1'; } catch (e) {}
  if (/predictor=off/.test(q)) { try { localStorage.removeItem(ON); } catch (e) {} on = false; }
  else if (go || /[#?&]predictor\b/.test(q)) { on = true; try { localStorage.setItem(ON, '1'); } catch (e) {} }
  if (!on) {
    // Adding #predictor to the address of a page that's already open: turn on and reload.
    window.addEventListener('hashchange', function () { if (/predictor/.test(location.hash) && !/predictor=off/.test(location.hash)) { try { localStorage.setItem(ON, '1'); } catch (e) {} location.reload(); } });
    return;
  }
// Roulette prediction engine + simulator. Plain script; exposes RP (and module.exports in node).
const RP = (() => {
  const TAU = Math.PI * 2;
  const ORDERS = {
    eu: [0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26],
    us: [0,28,9,26,30,11,7,20,32,17,5,22,34,15,3,24,36,13,1,37,27,10,25,29,12,8,19,31,18,6,21,33,16,4,23,35,14,2]
  };
  // Mirrored camera images show the pockets in the opposite order.
  ORDERS['eu-m'] = [0, ...ORDERS.eu.slice(1).reverse()];
  ORDERS['us-m'] = [0, ...ORDERS.us.slice(1).reverse()];
  const REDS = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
  const label = n => n === 37 ? '00' : String(n);
  const color = n => (n === 0 || n === 37) ? 'g' : REDS.has(n) ? 'r' : 'b';
  const wrap = (x, N) => ((x % N) + N) % N;
  const wrapC = (x, N) => wrap(x + N / 2, N) - N / 2;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const DEF = { a: 0.25, c: 0.005, wc: TAU / 1.3, alpha: 0, tau: 1.0 };

  // Ball on the track: d\u03c9/dt = -(A + C \u03c9\u00b2). Closed-form trajectory from \u03c90 at t=0.
  function law(w0, A, C) {
    A = Math.max(A, 1e-3); C = Math.max(C, 1e-5);
    const q = Math.sqrt(A / C), s = Math.sqrt(A * C), u0 = Math.atan(w0 / q), cu0 = Math.cos(u0);
    return {
      w: t => { const u = u0 - s * t; return u <= 0 ? 0 : q * Math.tan(u); },
      phi: t => { const u = Math.max(0, u0 - s * t); return Math.log(Math.cos(u) / cu0) / C; },
      tPhi: p => { const x = cu0 * Math.exp(C * p); return x >= 1 ? Infinity : (u0 - Math.acos(x)) / s; },
      tW: w => (u0 - Math.atan(Math.max(w, 0) / q)) / s
    };
  }

  // Fit ball taps (absolute seconds, one per revolution past the reference).
  function fitBall(ts, cal) {
    const n = ts.length - 1;
    if (n < 2) return null;
    const t0 = ts[0], y = ts.map(t => t - t0);
    for (let i = 1; i <= n; i++) if (!(y[i] > y[i - 1])) return null;
    const st = cal.st || 0.03, sk = cal.sk || 0.06;
    const res = (w, k) => {
      const L = law(w, k * cal.a, k * cal.c), r = [];
      for (let i = 1; i <= n; i++) { const tp = L.tPhi(TAU * i); r.push(isFinite(tp) ? tp - y[i] : 5); }
      r.push((k - 1) / sk * st);
      return r;
    };
    const ss = r => r.reduce((s, v) => s + v * v, 0);
    const P1 = y[1], w1 = TAU / P1;
    let w = w1 + (cal.a + cal.c * w1 * w1) * P1 / 2, k = 1, lam = 1e-3;
    let r = res(w, k), cost = ss(r);
    for (let it = 0; it < 40; it++) {
      const h1 = 1e-4 * w, h2 = 1e-4;
      const r1 = res(w + h1, k), r2 = res(w, k + h2);
      let a11 = 0, a12 = 0, a22 = 0, g1 = 0, g2 = 0;
      for (let i = 0; i < r.length; i++) {
        const j1 = (r1[i] - r[i]) / h1, j2 = (r2[i] - r[i]) / h2;
        a11 += j1 * j1; a12 += j1 * j2; a22 += j2 * j2; g1 += j1 * r[i]; g2 += j2 * r[i];
      }
      const b11 = a11 * (1 + lam) + 1e-12, b22 = a22 * (1 + lam) + 1e-12, det = b11 * b22 - a12 * a12;
      if (!(Math.abs(det) > 0)) break;
      const d1 = -(b22 * g1 - a12 * g2) / det, d2 = -(b11 * g2 - a12 * g1) / det;
      const wn = Math.max(0.5, w + d1), kn = clamp(k + d2, 0.3, 3);
      const rn = res(wn, kn), cn = ss(rn);
      if (cn < cost) {
        const done = Math.abs(wn - w) < 1e-7 && Math.abs(kn - k) < 1e-7;
        w = wn; k = kn; r = rn; cost = cn; lam *= 0.3;
        if (done) break;
      } else { lam *= 10; if (lam > 1e8) break; }
    }
    const L = law(w, k * cal.a, k * cal.c);
    let e = 0; for (let i = 1; i <= n; i++) { const d = L.tPhi(TAU * i) - y[i]; e += isFinite(d) ? d * d : 1; }
    return { t0, w0: w, k, L, rms: Math.sqrt(e / n), last: y[n], n };
  }

  // Rotor taps: green zero passing the same reference. Linear fit of tap time vs turn count.
  function fitRotor(zs) {
    const m = zs.length;
    if (m < 2) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    zs.forEach((t, i) => { sx += i; sy += t; sxx += i * i; sxy += i * t; });
    const P = (m * sxy - sx * sy) / (m * sxx - sx * sx), z0 = (sy - P * sx) / m;
    if (!(P > 0.8 && P < 12)) return null;
    return { z0, P, W: TAU / P, m };
  }

  // Predict: where (pocket index along the clockwise wheel order) the ball ends up.
  function predict(sp, cal, N) {
    const bt = sp.ball.length > 12 ? sp.ball.slice(-12) : sp.ball;
    const fb = fitBall(bt, cal), fr = fitRotor(sp.rotor);
    if (!fb || !fr) return { fb, fr };
    let td = fb.L.tW(cal.wc);
    const late = !(td > fb.last);
    if (late) td = fb.last;
    const phiD = fb.L.phi(td), tDrop = fb.t0 + td;
    const B = sp.dir * phiD;
    const rdir = sp.rdir || -sp.dir, m = -sp.dir * rdir;
    const Z = rdir * TAU * (tDrop - fr.z0) / fr.P;
    const iDrop = wrap((B - Z) / TAU * N, N);
    const offP = cal.alpha + m * cal.tau * fr.W * N / TAU;
    const iFinal = wrap(iDrop + sp.dir * offP, N);
    return { fb, fr, td, tDrop, late, iDrop, iFinal, center: wrap(Math.round(iFinal), N) };
  }

  const circ = (vals, N) => {
    let c = 0, s = 0;
    for (const v of vals) { c += Math.cos(v / N * TAU); s += Math.sin(v / N * TAU); }
    const n = vals.length || 1, R = Math.hypot(c, s) / n;
    return { mean: wrapC(Math.atan2(s, c) / TAU * N, N), R, c, s };
  };

  // Calibrate from logged spins (seconds; result = number or null; drop = seconds or null).
  function calibrate(spins, wheel, forceLaw) {
    const order = ORDERS[wheel], N = order.length;
    // 1. Ball slowdown law from consecutive revolution times, pooled.
    let S = [0, 0, 0, 0, 0], np = 0; // \u03a31, \u03a3x, \u03a3x\u00b2, \u03a3y, \u03a3xy with x = \u03c9\u0304\u00b2, y = decel
    for (const sp of spins) {
      const b = sp.ball; if (b.length < 4) continue;
      const om = [], mid = [];
      for (let i = 1; i < b.length; i++) { om.push(TAU / (b[i] - b[i - 1])); mid.push((b[i] + b[i - 1]) / 2); }
      for (let i = 1; i < om.length; i++) {
        const D = -(om[i] - om[i - 1]) / (mid[i] - mid[i - 1]), x = ((om[i] + om[i - 1]) / 2) ** 2;
        if (!isFinite(D) || D < -3 || D > 5) continue;
        S[0]++; S[1] += x; S[2] += x * x; S[3] += D; S[4] += x * D; np++;
      }
    }
    let a = DEF.a, c = DEF.c;
    if (np >= 8) {
      const n0 = 40;
      // scale-only estimate on default shape
      let num = 0, den = 0;
      // recompute via sums: f = a0 + c0 x ; \u03a3 D f / \u03a3 f\u00b2
      num = DEF.a * S[3] + DEF.c * S[4];
      den = DEF.a * DEF.a * S[0] + 2 * DEF.a * DEF.c * S[1] + DEF.c * DEF.c * S[2];
      const sc = clamp(num / den, 0.3, 3);
      let aF = DEF.a * sc, cF = DEF.c * sc;
      if (np >= 30) {
        const det = S[0] * S[2] - S[1] * S[1];
        if (det > 0) {
          const c2 = (S[0] * S[4] - S[1] * S[3]) / det, a2 = (S[3] - c2 * S[1]) / S[0];
          if (a2 > 0.02 && c2 >= 0) { aF = a2; cF = c2; }
        }
      }
      a = clamp((np * aF + n0 * DEF.a * sc) / (np + n0), 0.02, 1.5);
      c = clamp((np * cF + n0 * DEF.c * sc) / (np + n0), 1e-5, 0.03);
    }
    if (forceLaw) { a = forceLaw.a; c = forceLaw.c; }
    // 2. Speed at which the ball leaves the track, from DROP taps.
    const base = { a, c, wc: DEF.wc, alpha: 0, tau: 0, st: spins.st };
    const ws = [];
    for (const sp of spins) {
      if (sp.drop == null) continue;
      const fb = fitBall(sp.ball.length > 12 ? sp.ball.slice(-12) : sp.ball, base); if (!fb) continue;
      const w = fb.L.w(sp.drop - fb.t0);
      if (w > 2 && w < 10) ws.push(w);
    }
    ws.sort((x, y) => x - y);
    const wc = ws.length >= 3 ? ws[ws.length >> 1] : DEF.wc;
    base.wc = wc;
    // 3. Offset between drop pocket and final pocket: alpha + tau \u00d7 rotor speed.
    const rows = [];
    for (const sp of spins) {
      if (sp.result == null) continue;
      const idx = order.indexOf(sp.result); if (idx < 0) continue;
      const p = predict(sp, base, N); if (p.iDrop == null) continue;
      rows.push({ sp, iDrop: p.iDrop, W: p.fr.W * -sp.dir * (sp.rdir || -sp.dir), idx, off: wrapC(sp.dir * (idx - p.iDrop), N) });
    }
    const n = rows.length;
    let tau = DEF.tau;
    if (n >= 12) {
      let best = -1;
      for (let t = 0; t <= 4.0001; t += 0.05) {
        const R = circ(rows.map(r => r.off - t * r.W * N / TAU), N).R - 0.02 * (t - DEF.tau) ** 2;
        if (R > best) { best = R; tau = t; }
      }
    }
    const resid = rows.map(r => r.off - tau * r.W * N / TAU);
    const cm = circ(resid, N);
    const alpha = n ? cm.mean : DEF.alpha;
    const spread = n >= 2 ? Math.sqrt(-2 * Math.log(Math.max(cm.R, 1e-9))) * N / TAU : null;
    // 4. Leave-one-out misses (pockets, + = ball went further than predicted).
    const errors = rows.map((r, i) => {
      const th = resid[i] / N * TAU;
      const al = n > 1 ? Math.atan2(cm.s - Math.sin(th), cm.c - Math.cos(th)) / TAU * N : DEF.alpha;
      const center = Math.round(wrap(r.iDrop + r.sp.dir * (al + tau * r.W * N / TAU), N));
      return Math.round(wrapC(r.sp.dir * (r.idx - center), N));
    });
    return { a, c, wc, alpha, tau, n, nDrop: ws.length, np, spread, errors, ids: rows.map(r => r.sp.id), N, wheel };
  }

  const hitRate = (errors, width) => {
    if (!errors.length) return null;
    const h = (width - 1) / 2;
    return errors.filter(e => Math.abs(e) <= h).length / errors.length;
  };

  // Sector of pocket indices centred on `center`.
  const sector = (center, width, N) => {
    const h = (width - 1) / 2, out = [];
    for (let d = -h; d <= h; d++) out.push(wrap(center + d, N));
    return out;
  };

  // ---------- Simulator ----------
  function rng(seed) {
    let a = seed >>> 0;
    const f = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    f.g = () => { let u = 0, v = 0; while (u === 0) u = f(); while (v === 0) v = f(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v); };
    return f;
  }
  const simWheel = R => ({ a: 0.2, b: 0.02, c: 0.0045, wc: 4.6, tiltA: 0.03, tiltPh: R() * TAU });

  // One spin of a virtual wheel. Angles are clockwise from the reference mark (seen from above).
  // dir: +1 ball clockwise, -1 counter-clockwise; rotor turns the other way.
  function simSpin(R, P, dir, wheel, rec) {
    const order = ORDERS[wheel], N = order.length, dP = TAU / N, dt = 1 / 240;
    const Wr0 = TAU / (2.4 + R() * 2.2), rdec = 0.003;
    let z = R() * TAU, wr = Wr0;
    const b0 = R() * TAU;
    let w = 10 + R() * 3.5, phi = 0, t = 0;
    const sc = 1 + R.g() * 0.04, wcS = P.wc * (1 + R.g() * 0.012);
    const T = [], BA = [], BR = [], ZA = [];
    const ballPass = [], rotorPass = [];
    const push = (ba, br) => { if (rec) { T.push(t); BA.push(ba); BR.push(br); ZA.push(z); } };
    const passes = (prev, cur, arr, tPrev) => {
      const kp = Math.floor(prev / TAU), kc = Math.floor(cur / TAU);
      if (kp !== kc) { const edge = Math.max(kp, kc) * TAU; arr.push(tPrev + dt * (edge - prev) / (cur - prev)); }
    };
    push(b0, 1);
    // Phase 1: ball rolls on the track
    while (w > wcS && t < 60) {
      const ang = b0 + dir * phi;
      const dw = -sc * (P.a + P.b * w + P.c * w * w) - P.tiltA * Math.sin(ang - P.tiltPh);
      const zPrev = z, tPrev = t;
      w += dw * dt; phi += w * dt; t += dt;
      wr -= rdec * dt; z -= dir * wr * dt;
      passes(ang, b0 + dir * phi, ballPass, tPrev);
      passes(zPrev, z, rotorPass, tPrev);
      push(b0 + dir * phi, 1);
    }
    const tDrop = t;
    // Phase 2: falls off the track, crosses the deflectors, reaches the rotor
    const Tf = 0.85 + R.g() * 0.06, hit = R() < 0.6, tHit = Tf * (0.25 + 0.6 * R()), f = 0.6 + R() * 0.55;
    let ba = b0 + dir * phi;
    while (t < tDrop + Tf) {
      const p = (t - tDrop) / Tf, zPrev = z, tPrev = t;
      const wf = wcS * (1 + 0.35 * p) * (hit && t - tDrop > tHit ? f : 1);
      ba += dir * wf * dt; t += dt; wr -= rdec * dt; z -= dir * wr * dt;
      passes(zPrev, z, rotorPass, tPrev);
      push(ba, 1 - p * p * (3 - 2 * p));
    }
    // Phase 3: bounces among the pocket frets, then settles
    const psi0 = ba - z;
    const mix = R();
    const E = mix < 0.6 ? 3 + R.g() * 2.5 : mix < 0.9 ? 5 + R.g() * 6 : R() * N;
    const raw = psi0 + dir * E * dP;
    const k = Math.round(wrap(raw / dP, N)) % N;
    const kU = Math.round(raw / dP); // unwrapped pocket nearest raw
    const psiEnd = kU * dP;
    const Tb = 1.3 + R() * 1.3, tLand = t;
    while (t < tLand + Tb) {
      const u = (t - tLand) / Tb, e = 1 - (1 - u) ** 3, zPrev = z, tPrev = t;
      const psi = psi0 + (psiEnd - psi0) * e + 0.5 * dP * Math.sin(u * Math.PI * 6) * (1 - u) ** 2;
      t += dt; wr -= rdec * dt; z -= dir * wr * dt;
      passes(zPrev, z, rotorPass, tPrev);
      push(z + psi, 0.22 * Math.abs(Math.sin(u * Math.PI * 4)) * (1 - u) ** 2);
    }
    const tSettle = t;
    for (let i = 0; i < 240 * 2; i++) { const zPrev = z, tPrev = t; t += dt; wr -= rdec * dt; z -= dir * wr * dt; passes(zPrev, z, rotorPass, tPrev); push(z + psiEnd, 0); }
    return {
      dir, wheel, N, result: order[k], tDrop, tSettle, ballPass, rotorPass, wrEnd: wr, psiEnd,
      T: rec ? Float64Array.from(T) : null, BA: rec ? Float64Array.from(BA) : null,
      BR: rec ? Float32Array.from(BR) : null, ZA: rec ? Float64Array.from(ZA) : null
    };
  }

  // Sample a recorded spin at time t.
  function simAt(s, t) {
    const T = s.T, n = T.length;
    if (t <= 0) return { b: s.BA[0], r: s.BR[0], z: s.ZA[0] };
    if (t >= T[n - 1]) {
      const z = s.ZA[n - 1] - s.dir * s.wrEnd * (t - T[n - 1]);
      return { b: z + s.psiEnd, r: 0, z };
    }
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    const f = (t - T[lo]) / (T[hi] - T[lo]);
    return { b: s.BA[lo] + (s.BA[hi] - s.BA[lo]) * f, r: s.BR[lo] + (s.BR[hi] - s.BR[lo]) * f, z: s.ZA[lo] + (s.ZA[hi] - s.ZA[lo]) * f };
  }

  // Synthetic taps a person might make on a simulated spin.
  // jit: tap timing noise (s); cut: stop tapping the ball this long before it drops; maxB: ball taps kept.
  function synthTaps(s, R, jit, cut, maxB) {
    const rotor = s.rotorPass.filter(t => t > 0.3 && t < s.tDrop).slice(0, 2).map(t => t + R.g() * jit);
    let ball = s.ballPass.filter(t => t > 0.5 && t < s.tDrop - cut);
    ball = ball.slice(-maxB).map(t => t + R.g() * jit);
    for (let i = 1; i < ball.length; i++) if (ball[i] <= ball[i - 1]) ball[i] = ball[i - 1] + 0.01;
    const drop = s.tDrop + 0.15 + R.g() * 0.05;
    return { ball, rotor, drop };
  }

  return { TAU, ORDERS, label, color, wrap, wrapC, DEF, law, fitBall, fitRotor, predict, calibrate, hitRate, sector, rng, simWheel, simSpin, simAt, synthTaps };
})();

const E = RP, TAU = E.TAU, K = 360, ST = 0.004;
const pct = x => Math.round(x * 100) + '%';
const WIDTHS = [1, 3, 5, 7, 9, 11, 13, 15, 17];
const wrapPi = x => x - TAU * Math.floor((x + Math.PI) / TAU);
const KEY = 'roulette-overlay-v1';
const WKEYS = ['eu', 'us', 'eu-m', 'us-m'];

// ---------- saved data ----------
const defSet = () => ({ wheelMode: 'auto', mirrorMode: 'auto', width: 9, thrBall: 35, thrGreen: 14, top: false });
const okNum = (x, lo, hi) => typeof x === 'number' && isFinite(x) && x >= lo && x <= hi;
function cleanSpin(s) {
  if (!s || typeof s !== 'object' || !s.id) return null;
  const arr = a => Array.isArray(a) ? a.filter(v => okNum(v, -1e8, 1e8)).slice(0, 80) : [];
  return { id: String(s.id).slice(0, 40), at: okNum(s.at, 0, 1e14) ? s.at : 0, dir: s.dir === -1 ? -1 : 1, rdir: s.rdir === 1 ? 1 : s.rdir === -1 ? -1 : (s.dir === -1 ? 1 : -1),
    wheel: WKEYS.includes(s.wheel) ? s.wheel : 'eu', ball: arr(s.ball), rotor: arr(s.rotor), drop: okNum(s.drop, -1e8, 1e8) ? s.drop : null,
    result: Number.isInteger(s.result) && s.result >= 0 && s.result <= 37 ? s.result : null, how: s.how === 'angle' ? 'angle' : 'timing' };
}
function cleanGeo(g) {
  if (!g || typeof g !== 'object') return null;
  const ks = ['cx', 'cy', 'a', 'b', 'phi', 'ref', 'rp', 'rz'];
  if (!ks.every(k => okNum(g[k], -1e5, 1e5)) || g.a <= 0 || g.b <= 0) return null;
  const o = {}; ks.forEach(k => o[k] = g[k]);
  for (const k of ['r1', 'r2']) if (okNum(g[k], 0, 2)) o[k] = g[k];
  for (const k of ['vw', 'vh']) if (okNum(g[k], 1, 1e5)) o[k] = g[k];
  o.auto = !!g.auto; o.trOk = g.trOk !== false; o.pkOk = g.pkOk !== false; o.pts = [];
  return o;
}
let D = { set: defSet(), geo: { live: null }, spins: { live: [] } };
try {
  const j = JSON.parse(localStorage.getItem(KEY) || 'null');
  if (j) {
    const s = Object.assign(defSet(), j.set || {});
    D.set = { wheelMode: ['auto', 'eu', 'us'].includes(s.wheelMode) ? s.wheelMode : 'auto', mirrorMode: ['auto', 'off', 'on'].includes(s.mirrorMode) ? s.mirrorMode : 'auto',
      width: WIDTHS.includes(s.width) ? s.width : 9, thrBall: okNum(s.thrBall, 5, 200) ? s.thrBall : 35, thrGreen: okNum(s.thrGreen, 2, 100) ? s.thrGreen : 14, top: !!s.top };
    D.geo.live = cleanGeo(j.geo && j.geo.live);
    D.spins.live = (j.spins && Array.isArray(j.spins.live) ? j.spins.live : []).map(cleanSpin).filter(Boolean);
  }
} catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {} };

// ---------- names the shared tracking code expects ----------
const PHONE = matchMedia('(pointer: coarse)').matches, WORKW = PHONE ? 480 : 640;
const SRC = { kind: 'live' }, DM = { s: null };
let mode = null, P = 'pred';
const setKey = () => 'live';
const AU = { us: 0, eu: 0, mir: 0, nomir: 0, wheel: null, mirror: null };
const resetAU = () => { AU.us = AU.eu = AU.mir = AU.nomir = 0; AU.wheel = null; AU.mirror = null; };
const EW = () => D.set.wheelMode !== 'auto' ? D.set.wheelMode : (AU.wheel || 'eu');
const EM = () => D.set.mirrorMode === 'on' ? true : D.set.mirrorMode === 'off' ? false : !!AU.mirror;
const wkey = () => EW() + (EM() ? '-m' : '');
const geo = () => D.geo.live;
function setGeo(g) { if (g) { g.vw = V.vw; g.vh = V.vh; } D.geo.live = g; save(); V.geoT = null; }

// ---------- calibration ----------
const calC = {};
const toSec = s => ({ id: s.id, dir: s.dir, rdir: s.rdir, ball: s.ball.map(v => v / 1000), rotor: s.rotor.map(v => v / 1000), drop: s.drop == null ? null : s.drop / 1000, result: s.result });
function cal() {
  const k = setKey() + '|' + wkey();
  if (!calC[k]) { const sp = D.spins[setKey()].filter(s => s.wheel === wkey()).map(toSec); sp.st = ST; const c = E.calibrate(sp, wkey()); c.st = ST; calC[k] = c; }
  return calC[k];
}

// ---------- geometry ----------
function toImg(g, r, th) { const x = g.a * r * Math.cos(th), y = g.b * r * Math.sin(th), c = Math.cos(g.phi), s = Math.sin(g.phi); return [g.cx + x * c - y * s, g.cy + x * s + y * c]; }
function toNorm(g, px, py) { const dx = px - g.cx, dy = py - g.cy, c = Math.cos(g.phi), s = Math.sin(g.phi); const x = (dx * c + dy * s) / g.a, y = (-dx * s + dy * c) / g.b; return [Math.hypot(x, y), Math.atan2(y, x)]; }
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i; for (let j = i + 1; j < n; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
    [M[i], M[p]] = [M[p], M[i]];
    if (Math.abs(M[i][i]) < 1e-12) return null;
    for (let j = i + 1; j < n; j++) { const f = M[j][i] / M[i][i]; for (let k = i; k <= n; k++) M[j][k] -= f * M[i][k]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let k = i + 1; k < n; k++) s -= M[i][k] * x[k]; x[i] = s / M[i][i]; }
  return x;
}
function lsq(rows, ys) {
  const n = rows[0].length, A = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  rows.forEach((r, i) => { for (let j = 0; j < n; j++) { b[j] += r[j] * ys[i]; for (let k = 0; k < n; k++) A[j][k] += r[j] * r[k]; } });
  return solve(A, b);
}
function fitEllipse(pts) {
  if (pts.length < 3) return null;
  const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length, my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const sc = Math.max(...pts.map(p => Math.max(Math.abs(p[0] - mx), Math.abs(p[1] - my)))) || 1;
  const P = pts.map(p => [(p[0] - mx) / sc, (p[1] - my) / sc]);
  if (pts.length < 5) {
    const s = lsq(P.map(p => [p[0], p[1], 1]), P.map(p => -(p[0] * p[0] + p[1] * p[1])));
    if (!s) return null;
    const cx = -s[0] / 2, cy = -s[1] / 2, r2 = cx * cx + cy * cy - s[2];
    if (!(r2 > 0)) return null;
    return { cx: cx * sc + mx, cy: cy * sc + my, a: Math.sqrt(r2) * sc, b: Math.sqrt(r2) * sc, phi: 0 };
  }
  const s = lsq(P.map(p => [p[0] * p[0], p[0] * p[1], p[1] * p[1], p[0], p[1]]), P.map(() => 1));
  if (!s) return null;
  const [A, B, C, Dd, Ee] = s, det = 4 * A * C - B * B;
  if (!(det > 0)) return null;
  const x0 = (-2 * C * Dd + B * Ee) / det, y0 = (B * Dd - 2 * A * Ee) / det;
  const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + Dd * x0 + Ee * y0 - 1;
  const phi = 0.5 * Math.atan2(B, A - C), co = Math.cos(phi), si = Math.sin(phi);
  const la = A * co * co + B * si * co + C * si * si, lb = A * si * si - B * si * co + C * co * co;
  if (!(-F0 / la > 0 && -F0 / lb > 0)) return null;
  return { cx: x0 * sc + mx, cy: y0 * sc + my, a: Math.sqrt(-F0 / la) * sc, b: Math.sqrt(-F0 / lb) * sc, phi };
}

// ---------- vision ----------
let work = document.createElement('canvas'), wctx = work.getContext('2d', { willReadFrequently: true });
const V = { w: 0, h: 0, sc: 1, vw: 0, vh: 0, lut: null, bg: null, t: 0, fpsT: [], fps: 0,
  tr: new Float32Array(K), pk: new Float32Array(K), gr: new Float32Array(K), rd: new Float32Array(K), ss: new Float32Array(K), ps: new Float32Array(K), gs: new Float32Array(K),
  ball: null, ballP: null, zero: null, tmp: new Float32Array(K) };
function setSize(vw, vh) {
  if (!vw || !vh || (vw === V.vw && vh === V.vh)) return;
  V.vw = vw; V.vh = vh;
  buildLUT();
}
function buildLUT() {
  const g = geo();
  V.lut = null;
  if (!g || !V.vw) { V.bg = null; return; }
  // Work only on the wheel's neighbourhood, at up to 640 px across.
  const ex = Math.hypot(g.a * Math.cos(g.phi), g.b * Math.sin(g.phi)) * 1.35, ey = Math.hypot(g.a * Math.sin(g.phi), g.b * Math.cos(g.phi)) * 1.35;
  const x0 = Math.max(0, Math.floor(g.cx - ex)), y0 = Math.max(0, Math.floor(g.cy - ey)), x1 = Math.min(V.vw, Math.ceil(g.cx + ex)), y1 = Math.min(V.vh, Math.ceil(g.cy + ey));
  const cw = Math.max(8, x1 - x0), ch = Math.max(8, y1 - y0), sc = Math.min(1, WORKW / Math.max(cw, ch));
  V.crop = { x: x0, y: y0, w: cw, h: ch }; V.sc = sc; V.w = Math.max(8, Math.round(cw * sc)); V.h = Math.max(8, Math.round(ch * sc));
  if (work.width !== V.w || work.height !== V.h) { work.width = V.w; work.height = V.h; }
  const mk = (r0, r1, n) => {
    const idx = new Int32Array(K * n);
    for (let k = 0; k < K; k++) {
      const th = k / K * TAU;
      for (let j = 0; j < n; j++) {
        const r = r0 + (r1 - r0) * j / (n - 1), [x, y] = toImg(g, r, th), xi = Math.round((x - x0) * sc), yi = Math.round((y - y0) * sc);
        idx[k * n + j] = xi >= 0 && yi >= 0 && xi < V.w && yi < V.h ? (yi * V.w + xi) * 4 : -1;
      }
    }
    return { idx, n };
  };
  const r1 = g.r1 || g.rp - 0.06, r2 = g.r2 || g.rz + 0.12;
  // Until a spin confirms them, search a wide band for the ball's path and the pocket ring.
  const trB = g.trOk ? [0.94, 1.06, 5] : [Math.max(0.85, r2 + 0.04), 1.3, 9];
  const sig = [x0, y0, cw, ch, V.w, ...trB].join();
  if (sig !== V.sig) { V.bg = null; V.sig = sig; }
  V.lut = { tr: mk(...trB), pk: g.pkOk ? mk(g.rp - 0.045, g.rp + 0.045, 5) : mk(r1 + 0.02, r1 + 0.5 * (r2 - r1), 7), gr: mk(g.rz - 0.07, g.rz + 0.07, 5) };
}
const cd = (a, b) => { const d = Math.abs(a - b) % K; return Math.min(d, K - d); };
function smooth(src, dst, h) { for (let k = 0; k < K; k++) { let s = 0; for (let j = -h; j <= h; j++) s += src[(k + j + K) % K]; dst[k] = s / (2 * h + 1); } }
function peak(a, excl, exW) { let km = -1, vm = -Infinity; for (let k = 0; k < K; k++) if ((excl < 0 || cd(k, excl) > exW) && a[k] > vm) { vm = a[k]; km = k; } return [km, vm]; }
function sub(a, k) { const y0 = a[(k - 1 + K) % K], y1 = a[k], y2 = a[(k + 1) % K], den = y0 - 2 * y1 + y2; const o = den < 0 ? 0.5 * (y0 - y2) / den : 0; return (k + Math.max(-0.5, Math.min(0.5, o))) / K * TAU; }
function median(a) { const b = Float32Array.from(a).sort(); return b[b.length >> 1]; }
// Whiteness of the work image at wheel coordinates (r, th).
function wpx(r, th) {
  const g = geo(), d = V.d, [x, y] = toImg(g, r, th), xi = Math.round((x - V.crop.x) * V.sc), yi = Math.round((y - V.crop.y) * V.sc);
  if (!d || xi < 0 || yi < 0 || xi >= V.w || yi >= V.h) return 0;
  const i = (yi * V.w + xi) * 4; return Math.min(d[i], d[i + 1], d[i + 2]);
}
// Radius at which something white sits at angle th, compared with the same radius a quarter-turn either side.
function radialPeak(th, r0, r1) {
  let best = 0, br = null;
  for (let r = r0; r <= r1; r += 0.01) { const v = wpx(r, th) - (wpx(r, th + 1.57) + wpx(r, th - 1.57)) / 2; if (v > best) { best = v; br = r; } }
  return best > 40 ? br : null;
}
function process(el, t) {
  if (!V.lut) return;
  const C = V.crop, g = geo();
  wctx.drawImage(el, C.x, C.y, C.w, C.h, 0, 0, V.w, V.h);
  let d; try { d = wctx.getImageData(0, 0, V.w, V.h).data; } catch (e) { blocked(); return; }
  const L = V.lut, nT = L.tr.n, nP = L.pk.n, nG = L.gr.n;
  V.d = d;
  for (let k = 0; k < K; k++) {
    let mt = 0, mp = 0, gs = 0, rs = 0, ng = 0;
    for (let j = 0; j < nT; j++) { const i = L.tr.idx[k * nT + j]; if (i >= 0) { const w = Math.min(d[i], d[i + 1], d[i + 2]); if (w > mt) mt = w; } }
    for (let j = 0; j < nP; j++) { const i = L.pk.idx[k * nP + j]; if (i >= 0) { const w = Math.min(d[i], d[i + 1], d[i + 2]); if (w > mp) mp = w; } }
    for (let j = 0; j < nG; j++) { const i = L.gr.idx[k * nG + j]; if (i >= 0) { const r = d[i], gg = d[i + 1], b = d[i + 2]; gs += gg - Math.max(r, b); rs += r - Math.max(gg, b); ng++; } }
    V.tr[k] = mt; V.pk[k] = mp; V.gr[k] = ng ? gs / ng : 0; V.rd[k] = ng ? rs / ng : 0;
  }
  // Ball on the track: whiteness above a slowly learned background (the track itself never moves).
  if (!V.bg) V.bg = Float32Array.from(V.tr);
  for (let k = 0; k < K; k++) V.tmp[k] = V.tr[k] - V.bg[k];
  smooth(V.tmp, V.ss, 1);
  const [kb, vb] = peak(V.ss, -1, 0);
  for (let k = 0; k < K; k++) V.tmp[k] = Math.abs(V.ss[k]);
  const noise = median(V.tmp), det = vb > D.set.thrBall && vb > 5 * noise + 4;
  V.ball = det ? sub(V.ss, kb) : null;
  for (let k = 0; k < K; k++) if (!det || cd(k, kb) > 14) V.bg[k] += 0.04 * (V.tr[k] - V.bg[k]);
  // Ball resting in a pocket: brightest wide blob on the pocket ring.
  smooth(V.pk, V.ps, 2);
  const mp = median(V.ps), [kp, vp] = peak(V.ps, -1, 0);
  V.ballP = vp - mp > D.set.thrBall * 1.3 ? sub(V.ps, kp) : null;
  // Green zero on the rotor.
  smooth(V.gr, V.gs, 2);
  const [k1, v1] = peak(V.gs, -1, 0);
  let z = null;
  if (v1 > D.set.thrGreen) {
    const [k2, v2] = peak(V.gs, k1, K * 0.35), two = v2 > v1 * 0.5 && cd(k1, k2) > K * 0.4;
    if (!AU.wheel) { two ? AU.us++ : AU.eu++; if (AU.us + AU.eu >= 40) { AU.wheel = AU.us > AU.eu ? 'us' : 'eu'; autoDecided(); } }
    let kz = k1;
    const off = Math.round(K / (EW() === 'us' ? 38 : 37)), nb = (k, s) => (V.rd[(k + s * off + K) % K] + V.rd[(k + s * (off + 1) + K) % K]) / 2;
    if (EW() === 'us' && two) {
      // 0 sits between two black pockets, 00 between two red ones.
      const n1 = nb(k1, 1) + nb(k1, -1), n2 = nb(k2, 1) + nb(k2, -1);
      if (Math.abs(n1 - n2) > 40 || RT.u == null || t - RT.t >= 0.3) kz = n1 <= n2 ? k1 : k2;
      else { const pred = RT.u + RT.w * (t - RT.t), a1 = Math.abs(wrapPi(sub(V.gs, k1) - pred)), a2 = Math.abs(wrapPi(sub(V.gs, k2) - pred)); kz = a1 <= a2 ? k1 : k2; }
    }
    // European wheels: 32 (red) sits clockwise of 0 and 26 (black) counter-clockwise, unless the picture is mirrored.
    if (AU.wheel === 'eu' && AU.mirror == null) {
      const cw = nb(kz, 1), ccw = nb(kz, -1);
      if (cw - ccw > 25) AU.nomir++; else if (ccw - cw > 25) AU.mir++;
      if (AU.mir + AU.nomir >= 30) { AU.mirror = AU.mir > AU.nomir; autoDecided(); }
    }
    z = sub(V.gs, kz);
  }
  V.zero = z;
  V.t = t;
  if (V.geoT == null) V.geoT = t;
  if (z != null) V.zeroSeen = t;
  // Lost the wheel for a while (camera moved, feed changed): look for it again.
  if (g.auto && t - Math.max(V.zeroSeen || 0, V.geoT) > 10 && T.state === 'idle') { refind('Lost sight of the wheel, looking for it again\u2026'); return; }
  track(t);
}
function autoDecided() { for (const k in calC) delete calC[k]; renderSetup(); renderCalLine(); renderCall(); }

// ---------- finding the wheel ----------
// The rotor's red and black pockets flicker as it turns, so pixel-by-pixel change in redness
// lights up an elliptical ring. Its shape gives the wheel's centre, tilt and size.
let fcv = document.createElement('canvas'), fctx = fcv.getContext('2d', { willReadFrequently: true });
// A canvas that once held a protected video can never be read again: switch to fresh ones.
function freshCanvases() {
  work = document.createElement('canvas'); wctx = work.getContext('2d', { willReadFrequently: true }); work.width = V.w || 8; work.height = V.h || 8;
  fcv = document.createElement('canvas'); fctx = fcv.getContext('2d', { willReadFrequently: true }); fcv.width = F.w || 16; fcv.height = F.h || 16;
}
const F = { on: false, pass: 0, rect: null, w: 0, h: 0, n: 0, t0: null, s1: null, s2: null, fails: 0, prov: null, msg: '' };
function refind(msg) { setGeo(null); resetAU(); V.lut = null; V.bg = null; F.on = false; F.fails = 0; F.msg = msg || ''; T.state = 'idle'; T.spin = null; T.cand = []; RT.u = null; RT.w = 0; RT.cross = []; RF.tr = []; RF.pk = []; renderSetup(); renderState(); renderCall(); }
function finderStart(pass, rect) {
  F.on = true; F.pass = pass; F.rect = rect;
  F.sc = Math.min(1, 360 / Math.max(rect.w, rect.h));
  F.w = Math.max(16, Math.round(rect.w * F.sc)); F.h = Math.max(16, Math.round(rect.h * F.sc)); fcv.width = F.w; fcv.height = F.h;
  F.s1 = new Float32Array(F.w * F.h); F.s2 = new Float32Array(F.w * F.h); F.n = 0; F.t0 = null;
}
function finderFrame(el, t) {
  if (!F.on) finderStart(0, { x: 0, y: 0, w: V.vw, h: V.vh });
  const r = F.rect; fctx.drawImage(el, r.x, r.y, r.w, r.h, 0, 0, F.w, F.h);
  let d; try { d = fctx.getImageData(0, 0, F.w, F.h).data; } catch (e) { blocked(); return; }
  const s1 = F.s1, s2 = F.s2;
  for (let p = 0, i = 0; p < s1.length; p++, i += 4) { const v = d[i] - Math.max(d[i + 1], d[i + 2]); s1[p] += v; s2[p] += v * v; }
  if (F.t0 == null) F.t0 = t;
  F.n++;
  if (F.n >= 30 && t - F.t0 >= 2) finderSolve();
}
function moments(w, W, H) {
  let m = 0, sx = 0, sy = 0;
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { const v = w[p]; if (v) { m += v; sx += v * x; sy += v * y; } }
  if (!m) return null;
  const cx = sx / m, cy = sy / m; let xx = 0, yy = 0, xy = 0;
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) { const v = w[p]; if (v) { const dx = x - cx, dy = y - cy; xx += v * dx * dx; yy += v * dy * dy; xy += v * dx * dy; } }
  xx /= m; yy /= m; xy /= m;
  const tr = (xx + yy) / 2, df = Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
  return { cx, cy, a: 2 * Math.sqrt(tr + df), b: 2 * Math.sqrt(Math.max(1e-6, tr - df)), phi: 0.5 * Math.atan2(2 * xy, xx - yy) };
}
function ringOf(w, W, H, el) {
  const hist = new Float32Array(150), co = Math.cos(el.phi), si = Math.sin(el.phi), rho = new Float32Array(W * H);
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) {
    if (!w[p]) continue;
    const dx = x - el.cx, dy = y - el.cy, u = (dx * co + dy * si) / el.a, v = (-dx * si + dy * co) / el.b, r = Math.hypot(u, v);
    rho[p] = r; const bi = Math.floor(r / 0.02); if (bi < 150) hist[bi] += w[p];
  }
  for (let i = 0; i < 150; i++) hist[i] /= (i + 0.5) * 0.02;
  const hs = new Float32Array(150); for (let i = 0; i < 150; i++) hs[i] = (hist[Math.max(0, i - 1)] + hist[i] + hist[Math.min(149, i + 1)]) / 3;
  let kb = 0; for (let i = 1; i < 150; i++) if (hs[i] > hs[kb]) kb = i;
  // Ring edges where the density falls to half its peak.
  const half = hs[kb] / 2; let lo = kb, hi = kb;
  while (lo > 0 && hs[lo - 1] > half) lo--; while (hi < 149 && hs[hi + 1] > half) hi++;
  const fr = (a, b) => (half - hs[a]) / ((hs[b] - hs[a]) || 1);
  const r1 = lo > 0 ? (lo - 1 + 0.5 + fr(lo - 1, lo)) * 0.02 : 0, r2 = hi < 149 ? (hi + 0.5 + fr(hi, hi + 1)) * 0.02 : 3;
  return { r1, r2, rho };
}
function finderSolve() {
  const W = F.w, H = F.h, N = W * H, n = F.n, v = new Float32Array(N);
  for (let p = 0; p < N; p++) { const m = F.s1[p] / n; v[p] = Math.max(0, F.s2[p] / n - m * m); }
  const hi = Float32Array.from(v).sort()[Math.floor(N * 0.995)];
  let w = new Float32Array(N);
  if (hi > 250) { const thr = hi * 0.2; for (let p = 0; p < N; p++) w[p] = v[p] > thr ? 1 : 0; }
  else for (let p = 0; p < N; p++) w[p] = F.s1[p] / n > 70 ? 1 : 0;   // rotor standing still: use red pixels
  let el = moments(w, W, H), ring = null;
  for (let it = 0; el && it < 3; it++) {
    ring = ringOf(w, W, H, el);
    const keep = new Float32Array(N);
    for (let p = 0; p < N; p++) if (w[p] && ring.rho[p] >= ring.r1 - 0.04 && ring.rho[p] <= ring.r2 + 0.04) keep[p] = w[p];
    w = keep; el = moments(w, W, H);
  }
  let ok = false;
  if (el) {
    ring = ringOf(w, W, H, el);
    const { r1, r2 } = ring, cover = new Set(), co = Math.cos(el.phi), si = Math.sin(el.phi);
    for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p++) if (w[p]) { const dx = x - el.cx, dy = y - el.cy; cover.add(Math.floor((Math.atan2((-dx * si + dy * co) / el.b, (dx * co + dy * si) / el.a) + Math.PI) / TAU * 36) % 36); }
    ok = el.b / el.a > 0.25 && r2 - r1 > 0.05 && (r2 - r1) / r2 > 0.12 && (r2 - r1) / r2 < 0.75 && el.a * r2 > 10 && cover.size >= 28;
    if (ok) {
      const s = F.sc, T0 = r2 * 1.25;
      const g = { cx: F.rect.x + el.cx / s, cy: F.rect.y + el.cy / s, a: el.a * T0 / s, b: el.b * T0 / s, phi: el.phi };
      g.ref = Math.atan2(g.b * Math.cos(g.phi), g.a * Math.sin(g.phi));
      Object.assign(g, { r1: r1 / T0, r2: r2 / T0, rp: (r1 + 0.27 * (r2 - r1)) / T0, rz: (r1 + 0.55 * (r2 - r1)) / T0, auto: true, trOk: false, pkOk: false, pts: [] });
      if (F.pass === 0) {
        F.prov = g;
        const ex = Math.hypot(g.a * Math.cos(g.phi), g.b * Math.sin(g.phi)) * 1.2, ey = Math.hypot(g.a * Math.sin(g.phi), g.b * Math.cos(g.phi)) * 1.2;
        const x0 = Math.max(0, g.cx - ex), y0 = Math.max(0, g.cy - ey);
        finderStart(1, { x: x0, y: y0, w: Math.min(V.vw, g.cx + ex) - x0, h: Math.min(V.vh, g.cy + ey) - y0 });
        return;
      }
      foundWheel(g); return;
    }
  }
  if (F.pass === 1 && F.prov) { foundWheel(F.prov); return; }
  F.fails++; F.msg = 'Looking for the wheel\u2026 keep it turning and in view.';
  finderStart(0, { x: 0, y: 0, w: V.vw, h: V.vh }); renderSetup();
}
function foundWheel(g) {
  F.on = false; F.prov = null; F.msg = ''; resetAU(); setGeo(g); buildLUT(); renderSetup(); renderState();
}
// After the first spin: put the track band exactly where the ball rolled, and the pocket band where it came to rest.
const RF = { tr: [], pk: [] };
function refineTrack() {
  const g = geo(); if (!g || g.trOk || RF.tr.length < 20) { RF.tr = []; return; }
  // Fit the wheel's outline to the path the ball actually traced.
  const pts = RF.tr.map(q => toImg(g, q.r, q.th)), cover = new Set(RF.tr.map(q => Math.floor(E.wrap(q.th, TAU) / TAU * 12)));
  const f = cover.size >= 9 ? fitEllipse(pts) : null;
  let n;
  if (f && f.b / f.a > 0.25 && Math.abs(Math.hypot(f.cx - g.cx, f.cy - g.cy)) < 0.3 * g.a) {
    const m = Math.sqrt(f.a * f.b / (g.a * g.b));
    n = Object.assign({}, g, f, { rp: g.rp / m, rz: g.rz / m, r1: g.r1 && g.r1 / m, r2: g.r2 && g.r2 / m });
    const [rx, ry] = toImg(g, 1, g.ref); n.ref = toNorm(n, rx, ry)[1];
  } else {
    const m = RF.tr.map(q => q.r).sort((a, b) => a - b)[RF.tr.length >> 1];
    n = Object.assign({}, g, { a: g.a * m, b: g.b * m, rp: g.rp / m, rz: g.rz / m, r1: g.r1 && g.r1 / m, r2: g.r2 && g.r2 / m });
  }
  n.trOk = true; RF.tr = []; RT.u = null;
  setGeo(n); buildLUT(); renderSetup();
}
function refinePocket() {
  const g = geo(); if (!g || g.pkOk || RF.pk.length < 8) return;
  g.rp = RF.pk.slice().sort((a, b) => a - b)[RF.pk.length >> 1]; g.pkOk = true; RF.pk = [];
  setGeo(g); buildLUT(); renderSetup();
}

// ---------- tracking ----------
const RT = { u: null, t: 0, w: 0, cross: [] };
const T = { state: 'idle', cand: [], spin: null, u: 0, t: 0, w: 0, pb: null, last: [] };
function crossing(u0, u1, t0, t1, ref) {
  const a = Math.floor((u0 - ref) / TAU), b = Math.floor((u1 - ref) / TAU);
  if (a === b || u1 === u0) return null;
  const edge = Math.max(a, b) * TAU + ref;
  return t0 + (t1 - t0) * (edge - u0) / (u1 - u0);
}
function track(t) {
  const g = geo();
  if (!g) return;
  const ref = g.ref;
  // rotor
  if (V.zero != null) {
    if (RT.u == null || t - RT.t > 0.5) { if (RT.u != null) RT.w = 0; RT.u = V.zero; RT.t = t; }
    else {
      const dt = t - RT.t;
      if (dt > 0) {
        const u = RT.u + wrapPi(V.zero - RT.u), w = (u - RT.u) / dt;
        if (Math.abs(w) < 12) {
          RT.w = RT.w ? RT.w * 0.85 + w * 0.15 : w;
          const c = crossing(RT.u, u, RT.t, t, ref), lc = RT.cross[RT.cross.length - 1];
          if (c != null && Math.abs(RT.w) > 0.3 && (lc == null || c - lc > 0.8)) { RT.cross.push(c); if (RT.cross.length > 12) RT.cross.shift(); }
          RT.u = u; RT.t = t;
        } else { RT.u = V.zero; RT.t = t; RT.w = 0; }
      }
    }
  }
  const b = V.ball;
  if (T.state === 'idle') {
    if (b != null) {
      T.cand.push({ t, a: b });
      while (T.cand.length && t - T.cand[0].t > 0.5) T.cand.shift();
      if (T.cand.length >= 6) {
        const us = [T.cand[0].a]; let ok = true, sgn = 0;
        for (let i = 1; i < T.cand.length; i++) { const st = wrapPi(T.cand[i].a - us[i - 1]); us.push(us[i - 1] + st); const s = Math.sign(st); if (sgn && s && s !== sgn) ok = false; if (s) sgn = s; }
        const c0 = T.cand[0], cn = T.cand[T.cand.length - 1], w = (us[us.length - 1] - us[0]) / (cn.t - c0.t);
        if (ok && Math.abs(w) > 3 && Math.abs(w) < 45) {
          T.spin = { dir: Math.sign(w), rdir: RT.w ? -Math.sign(w) * (Math.sign(RT.w) === Math.sign(w) ? -1 : 1) : -Math.sign(w), ball: [], rotor: [], drop: null, start: c0.t, pred: null, final: null, rel: [], settled: null, truth: SRC.kind === 'demo' && DM.s ? DM.s.result : null };
          for (let i = 1; i < us.length; i++) { const c = crossing(us[i - 1], us[i], T.cand[i - 1].t, T.cand[i].t, ref); if (c != null) T.spin.ball.push(c); }
          T.u = us[us.length - 1]; T.t = cn.t; T.w = w; T.state = 'track'; T.cand = [];
          renderState();
        }
      }
    }
  } else if (T.state === 'track') {
    const sp = T.spin;
    if (b != null) {
      const dt = t - T.t, pred = T.u + T.w * dt, u = pred + wrapPi(b - pred);
      if (!g.trOk && RF.tr.length < 400) { const r = radialPeak(b, Math.max(0.85, (g.r2 || 0.8) + 0.04), 1.3); if (r) RF.tr.push({ r, th: b }); }
      if (Math.abs(u - pred) < 0.7 + Math.abs(T.w) * 0.02 && dt > 0) {
        if (dt < 0.3) { const c = crossing(T.u, u, T.t, t, ref); if (c != null && (!sp.ball.length || c - sp.ball[sp.ball.length - 1] > 0.15)) { sp.ball.push(c); updatePred(); } }
        const w = (u - T.u) / dt;
        T.w = T.w * 0.7 + w * 0.3; T.u = u; T.t = t;
      }
    }
    if (RT.cross.length && RT.cross[RT.cross.length - 1] !== sp.lastR) { sp.lastR = RT.cross[RT.cross.length - 1]; updatePred(); }
    if (t - T.t > 0.3) {
      sp.drop = T.t; sp.rotor = RT.cross.filter(c => c <= sp.drop).slice(-3);
      sp.rdir = RT.w ? Math.sign(RT.w) : -sp.dir;
      updatePred(); sp.final = sp.pred; T.state = 'settle'; T.pb = null; refineTrack(); renderState();
    }
  } else if (T.state === 'settle') {
    const sp = T.spin, N = E.ORDERS[wkey()].length, dP = TAU / N;
    if (b != null && Math.abs(wrapPi(b - (T.u + T.w * (t - T.t)))) < 1 && Math.abs(T.w) > 2.5 && t - sp.drop > 1.2) { abortSpin(); return; }
    if (V.ballP != null) {
      sp.lastP = t;
      if (sp.settled != null && !g.pkOk) { const r1 = g.r1 || g.rp - 0.06, r2 = g.r2 || g.rz + 0.12, r = radialPeak(V.ballP, r1 + 0.01, r1 + 0.6 * (r2 - r1)); if (r) RF.pk.push(r); refinePocket(); }
      if (V.zero != null) sp.rel.push({ t, r: wrapPi(V.ballP - V.zero) });
      if (T.pb && t - T.pb.t < 0.3) {
        const u = T.pb.u + wrapPi(V.ballP - T.pb.u), c = crossing(T.pb.u, u, T.pb.t, t, geo().ref);
        if (c != null && sp.settled != null && c > sp.settled + 1.5 && sp.tb == null) sp.tb = c;
        T.pb = { u, t };
      } else T.pb = { u: V.ballP, t };
    }
    if (sp.tb != null) {
      // Read the pocket from where the ball passed between two passes of the green 0.
      const prev = RT.cross.filter(c => c <= sp.tb).pop(), next = RT.cross.find(c => c > sp.tb);
      if (prev != null && next != null) {
        const f = (sp.tb - prev) / (next - prev), i = Math.round(E.wrap(-Math.sign(RT.w || -sp.dir) * f * N, N)) % N;
        finishSpin(i, 'timing'); return;
      }
      if (t - sp.tb > 8) { finishByTiming(sp.tb); return; }
    }
    while (sp.rel.length && t - sp.rel[0].t > 1.2) sp.rel.shift();
    if (sp.settled == null && sp.rel.length > 8 && t - sp.drop > 1.5) {
      const span = sp.rel[sp.rel.length - 1].t - sp.rel[0].t;
      let c = 0, s = 0; sp.rel.forEach(x => { c += Math.cos(x.r); s += Math.sin(x.r); });
      const R = Math.hypot(c, s) / sp.rel.length, spread = Math.sqrt(-2 * Math.log(Math.max(R, 1e-9)));
      if (span > 0.9 && spread < dP * 0.45) { sp.settled = t; sp.relM = Math.atan2(s, c); renderState(); }
    }
    if (sp.settled != null && sp.tb == null && (t - sp.settled > 7 || Math.abs(RT.w) < 0.3 || t - sp.lastP > 1)) finishSpin(Math.round(E.wrap(sp.relM / dP, N)) % N, 'angle');
    else if (t - sp.drop > 25) abortSpin();
  }
}
function finishByTiming(tb) {
  const sp = T.spin, N = E.ORDERS[wkey()].length, fr = E.fitRotor(RT.cross.filter(c => c <= tb).slice(-3));
  if (!fr || !RT.w) { finishSpin(Math.round(E.wrap(sp.relM / (TAU / N), N)) % N, 'angle'); return; }
  const f = E.wrap((tb - fr.z0) / fr.P, 1), i = Math.round(E.wrap(-Math.sign(RT.w) * f * N, N)) % N;
  finishSpin(i, 'timing');
}
function updatePred() {
  const sp = T.spin; if (!sp) return;
  const rot = RT.cross.slice(-3);
  sp.pred = E.predict({ dir: sp.dir, rdir: RT.w ? Math.sign(RT.w) : -sp.dir, ball: sp.ball, rotor: rot }, cal(), E.ORDERS[wkey()].length);
  renderCall();
}
function abortSpin() { T.state = 'idle'; T.spin = null; T.cand = []; renderState(); renderCall(); }
const LOG = [];
function finishSpin(idx, how) {
  const sp = T.spin, ord = E.ORDERS[wkey()], N = ord.length, result = ord[idx];
  RF.pk = [];
  const all = [...sp.ball, ...sp.rotor];
  if (sp.ball.length >= 3 && sp.rotor.length >= 2) {
    const base = Math.min(...all), ms = a => a.map(x => Math.round((x - base) * 1000));
    D.spins[setKey()].push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), dir: sp.dir, rdir: sp.rdir, wheel: wkey(), ball: ms(sp.ball).slice(-40), rotor: ms(sp.rotor), drop: Math.round((sp.drop - base) * 1000), result, how });
    const cap = setKey() === 'live' ? 2000 : 400, arr = D.spins[setKey()];
    if (arr.length > cap) arr.splice(0, arr.length - cap);
  }
  const fp = sp.final; let miss = null;
  if (fp && fp.center != null) miss = Math.round(E.wrapC(sp.dir * (idx - fp.center), N));
  T.last.unshift({ result, call: fp && fp.center != null ? ord[fp.center] : null, miss });
  if (T.last.length > 10) T.last.pop();
  LOG.push({ truth: sp.truth, result, call: fp && fp.center != null ? ord[fp.center] : null, miss, how, nb: sp.ball.length, nr: sp.rotor.length });
  T.state = 'idle'; T.spin = null; T.cand = []; T.done = { result, miss, call: fp && fp.center != null ? ord[fp.center] : null, at: performance.now() };
  dataChanged(); renderState(); renderCall(); renderLast();
}


// ---------- the add-on's own layer over the page ----------
const host = document.createElement('div');
host.setAttribute('data-roulette-predictor', '');
host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none;';
const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>
*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
[hidden]{display:none!important}
#own{position:fixed;pointer-events:none;background:#000;z-index:1}
#ov{position:fixed;pointer-events:none;z-index:2}
.panel{position:fixed;z-index:3;left:max(8px,env(safe-area-inset-left));right:max(8px,env(safe-area-inset-right));bottom:max(8px,env(safe-area-inset-bottom));max-width:520px;margin:0 auto;background:rgba(43,12,18,.95);color:#fbf3ea;border-radius:16px;padding:10px 12px;box-shadow:0 8px 30px rgba(0,0,0,.45);pointer-events:auto;display:grid;gap:8px;font-size:15px;line-height:1.35;-webkit-text-size-adjust:100%;text-align:left}
.panel.top{bottom:auto;top:max(8px,env(safe-area-inset-top))}
.main{display:flex;align-items:center;gap:12px}
.num{flex:none;min-width:60px;height:60px;border-radius:12px;border:0;background:#4d1b24;color:#fff;font:700 36px/1 "Barlow Condensed",-apple-system,sans-serif;padding:0 8px;cursor:pointer}
.r{background:#d42a3a!important}.b{background:#111!important;box-shadow:inset 0 0 0 1px rgba(251,243,234,.25)}.g{background:#13914e!important}
.txt{flex:1;display:grid;min-width:0}
.txt b{font-size:17px;font-weight:700}
.txt span{color:#dcbdb3;font-size:14px}
.sm{min-height:40px;border:1px solid rgba(251,243,234,.2);background:#4d1b24;color:#fbf3ea;border-radius:10px;padding:0 12px;font-size:15px;font-weight:600;cursor:pointer}
.sector{display:flex;flex-wrap:wrap;gap:4px}
.sector:empty{display:none}
.chip{min-width:30px;height:30px;display:inline-grid;place-items:center;border-radius:6px;color:#fff;font:700 17px/1 "Barlow Condensed",-apple-system,sans-serif;padding:0 4px;background:#4d1b24}
.chip.c{outline:2px solid #e6c06a;outline-offset:1px}
.sheet{display:grid;gap:10px;border-top:1px solid rgba(251,243,234,.16);padding-top:10px}
.sheet p{margin:0;color:#dcbdb3;font-size:14px}
label{display:grid;gap:4px;color:#dcbdb3;font-size:14px}
select{min-height:40px;font-size:16px;background:#4d1b24;color:#fbf3ea;border:1px solid rgba(251,243,234,.2);border-radius:8px;padding:0 8px}
.row{display:flex;flex-wrap:wrap;gap:8px}
.warn{border-color:#d42a3a;color:#ffb3ba}
.mini .sector,.mini .sheet,.mini #sub{display:none!important}
button:focus-visible,select:focus-visible{outline:3px solid #e6c06a;outline-offset:2px}
</style>
<video id="own" muted playsinline hidden></video>
<canvas id="ov"></canvas>
<div class="panel" id="panel" role="region" aria-label="Roulette predictor">
  <div class="main">
    <button class="num" id="num" aria-label="Shrink or expand the panel">\u2013</button>
    <div class="txt"><b id="title">Looking for the wheel's video\u2026</b><span id="sub"></span></div>
    <button class="sm" id="more" aria-expanded="false">More</button>
  </div>
  <div class="sector" id="sector"></div>
  <div class="sheet" id="sheet" hidden>
    <p id="stats"></p>
    <label>Numbers to call<select id="width"></select></label>
    <label>Wheel<select id="wheel"><option value="auto">Detect automatically</option><option value="eu">European, single zero</option><option value="us">American, double zero</option></select></label>
    <label>Mirrored picture<select id="mirror"><option value="auto">Detect automatically</option><option value="off">Not mirrored</option><option value="on">Mirrored</option></select></label>
    <p id="mhint"></p>
    <div class="row"><button class="sm" id="find">Find the wheel again</button><button class="sm" id="move">Move panel to top</button></div>
    <div class="row"><button class="sm" id="exp">Export spins</button><button class="sm warn" id="off">Turn off on this device</button></div>
  </div>
</div>`;
document.documentElement.appendChild(host);
const $ = id => root.getElementById(id);
const own = $('own'), ov = $('ov'), panel = $('panel');
let dead = false;

// ---------- finding the page's video ----------
const S = { el: null, frames: [], kind: null, read: null, owning: false, blocked: false, blank: 0, nf: 0, msg: '', since: performance.now(), fit: 'contain' };
function scanDoc(doc, frames, out) {
  let list; try { list = doc.querySelectorAll('video, canvas'); } catch (e) { return; }
  for (const el of list) out.push({ el, frames });
  for (const h of doc.querySelectorAll('*')) if (h.shadowRoot && h !== host) scanDoc(h.shadowRoot, frames, out);
  for (const f of doc.querySelectorAll('iframe')) { let d = null; try { d = f.contentDocument; } catch (e) {} if (d) scanDoc(d, frames.concat(f), out); }
}
function frameOff(frames) { let x = 0, y = 0; for (const f of frames) { const r = f.getBoundingClientRect(); x += r.left + f.clientLeft; y += r.top + f.clientTop; } return { x, y }; }
function pickSource() {
  const out = []; scanDoc(document, [], out);
  let best = null, bs = 0;
  for (const c of out) {
    const el = c.el, r = el.getBoundingClientRect(), a = r.width * r.height, isV = el.tagName === 'VIDEO';
    if (a < 100 * 80 || (isV && !(el.videoWidth > 0))) continue;
    const s = a * (isV ? 3 : 1) * (isV && !el.paused ? 2 : 1);
    if (s > bs) { bs = s; best = c; }
  }
  return best;
}
function useSource(c) {
  dropOwn();
  freshCanvases();
  S.el = c.el; S.frames = c.frames; S.kind = c.el.tagName === 'VIDEO' ? 'video' : 'canvas'; S.read = c.el;
  S.blocked = false; S.blank = 0; S.msg = ''; vfcEl = null;
  startFrames(); renderState();
}
function scanTick() {
  if (dead) return;
  if (S.el && S.el.isConnected && (S.kind !== 'video' || S.el.videoWidth > 0)) return;
  const c = pickSource();
  if (c) useSource(c);
  else { S.el = null; S.read = null; S.msg = performance.now() - S.since > 12000 ? 'No wheel video found on this page. If it plays in a player embedded from another site, the add-on can\'t reach it.' : ''; renderState(); }
}

// ---------- reading frames ----------
let vfcEl = null, lastCT = -1;
const timeOf = (el, now, md) => el.srcObject ? (md.captureTime || md.expectedDisplayTime || now) / 1000 : md.mediaTime;
function startFrames() {
  const el = S.read;
  if (!el || el.tagName !== 'VIDEO' || !('requestVideoFrameCallback' in el) || vfcEl === el) return;
  vfcEl = el;
  const cb = (now, md) => {
    if (dead || S.read !== el) { if (vfcEl === el) vfcEl = null; return; }
    frameFrom(el, timeOf(el, now, md), md.width || el.videoWidth, md.height || el.videoHeight);
    el.requestVideoFrameCallback(cb);
  };
  el.requestVideoFrameCallback(cb);
}
function onSize(w, h) {
  if (w === V.vw && h === V.vh) return;
  const g = geo();
  // Streams switch quality as the connection changes: keep the wheel's outline if only the size changed.
  if (g && g.vw && g.vh && (g.vw !== w || g.vh !== h)) {
    const sx = w / g.vw, sy = h / g.vh;
    if (Math.abs(sx - sy) < 0.02) { g.cx *= sx; g.cy *= sy; g.a *= sx; g.b *= sx; g.vw = w; g.vh = h; save(); }
    else { D.geo.live = null; save(); }
  }
  V.vw = w; V.vh = h; buildLUT();
}
let tiny = document.createElement('canvas'), tctx = tiny.getContext('2d', { willReadFrequently: true });
tiny.width = tiny.height = 16;
function frameFrom(el, t, w, h) {
  if (!w || !h || S.blocked) return;
  onSize(w, h);
  const f = V.fpsT; f.push(t); while (f.length > 30) f.shift();
  if (f.length > 5) V.fps = (f.length - 1) / (f[f.length - 1] - f[0]);
  if (++S.nf % 15 === 0) {
    let d = null; try { tctx.drawImage(el, 0, 0, 16, 16); d = tctx.getImageData(0, 0, 16, 16).data; } catch (e) {}
    if (d) { let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; S.blank = s === 0 ? S.blank + 1 : 0; if (S.blank === 6) renderState(); }
  }
  if (!geo()) finderFrame(el, t); else process(el, t);
}
// The page's video can't be read (it comes from another site): play our own copy of it on top.
function blocked() {
  if (S.read === S.el && S.kind === 'video' && !S.owning && /^https?:/i.test(S.el.currentSrc || '')) { makeOwn(S.el); return; }
  if (S.read === S.el && S.owning) return;
  if (!S.blocked) { S.blocked = true; S.msg = 'This page\'s video is protected from being read. Your friend can allow it, or use the camera app instead.'; renderState(); }
}
let hlsP = null;
function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (!hlsP) hlsP = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/hls.js@1.5.20/dist/hls.min.js'; sc.onload = () => res(window.Hls); sc.onerror = () => { hlsP = null; rej(new Error('load')); }; document.head.appendChild(sc); });
  return hlsP;
}
async function makeOwn(pv) {
  S.owning = true;
  const url = pv.currentSrc, fail = () => { if (S.read !== own && !S.owning) return; dropOwn(); S.read = S.el; S.blocked = true; S.msg = 'This page\'s video comes from another site that doesn\'t allow it to be read. Your friend can allow it (a CORS setting on the video server), or use the camera app instead.'; renderState(); };
  own.muted = true; own.playsInline = true; own.setAttribute('playsinline', ''); own.crossOrigin = 'anonymous'; own.onerror = fail;
  if (/\.m3u8(\?|#|$)/i.test(url)) {
    let H = null; try { H = await loadHls(); } catch (e) {}
    if (H && H.isSupported()) { own.disableRemotePlayback = true; S.hls = new H({ lowLatencyMode: true }); S.hls.on(H.Events.ERROR, (e, d) => { if (d && d.fatal) fail(); }); S.hls.loadSource(url); S.hls.attachMedia(own); }
    else own.src = url;
  } else { own.src = url; if (isFinite(pv.duration)) own.addEventListener('loadedmetadata', () => { try { own.currentTime = pv.currentTime; } catch (e) {} }, { once: true }); }
  own.hidden = false;
  freshCanvases(); tiny = document.createElement('canvas'); tctx = tiny.getContext('2d', { willReadFrequently: true }); tiny.width = tiny.height = 16;
  const p = own.play(); if (p && p.catch) p.catch(() => {});
  S.read = own; vfcEl = null; V.vw = 0; V.vh = 0; startFrames();
}
function dropOwn() {
  if (S.hls) { try { S.hls.destroy(); } catch (e) {} S.hls = null; }
  own.onerror = null; own.hidden = true; own.removeAttribute('src'); own.removeAttribute('crossorigin');
  try { own.load(); } catch (e) {}
  S.owning = false;
}

// ---------- drawing over the page's video ----------
function layout() {
  const el = S.el; if (!el || !el.isConnected) return null;
  const off = frameOff(S.frames), r = el.getBoundingClientRect();
  const box = { x: r.left + off.x, y: r.top + off.y, w: r.width, h: r.height };
  if (!(box.w > 0 && box.h > 0) || !V.vw) return { box, c: null };
  let c = { x: box.x, y: box.y, w: box.w, h: box.h };
  if (S.kind === 'video') {
    const fit = getComputedStyle(el).objectFit || 'contain'; S.fit = fit;
    if (fit !== 'fill') {
      const sx = box.w / V.vw, sy = box.h / V.vh;
      const s = fit === 'cover' ? Math.max(sx, sy) : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, sx, sy) : Math.min(sx, sy);
      c = { x: box.x + (box.w - V.vw * s) / 2, y: box.y + (box.h - V.vh * s) / 2, w: V.vw * s, h: V.vh * s };
    }
  }
  return { box, c };
}
const px = v => Math.round(v) + 'px';
function place(el, b) { const st = el.style, l = px(b.x), t = px(b.y), w = px(b.w), h = px(b.h); if (st.left !== l) st.left = l; if (st.top !== t) st.top = t; if (st.width !== w) st.width = w; if (st.height !== h) st.height = h; }
function drawOverlay() {
  const L = layout(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (!L || !L.c) { ov.hidden = true; return; }
  ov.hidden = false; place(ov, L.box);
  if (!own.hidden) { place(own, L.box); own.style.objectFit = S.fit; }
  const w = Math.round(L.box.w * dpr), h = Math.round(L.box.h * dpr);
  if (ov.width !== w || ov.height !== h) { ov.width = w; ov.height = h; }
  const c = ov.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h);
  const g = geo(); if (!g) return;
  const kx = L.c.w / V.vw * dpr, ky = L.c.h / V.vh * dpr, ox = (L.c.x - L.box.x) * dpr, oy = (L.c.y - L.box.y) * dpr;
  const co = Math.cos(g.phi), si = Math.sin(g.phi);
  const path = fn => { c.save(); c.setTransform(kx * g.a * co, ky * g.a * si, -kx * g.b * si, ky * g.b * co, ox + kx * g.cx, oy + ky * g.cy); c.beginPath(); fn(); c.restore(); };
  const to = (r, a) => { const p = toImg(g, r, a); return [ox + p[0] * kx, oy + p[1] * ky]; };
  path(() => c.arc(0, 0, 1, 0, TAU)); c.setLineDash([5 * dpr, 6 * dpr]); c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1.2 * dpr; c.stroke(); c.setLineDash([]);
  const sp = T.spin, p = sp ? (sp.final || sp.pred) : null, ord = E.ORDERS[wkey()], N = ord.length, dP = TAU / N;
  if (p && p.center != null && V.zero != null) {
    const hw = (D.set.width - 1) / 2, a0 = V.zero + (p.center - hw - 0.5) * dP, a1 = a0 + D.set.width * dP;
    path(() => { c.arc(0, 0, g.rz + 0.1, a0, a1); c.arc(0, 0, g.rp - 0.07, a1, a0, true); c.closePath(); });
    c.fillStyle = 'rgba(255,226,140,.35)'; c.fill(); c.strokeStyle = '#f5d47a'; c.lineWidth = 3 * dpr; c.stroke();
    const ca = V.zero + (p.center - 0.5) * dP;
    path(() => { c.arc(0, 0, g.rz + 0.1, ca, ca + dP); c.arc(0, 0, g.rp - 0.07, ca + dP, ca, true); c.closePath(); });
    c.fillStyle = 'rgba(255,226,140,.45)'; c.fill();
    const n = ord[p.center], hc = to(0, 0), s = Math.max(22 * dpr, Math.min(kx, ky) * g.b * 0.22);
    c.fillStyle = { r: '#d42a3a', b: '#111', g: '#13914e' }[E.color(n)]; c.beginPath(); c.arc(hc[0], hc[1], s * 0.9, 0, TAU); c.fill();
    c.strokeStyle = '#e6c06a'; c.lineWidth = 3 * dpr; c.stroke();
    c.fillStyle = '#fff'; c.font = `700 ${Math.round(s)}px -apple-system, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(E.label(n), hc[0], hc[1] + s * 0.04);
  }
  const r0 = to(g.rp - 0.1, g.ref), r1 = to(1.1, g.ref);
  c.strokeStyle = '#ff4757'; c.lineWidth = 2 * dpr; c.beginPath(); c.moveTo(r0[0], r0[1]); c.lineTo(r1[0], r1[1]); c.stroke();
  const mark = (r, a, col) => { const q = to(r, a); c.strokeStyle = col; c.lineWidth = 2.5 * dpr; c.beginPath(); c.arc(q[0], q[1], 9 * dpr, 0, TAU); c.stroke(); };
  if (V.zero != null) mark(g.rz, V.zero, '#3cdc8c');
  if (V.ball != null) mark(1, V.ball, '#ffffff'); else if (V.ballP != null && T.state === 'settle') mark(g.rp, V.ballP, '#ffffff');
}

// ---------- panel ----------
const T_ = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
function renderCall() {
  const sp = T.spin, p = sp ? (sp.final || sp.pred) : null, ord = E.ORDERS[wkey()], num = $('num');
  if (p && p.center != null) {
    const n = ord[p.center];
    num.textContent = E.label(n); num.className = 'num ' + E.color(n);
    $('sector').innerHTML = E.sector(p.center, D.set.width, ord.length).map(i => `<span class="chip ${E.color(ord[i])}${i === p.center ? ' c' : ''}">${E.label(ord[i])}</span>`).join('');
  } else { num.textContent = '\u2013'; num.className = 'num'; $('sector').textContent = ''; }
}
function renderState() {
  const sp = T.spin, p = sp ? (sp.final || sp.pred) : null;
  let s;
  if (S.blocked || S.msg) s = S.msg;
  else if (!S.el) s = 'Looking for the wheel\'s video\u2026';
  else if (S.blank >= 6) s = 'The video reaches the add-on as a blank picture. Keep it playing in the page, not full screen.';
  else if (!geo()) s = F.msg || 'Finding the wheel\u2026';
  else if (T.state === 'idle') s = T.done && performance.now() - T.done.at < 20000 ? `Landed on ${E.label(T.done.result)}` + (T.done.call != null ? ` \u00b7 call was ${E.label(T.done.call)}` : '') : 'Waiting for a spin';
  else if (T.state === 'track') s = p && p.center != null ? 'Call' : `Timing the ball: ${sp.ball.length} lap${sp.ball.length === 1 ? '' : 's'}`;
  else s = sp.settled != null ? 'Reading the pocket\u2026' : 'Final call';
  T_('title', s);
}
function tickUI() {
  const sp = T.spin, p = sp ? (sp.final || sp.pred) : null, hw = (D.set.width - 1) / 2;
  let sub = '';
  if (p && p.center != null) sub = (hw ? `plus ${hw} each side` : 'single number') + (T.state === 'track' && p.tDrop > V.t ? ` \u00b7 drop in ${(p.tDrop - V.t).toFixed(1)} s` : '');
  else if (T.state === 'track') sub = 'needs 3 laps and 2 wheel turns';
  else if (geo() && S.el) { const c = cal(); sub = c.n < 10 ? `learning: ${c.n} of 10 spins read` : `last ${c.n} spins: ${pct(E.hitRate(c.errors, D.set.width))} hit, chance ${pct(D.set.width / c.N)}`; }
  T_('sub', sub);
  if (T.state === 'track' && sp && sp.ball.length !== sp.shown) { sp.shown = sp.ball.length; renderState(); }
}
function renderCalLine() {
  const c = cal(), w = D.set.width, hr = E.hitRate(c.errors, w);
  T_('stats', c.n < 10 ? `Learning this wheel: ${c.n} of 10 spins read. Calls improve as it learns.` : `Read ${c.n} spins. A ${w}-number group caught the ball ${pct(hr)} of the time; chance alone is ${pct(w / c.N)}. Typical miss \u00b1${c.spread.toFixed(1)} pockets.`);
}
function renderLast() {}
function renderSetup() {
  $('width').value = String(D.set.width); $('wheel').value = D.set.wheelMode; $('mirror').value = D.set.mirrorMode;
  const wt = AU.wheel ? (AU.wheel === 'us' ? 'American' : 'European') : null;
  T_('mhint', (wt ? `Detected: ${wt}` + (EW() === 'eu' && AU.mirror != null ? (AU.mirror ? ', mirrored.' : ', not mirrored.') : '.') : 'Detecting the wheel type\u2026') + (EW() === 'us' ? ' On American wheels the colours can\'t show mirroring; if the numbers it reads are wrong, set Mirrored.' : ''));
  panel.classList.toggle('top', D.set.top); T_('move', D.set.top ? 'Move panel to bottom' : 'Move panel to top');
}
function dataChanged() { for (const k in calC) delete calC[k]; save(); renderCalLine(); }
$('width').innerHTML = WIDTHS.map(x => `<option value="${x}">${x === 1 ? 'Single number' : x + ' numbers'}</option>`).join('');
$('width').addEventListener('change', e => { D.set.width = +e.target.value; dataChanged(); renderCall(); });
$('wheel').addEventListener('change', e => { D.set.wheelMode = e.target.value; dataChanged(); renderSetup(); renderCall(); });
$('mirror').addEventListener('change', e => { D.set.mirrorMode = e.target.value; dataChanged(); renderSetup(); renderCall(); });
$('find').addEventListener('click', () => { D.geo.live = null; save(); refind(''); });
$('move').addEventListener('click', () => { D.set.top = !D.set.top; save(); renderSetup(); });
$('more').addEventListener('click', () => { const h = !$('sheet').hidden; $('sheet').hidden = h; $('more').setAttribute('aria-expanded', String(!h)); panel.classList.remove('mini'); renderCalLine(); renderSetup(); keepAwake(true); });
$('num').addEventListener('click', () => { panel.classList.toggle('mini'); keepAwake(true); });
$('exp').addEventListener('click', () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(D, null, 1)], { type: 'application/json' })); a.download = 'roulette-spins.json'; root.appendChild(a); a.click(); a.remove(); });
$('off').addEventListener('click', () => { try { localStorage.removeItem(ON); } catch (e) {} stopAll(); });

// ---------- keep the screen on, run, stop ----------
let wake = null;
async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wake && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    else if (!on && wake) { const w = wake; wake = null; await w.release(); }
  } catch (e) { wake = null; }
}
document.addEventListener('visibilitychange', () => { if (!dead && document.visibilityState === 'visible') keepAwake(true); });
function loop(now) {
  if (dead) return;
  requestAnimationFrame(loop);
  const el = S.read;
  if (el && el.tagName === 'CANVAS') frameFrom(el, now / 1000, el.width, el.height);
  else if (el && !('requestVideoFrameCallback' in el) && el.readyState >= 2 && el.currentTime !== lastCT) { lastCT = el.currentTime; frameFrom(el, el.srcObject ? now / 1000 : el.currentTime, el.videoWidth, el.videoHeight); }
  drawOverlay(); tickUI();
}
const scanTimer = setInterval(scanTick, 1500);
function stopAll() { dead = true; clearInterval(scanTimer); dropOwn(); keepAwake(false); host.remove(); delete window.__rpo; }
window.__rpo = {
  toggle() { host.style.display = host.style.display === 'none' ? '' : 'none'; },
  off: stopAll,
  state: () => ({ geo: geo(), wkey: wkey(), read: S.read === own ? 'own copy' : S.read ? S.read.tagName : null, blocked: S.blocked, msg: S.msg, fps: V.fps }),
  log: () => LOG
};
renderSetup(); renderCalLine(); renderState(); renderCall(); scanTick(); keepAwake(true);
requestAnimationFrame(loop);
})();
