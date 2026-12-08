// Copyright (c) 2026 Erick Bourgeois, Recess
// SPDX-License-Identifier: Apache-2.0

// The base theatre both 3D views stand on: the small wireframe renderer (perspective, near-plane
// clipping, depth fog, a glow pass, on a 2D canvas), the shapes, and the infrastructure every
// claim passes through, in one place for both: the issuer, the broker, the Kubernetes API and its
// Secrets vault, the SandboxPolicy, OpenBao and SPIRE. AgentSandbox (agentsandbox.js) adds one run's
// journey to it; Admin (admin.js) adds every live agent. Loaded first, as a classic script: what it
// declares at the top level is shared with the view loaded after it.

'use strict';

const $ = (id) => document.getElementById(id);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ------------------------------------------------------------------------------ math

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
function rotY(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c]; }
function rotX(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c]; }
function rotZ(p, a) { const c = Math.cos(a), s = Math.sin(a); return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; }

// A quadratic arc from a to b, lifted by h at the middle: the legs of the journey.
function arc(a, b, h, t) {
  const c = add(mix(a, b, 0.5), [0, h, 0]);
  const u = 1 - t;
  return [
    u * u * a[0] + 2 * u * t * c[0] + t * t * b[0],
    u * u * a[1] + 2 * u * t * c[1] + t * t * b[1],
    u * u * a[2] + 2 * u * t * c[2] + t * t * b[2],
  ];
}
// The points of that arc, `n` segments: for an edge that should not cut through what lies between.
const arcPts = (a, b, h, n = 14) => Array.from({ length: n + 1 }, (_, i) => arc(a, b, h, i / n));

// ------------------------------------------------------------------------------ palette

const C = {
  wire: [94, 231, 255],
  ident: [167, 139, 250],
  seal: [251, 191, 36],
  ok: [74, 222, 128],
  carrier: [244, 114, 182],
  policy: [251, 146, 60],
  spire: [45, 212, 191],
  bad: [248, 113, 113],
  dim: [52, 66, 90],
  ink: [219, 231, 245],
  muted: [125, 139, 163],
};
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${clamp(a).toFixed(3)})`;

// ------------------------------------------------------------------------------ canvas and camera

const canvas = $('scene');
const ctx = canvas.getContext('2d');
let W = 0, H = 0;
const NEAR = 0.3;
const cam = { pos: [0, 0, 9], target: [0, 0, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1], F: 1, cx: 0, cy: 0 };

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  cam.cx = W / 2; cam.cy = H / 2;
  cam.F = (H / 2) / Math.tan((50 * Math.PI / 180) / 2);
}

function aim(pos, target) {
  cam.pos = pos; cam.target = target;
  const f = norm(sub(target, pos));
  let r = cross(f, [0, 1, 0]);
  r = len(r) < 1e-6 ? [1, 0, 0] : norm(r);
  cam.f = f; cam.r = r; cam.u = cross(r, f);
}
const toCam = (p) => { const d = sub(p, cam.pos); return [dot(d, cam.r), dot(d, cam.u), dot(d, cam.f)]; };
const proj = (c) => [cam.cx + c[0] * cam.F / c[2], cam.cy - c[1] * cam.F / c[2]];
// How far the fog reaches, and whether a line glows unless told: off, as the glow pass (a
// second, wide stroke) is most of a frame's cost. What is picked glows: a view sets `focus` (a
// world point) and `focusR`, and every line drawn within that of it gets the glow pass, whatever
// shape it belongs to; a picked edge asks for it itself.
const THEATRE = { fogFar: 62, glow: false, focus: null, focusR: 0 };
const fog = (z) => clamp(1.25 - z / THEATRE.fogFar, 0.07, 1);

// One segment in camera space, clipped at the near plane.
function seg(a, b) {
  if (a[2] < NEAR && b[2] < NEAR) return;
  if (a[2] < NEAR) a = mix(a, b, (NEAR - a[2]) / (b[2] - a[2]));
  else if (b[2] < NEAR) b = mix(b, a, (NEAR - b[2]) / (a[2] - b[2]));
  const p = proj(a), q = proj(b);
  ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]);
}

// A set of edges over world points, in one colour: a soft glow pass, then the crisp line.
function lines(pts, edges, color, alpha = 1, width = 1, opts = {}) {
  if (alpha <= 0.01 || !edges.length) return;
  const cs = pts.map(toCam);
  let z = 0, n = 0;
  for (const c of cs) if (c[2] > NEAR) { z += c[2]; n++; }
  if (!n) return;
  const a = alpha * fog(z / n);
  ctx.beginPath();
  for (const [i, j] of edges) seg(cs[i], cs[j]);
  if (opts.dash) ctx.setLineDash(opts.dash);
  if (opts.dashOffset) ctx.lineDashOffset = opts.dashOffset;
  let glow = opts.glow || THEATRE.glow;
  if (!glow && THEATRE.focus && opts.focus !== false) {
    let x = 0, y = 0, z = 0;
    for (const p of pts) { x += p[0]; y += p[1]; z += p[2]; }
    const f = THEATRE.focus, k = pts.length;
    glow = (x / k - f[0]) ** 2 + (y / k - f[1]) ** 2 + (z / k - f[2]) ** 2 < THEATRE.focusR ** 2;
  }
  if (glow) {
    ctx.strokeStyle = rgba(color, a * 0.16); ctx.lineWidth = width * 4.5; ctx.stroke();
  }
  ctx.strokeStyle = rgba(color, a); ctx.lineWidth = width; ctx.stroke();
  if (opts.dash) { ctx.setLineDash([]); ctx.lineDashOffset = 0; }
}
const chain = (n, closed = false) => {
  const e = [];
  for (let i = 0; i < n - 1; i++) e.push([i, i + 1]);
  if (closed && n > 2) e.push([n - 1, 0]);
  return e;
};
function polyline(pts, color, alpha, width, opts) { lines(pts, chain(pts.length), color, alpha, width, opts); }

// The frame loop, on demand: nothing is drawn while nothing moves. A frame runs when something
// asks for one (wake(): input, data from the server, a change of view), and the next only while
// `step` says it is still moving (it returns true) or a wake asked for a while (`ms`). An error
// in a frame is reported (once while it repeats) and does not stop the next wake.
const FRAMES = { tick: null, raf: 0, until: 0 };
function wake(ms = 0) {
  if (ms) FRAMES.until = Math.max(FRAMES.until, performance.now() + ms);
  if (!FRAMES.raf && FRAMES.tick) FRAMES.raf = requestAnimationFrame(FRAMES.tick);
}
function runFrames(step) {
  let reported = '';
  FRAMES.tick = (now) => {
    FRAMES.raf = 0;
    let more = false;
    try {
      more = !!step(now);
    } catch (err) {
      const what = String(err?.stack || err);
      if (what !== reported) { reported = what; console.error('recess: a frame failed; the next one runs', err); }
    }
    if (more || now < FRAMES.until) FRAMES.raf = requestAnimationFrame(FRAMES.tick);
  };
  return FRAMES.tick;
}
// Anything you do may change the picture: a frame, and a few after it for what eases.
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup', 'input', 'change', 'resize', 'focus']) {
  window.addEventListener(type, () => wake(300), { capture: true, passive: true });
}
document.addEventListener('visibilitychange', () => wake(300));
// A slow beat for what changes with time alone (an agent's age, a timer): one frame a second.
setInterval(() => { if (!document.hidden) wake(); }, 1000);

// ------------------------------------------------------------------------------ shapes (local)

function box(w, h, d) {
  const x = w / 2, y = h / 2, z = d / 2, pts = [];
  for (const sx of [-x, x]) for (const sy of [-y, y]) for (const sz of [-z, z]) pts.push([sx, sy, sz]);
  const edges = [];
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) { const k = i ^ j; if (k === 1 || k === 2 || k === 4) edges.push([i, j]); }
  return { pts, edges };
}
function ringPts(r, n, plane = 'xz') {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, c = Math.cos(a) * r, s = Math.sin(a) * r;
    pts.push(plane === 'xz' ? [c, 0, s] : [c, s, 0]);
  }
  return pts;
}
function ring(r, n = 48, plane = 'xz') { return { pts: ringPts(r, n, plane), edges: chain(n, true) }; }
function prism(n, r, h, phase = 0) {
  const pts = [], edges = [];
  for (let i = 0; i < n; i++) { const a = phase + (i / n) * Math.PI * 2; pts.push([Math.cos(a) * r, -h / 2, Math.sin(a) * r]); }
  for (let i = 0; i < n; i++) { const a = phase + (i / n) * Math.PI * 2; pts.push([Math.cos(a) * r, h / 2, Math.sin(a) * r]); }
  for (let i = 0; i < n; i++) { edges.push([i, (i + 1) % n], [n + i, n + ((i + 1) % n)], [i, n + i]); }
  return { pts, edges };
}
function octa(r) {
  const pts = [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]];
  const edges = [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5], [2, 4], [4, 3], [3, 5], [5, 2]];
  return { pts, edges };
}
function merge(...shapes) {
  const pts = [], edges = [];
  for (const s of shapes) {
    const o = pts.length;
    pts.push(...s.pts);
    for (const [i, j] of s.edges) edges.push([i + o, j + o]);
  }
  return { pts, edges };
}
function moved(s, d) { return { pts: s.pts.map((p) => add(p, d)), edges: s.edges }; }
// Local to world: scale, rotate (x, then y), translate.
function place(s, at, o = {}) {
  const k = o.scale ?? 1, ry = o.ry ?? 0, rx = o.rx ?? 0, rz = o.rz ?? 0;
  return s.pts.map((p) => add(rotY(rotX(rotZ(mul(p, k), rz), rx), ry), at));
}
function draw(s, at, color, alpha = 1, o = {}) { lines(place(s, at, o), s.edges, color, alpha, o.width ?? 1, o); }
const mixColor = (a, b, t) => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * clamp(t)));

// ------------------------------------------------------------------------------ the base stations

// Where the infrastructure stands, the same in every view. The issuer stands low, toward the
// provider plane. The Kubernetes API stands south toward SPIRE, so its edge to SPIRE (the
// entries it declares) runs nearly north-south: about 97 degrees to the Admin view's row of
// providers, which runs east-west. Its Secrets vault goes with it.
const ST = {
  issuer: [-15, 0.7, 2],
  broker: [12, 0.4, -7],
  api: [18.5, 0, -3.5],
  // SPIRE on the same plane as OpenBao.
  spire: [17, 0.6, 8],
};
ST.vault = add(ST.api, [5.6, -1.0, 3.6]);
// The SandboxPolicy (notaio's signed bundle), above the road between the broker that reads it
// and the API that holds the claim it governs.
ST.policy = [15.5, 5.2, -9];
// Its ExposureCeiling (notaio ADR-0007), the approved maximum it is linted against, above it.
const CEILING_DY = 3.2;
ST.ceiling = add(ST.policy, [0, CEILING_DY, 0]);
// OpenBao, as far from the API as from SPIRE (whose PKI it is the upstream CA of), a little
// west of the line between them so the entries edge passes it by.
ST.bao = [15.3, 0.6, 1.9];

// The bao bun's profile, from its flat foot up to the knot: [radius, height].
const BAO_PROFILE = [[0.8, -0.52], [1.02, -0.38], [1.1, -0.12], [1.02, 0.2], [0.82, 0.5], [0.5, 0.74], [0.18, 0.86]];

const SHAPES = {
  issuer: merge(prism(5, 1.1, 2.4, Math.PI / 10), prism(5, 0.55, 3.4, Math.PI / 10)),
  issuerRing: ring(1.9, 40),
  brokerCore: octa(1.15),
  brokerRing: ring(2.1, 56),
  // The Kubernetes API as its mark: a heptagon standing up, and in it the helm, a wheel of seven
  // spokes reaching past its rim toward the corners. Drawn in the xy plane, turned to the camera.
  apiMark: (() => {
    const n = 7, at = (i, r) => { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; return [Math.cos(a) * r, -Math.sin(a) * r]; };
    const face = (z, r) => ({ pts: Array.from({ length: n }, (_, i) => [...at(i, r), z]), edges: chain(n, true) });
    const plate = merge(face(-0.16, 1.6), face(0.16, 1.6));
    for (let i = 0; i < n; i++) plate.edges.push([i, n + i]);
    const spokes = { pts: [], edges: [] };
    for (let i = 0; i < n; i++) {
      spokes.pts.push([...at(i, 0.26), 0.18], [...at(i, 1.12), 0.18]);
      spokes.edges.push([2 * i, 2 * i + 1]);
    }
    return merge(plate, moved(ring(0.82, 42, 'xy'), [0, 0, 0.18]), moved(ring(0.26, 14, 'xy'), [0, 0, 0.18]), spokes);
  })(),
  vault: merge(box(1.5, 1.5, 1.5), moved(ring(0.42, 24, 'xy'), [0, 0, 0.76]), moved(ring(0.12, 12, 'xy'), [0, 0, 0.76])),
  gateway: octa(0.38),
  packet: octa(0.17),
  audience: merge(ring(0.55, 28, 'xy'), octa(0.22)),
  // The SandboxPolicy: a sheet with a folded corner, its rules, and the signature's seal.
  policyDoc: merge(
    { pts: [[-0.8, 1.05, 0], [0.5, 1.05, 0], [0.8, 0.75, 0], [0.8, -1.05, 0], [-0.8, -1.05, 0]], edges: chain(5, true) },
    { pts: [[0.5, 1.05, 0], [0.5, 0.75, 0], [0.8, 0.75, 0]], edges: chain(3) },
    ...[0.55, 0.3, 0.05, -0.2].map((y, i) => ({ pts: [[-0.55, y, 0], [i === 3 ? 0.1 : 0.5, y, 0]], edges: [[0, 1]] })),
    moved(ring(0.26, 20, 'xy'), [0.38, -0.66, 0]), moved(ring(0.14, 12, 'xy'), [0.38, -0.66, 0]),
  ),
  // The ExposureCeiling: a lid, a bound pressed down on what is under it (the three ticks), and
  // Security's approval as a seal on its top.
  ceiling: merge(
    { pts: [[-1.1, -0.35, 0], [-1.1, 0, 0], [1.1, 0, 0], [1.1, -0.35, 0]], edges: chain(4) },
    ...[-0.55, 0, 0.55].map((x) => ({ pts: [[x, -0.05, 0], [x, -0.4, 0], [x - 0.12, -0.28, 0], [x + 0.12, -0.28, 0]], edges: [[0, 1], [1, 2], [1, 3]] })),
    moved(ring(0.2, 16, 'xy'), [0, 0.32, 0]), moved(ring(0.1, 10, 'xy'), [0, 0.32, 0]),
  ),
  // The SPIRE server: a spire, its tip the CA, a ring at its waist.
  spire: (() => {
    const n = 6, base = [], edges = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; base.push([Math.cos(a) * 1.0, -1.5, Math.sin(a) * 1.0]); }
    const pts = [...base, [0, 1.9, 0]];
    for (let i = 0; i < n; i++) edges.push([i, (i + 1) % n], [i, n]);
    return merge({ pts, edges }, moved(ring(0.62, 24), [0, -0.3, 0]), moved(octa(0.22), [0, 2.15, 0]));
  })(),
  spireOrbit: ring(1.65, 48),
  // OpenBao: its bao bun, a steamed dome whose pleats twist up to a knot, and the transit key
  // that floats over it. The face (its outline, two eyes and a smile) is apart, to be turned to
  // the camera: the outline is the bun's silhouette from wherever it is seen.
  baoBun: merge(
    // Its foot and the dome's rings; the belly, where the face is, is left to the outline.
    ...BAO_PROFILE.filter(([, y], i) => i === 0 || y > 0).map(([r, y]) => moved(ring(r, 28), [0, y, 0])),
    // Ten pleats, from the knot down to the shoulder, turning as they fall.
    ...Array.from({ length: 10 }, (_, k) => {
      const top = BAO_PROFILE.slice(3).reverse();
      const pts = top.map(([r, y], j) => { const a = (k / 10) * Math.PI * 2 + j * 0.24; return [Math.cos(a) * r, y, Math.sin(a) * r]; });
      return { pts, edges: chain(pts.length) };
    }),
    moved(ring(0.09, 10), [0, 0.95, 0]),
  ),
  baoFace: (() => {
    const side = BAO_PROFILE.map(([r, y]) => [r, y, 0]);
    const outline = [...side.map(([x, y]) => [-x, y, 0]), ...side.reverse()];
    const smile = Array.from({ length: 9 }, (_, i) => {
      const a = Math.PI + 0.6 + (i / 8) * (Math.PI - 1.2);
      return [Math.cos(a) * 0.26, -0.02 + Math.sin(a) * 0.26, 1.1];
    });
    return merge({ pts: outline, edges: chain(outline.length, true) },
      moved(ring(0.075, 10, 'xy'), [-0.3, 0.1, 1.08]), moved(ring(0.075, 10, 'xy'), [0.3, 0.1, 1.08]),
      { pts: smile, edges: chain(smile.length) });
  })(),
  baoKey: merge(
    moved(ring(0.3, 18, 'xy'), [-0.7, 0, 0]), moved(ring(0.13, 10, 'xy'), [-0.7, 0, 0]),
    { pts: [[-0.4, 0, 0], [0.75, 0, 0]], edges: [[0, 1]] },
    { pts: [[0.45, 0, 0], [0.45, -0.24, 0], [0.62, 0, 0], [0.62, -0.18, 0], [0.75, 0, 0], [0.75, -0.28, 0]], edges: [[0, 1], [2, 3], [4, 5]] },
  ),
  // An authorization checkpoint: a shield; a tick once it let the claim through, a cross if it
  // refused it, a keyhole while it has not decided.
  shield: { pts: [[-0.42, 0.5, 0], [0.42, 0.5, 0], [0.42, 0.05, 0], [0, -0.58, 0], [-0.42, 0.05, 0]], edges: chain(5, true) },
  shieldIdle: merge(moved(ring(0.09, 10, 'xy'), [0, 0.12, 0]), { pts: [[0, 0.03, 0], [0, -0.2, 0]], edges: [[0, 1]] }),
  shieldOk: { pts: [[-0.2, 0.02, 0], [-0.05, -0.16, 0], [0.22, 0.24, 0]], edges: chain(3) },
  shieldBad: { pts: [[-0.17, 0.25, 0], [0.17, -0.12, 0], [0.17, 0.25, 0], [-0.17, -0.12, 0]], edges: [[0, 1], [2, 3]] },
};

// The stations as each view draws them: `a` how lit. `t`, the clock, no longer moves them: the
// theatre stands still unless something happens in it.
function drawIssuer(a, t) {
  draw(SHAPES.issuer, ST.issuer, C.ident, a, { ry: 0.3 });
  draw(SHAPES.issuerRing, add(ST.issuer, [0, 1.6, 0]), C.ident, a * 0.8, { rx: 0.25 });
}
function drawBroker(a, t) {
  draw(SHAPES.brokerCore, ST.broker, C.wire, a, { ry: 0.6, rx: 0.3 });
  draw(SHAPES.brokerRing, ST.broker, C.wire, a * 0.8, { rx: 0.5 });
}
// The Kubernetes API: its heptagon and helm, turned to face the camera.
function drawApi(a, t) {
  const f = Math.atan2(cam.pos[0] - ST.api[0], cam.pos[2] - ST.api[2]);
  draw(SHAPES.apiMark, ST.api, C.wire, a, { ry: f });
}
// SPIRE: lit once it holds identities for what is shown.
function drawSpire(on, t) {
  const a = on ? 0.95 : 0.35;
  draw(SHAPES.spire, ST.spire, C.spire, a);
  draw(SHAPES.spireOrbit, add(ST.spire, [0, 0.4, 0]), C.spire, a * 0.5, { rx: 0.35, glow: false });
}
// OpenBao: the transit key over its bun, the bun's face and the key turned to the camera; lit
// once it has sealed.
function drawBao(on, t) {
  const a = on ? 0.95 : 0.35;
  const kf = Math.atan2(cam.pos[0] - ST.bao[0], cam.pos[2] - ST.bao[2]);
  draw(SHAPES.baoBun, ST.bao, C.seal, a * 0.8, { glow: false });
  draw(SHAPES.baoFace, ST.bao, C.seal, a, { ry: kf, width: 1.4, glow: false });
  draw(SHAPES.baoKey, add(ST.bao, [0, 1.7, 0]), C.seal, a, { ry: kf, width: on ? 1.5 : 1 });
}
// A policy's ceiling at c (its policy below it): solid with its approval, dashed and red when
// there is none, as notaio then refuses to publish the policy (Ready=False, NoApprovedCeiling).
// The line between them is the bound.
function drawCeiling(c, have, a, t, picked = false) {
  const face = Math.atan2(cam.pos[0] - c[0], cam.pos[2] - c[2]);
  const col = have ? C.policy : C.bad;
  draw(SHAPES.ceiling, c, col, (have ? 0.9 : 0.6) * a, { ry: face, width: picked ? 1.8 : 1.2, glow: picked, dash: have ? null : [3, 4] });
  lines([add(c, [0, -0.45, 0]), add(c, [0, -CEILING_DY + 1.25, 0])], [[0, 1]], col, (have ? 0.45 : 0.3) * a, 1, { dash: [2, 3], glow: false });
}
// An authorization checkpoint at p, facing the camera: a shield, and in it a tick, a cross, or
// a keyhole while nothing is decided. `state` as AUTHZ_COLOR's keys.
function drawShield(p, state, picked = false) {
  const col = C[AUTHZ_COLOR[state]], f = Math.atan2(cam.pos[0] - p[0], cam.pos[2] - p[2]);
  const al = state === 'pending' ? 0.55 : 1, sc = picked ? 1.25 : 1, ink = state === 'pending' ? C.ink : col;
  draw(SHAPES.shield, p, ink, al, { ry: f, scale: sc, width: state === 'pending' ? 1 : 1.5 });
  draw(state === 'ok' ? SHAPES.shieldOk : state === 'bad' ? SHAPES.shieldBad : SHAPES.shieldIdle, p, ink, al, { ry: f, scale: sc, width: 1.5 });
}
const AUTHZ_COLOR = { ok: 'ok', bad: 'bad', gaps: 'seal', pending: 'dim' };
// Every check on a claim's way, from mediatore's code and ADRs: where it runs, what it
// compares, and how a refusal shows. `codes` match the broker's error, so a refusal marks
// the check that made it.
const AUTHZ_CHECKS = [
  { at: 'authz-broker', what: 'Your ID token, and the issuer\'s groups the broker requires', how: '403 forbidden', codes: ['forbidden', 'unauthorized'] },
  { at: 'authz-broker', what: 'The namespace: your groups against sandboxes.namespaces (ADR-0046)', how: '403; the broker logs "namespace decision"', codes: ['namespace_required', 'namespace_forbidden'] },
  { at: 'authz-broker', what: 'Each audience is usable in the namespace (ADR-0053)', how: '400 unknown_audience', codes: ['unknown_audience'] },
  { at: 'authz-broker', what: 'The policy grants each audience and the ttl fits its lease (policy.audiences: enforce)', how: '400 policy_required, unknown_policy, ttl_exceeds_policy; 503 policy_not_synced', codes: ['policy_required', 'unknown_policy', 'ttl_exceeds_policy', 'policy_not_synced'] },
  { at: 'authz-broker', what: 'The image is from a registry the pool reaches', how: '400 unreachable_registry', codes: ['unreachable_registry'] },
  { at: 'authz-broker', what: 'The policy named resolves in the namespace\'s policy sources (ADR-0054, policy.egress: enforce; shadow only logs)', how: '400 policy_not_resolved', codes: ['policy_not_resolved'] },
  { at: 'authz-api', what: 'Kubernetes admission (CEL): spec.subject.id is the caller, the spec is immutable, only the broker writes status', how: 'the API server refuses the write', codes: [] },
  { at: 'authz-api', what: 'The reconciler (in the broker): a verified bundle for the policy, and the sandbox against it', how: 'status.reason policy_not_resolved; the PolicyConformant condition (shadow: gaps P001 to P012)', codes: [] },
  { at: 'authz-gw', what: 'Each tunnel: the host against the claim\'s allowlist (its audiences\' endpoints, and the bundle\'s direct egress under ADR-0030 enforce)', how: 'the tunnel is refused; the gateway logs "tunnel" with verdict deny', codes: [] },
  { at: 'authz-gw', what: 'Each credential the proxy asks to place: the policy admits the audience', how: 'the inject is refused; the broker logs "gateway credential refused"', codes: [], unseen: true },
  { at: 'authz-broker', what: 'The guest\'s token requests, for as long as the claim lives', how: '403 claim revoked or expired', codes: [], unseen: true },
];
// Where the policy reaches, as both views draw it: the broker's reflector verifies its bundle
// and the claim's admission decides by it; the reconciler holds the sandbox to it; the gateway's
// authorizer asks the broker for the claim's allowlist, built from it (ADR-0030, ADR-0053).
const AUTHZ_WHERE = { 'authz-broker': 'broker', 'authz-api': 'Kubernetes API', 'authz-gw': 'gateway' };
const AUTHZ_SAYS = {
  'authz-broker': 'The broker decides whether to take the claim at all, at POST /v1/claims, before anything is written: who you are, where, what for, under which policy. A refusal comes back as the broker\'s error, and nothing is created.',
  'authz-api': 'Kubernetes admits the AgentSandbox the broker writes, and the broker\'s reconciler then holds it to the policy: a bundle it has verified, and the sandbox measured against it.',
  'authz-gw': 'While the work runs, every tunnel out and every credential the proxy places is asked of the authorizer on the gateway, which asks the broker for the claim\'s egress. Decided per connection, never once for the run.',
};

// The fixed edges between stations, where both views draw them.
const BASE_EDGES = {
  transit: () => [add(ST.broker, [0.8, -0.6, 0.8]), add(ST.bao, [-0.8, 0, 0])],
  entries: () => [add(ST.api, [0, 1, 0]), add(ST.spire, [0, -1.4, 0])],
  pki: () => [add(ST.bao, [0, 0.8, 0]), add(ST.spire, [0, -1.4, 0])],
};

// ------------------------------------------------------------------------------ wired panels

// A station's label as a panel: its mark and name on top, a fine line under them (the label's
// detail), a bar, then rows of what is known about it. The marks are the 3D shapes drawn flat
// (the heptagon and helm, the bao bun, the spire), in a 24-unit box centred on 0, stroked in the
// label's colour.
const MARKS = {
  kube: () => {
    const at = (i, r) => { const a = -Math.PI / 2 + (i / 7) * Math.PI * 2; return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`; };
    const hept = Array.from({ length: 7 }, (_, i) => at(i, 10.8));
    const spokes = Array.from({ length: 7 }, (_, i) => `M${at(i, 1.7)}L${at(i, 7.6)}`).join('');
    return [['path', `M${hept.join('L')}Z`], ['circle', 0, 0, 5.2], ['circle', 0, 0, 1.7], ['path', spokes]];
  },
  openbao: () => {
    // BAO_PROFILE, flattened: its outline, three pleats from the knot, two eyes and a smile.
    const y = (h) => (-(h - 0.17) * 10).toFixed(2), x = (r) => (r * 10).toFixed(2);
    const side = BAO_PROFILE.map(([r, h]) => `${x(r)} ${y(h)}`);
    const left = BAO_PROFILE.map(([r, h]) => `-${x(r)} ${y(h)}`).reverse();
    return [
      ['path', `M${[...left, ...side].join('L')}Z`],
      ['path', `M0 ${y(0.9)}Q-3.5 ${y(0.78)} -5.2 ${y(0.42)}M0 ${y(0.9)}Q0.8 ${y(0.7)} 0 ${y(0.4)}M0 ${y(0.9)}Q3.8 ${y(0.84)} 5.2 ${y(0.42)}`],
      ['circle', -3, y(0.1), 0.85], ['circle', 3, y(0.1), 0.85],
      ['path', `M-2.4 ${y(-0.16)}Q0 ${y(-0.4)} 2.4 ${y(-0.16)}`],
    ];
  },
  // The Secrets vault: its door, the dial on it, and the handle.
  secrets: () => [
    ['path', 'M-9.5 -9.5H9.5V9.5H-9.5ZM-7.5 -7.5H7.5V7.5H-7.5Z'],
    ['circle', 0, 0, 3.6], ['circle', 0, 0, 1],
    ['path', 'M0 -3.6V-5.4M3.6 0H5.4M0 3.6V5.4M-3.6 0H-5.4'],
  ],
  spire: () => [
    ['path', 'M0 -8.5L-7.5 9.5H7.5ZM0 -8.5L-2.6 9.5M0 -8.5L2.6 9.5'],
    ['ellipse', 0, 2.6, 5, 1.3],
    ['path', 'M0 -11.8L1.2 -10.4L0 -9L-1.2 -10.4Z'],
  ],
};
const SVG_NS = 'http://www.w3.org/2000/svg';
function markSvg(kind) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '-12 -12 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const attrs = { path: ['d'], circle: ['cx', 'cy', 'r'], ellipse: ['cx', 'cy', 'rx', 'ry'] };
  for (const [tag, ...v] of MARKS[kind]()) {
    const e = document.createElementNS(SVG_NS, tag);
    attrs[tag].forEach((a, i) => e.setAttribute(a, v[i]));
    svg.append(e);
  }
  return svg;
}
// Turn a label ({ el, b, i }) into a panel: the name beside its mark, the detail under them as
// the fine line, then a bar and the rows (setRows).
function panelize(l, mark) {
  const head = document.createElement('div'), bar = document.createElement('div'), dl = document.createElement('dl');
  head.className = 'ph';
  bar.className = 'pbar';
  if (mark) head.append(markSvg(mark));
  head.append(l.b);
  l.el.prepend(head);
  l.el.append(bar, dl);
  l.el.classList.add('panel');
  Object.assign(l, { panel: true, dl, rowsKey: '' });
  return l;
}
// A panel stands folded (its mark, name and fine line, about a label's size) and opens to its
// bar and rows when hovered, picked or come up close: open on all of them at once, the rows
// would cover the scene.
const PANEL_NEAR = 9;
function foldPanel(l, open) {
  if (l.open === open) return;
  l.open = open;
  l.el.classList.toggle('open', open);
  l.w = 0;
}
// The rows, [name, value, tag], as the drill-downs tag their facts (seen, reported, derived,
// design); a row with no value is left out. Labels are refreshed every frame: the DOM is
// written only when the text changes.
function setRows(l, rows) {
  const shown = rows.filter(([, v]) => v != null && v !== '');
  const key = shown.map(([k, v, t]) => `${k}\u0001${v}\u0001${t || ''}`).join('\u0002');
  if (key === l.rowsKey) return;
  l.rowsKey = key;
  l.w = 0;
  l.dl.replaceChildren(...shown.flatMap(([k, v, t]) => {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = String(v);
    if (t) dd.dataset.tag = t;
    return [dt, dd];
  }));
}

// ------------------------------------------------------------------------------ boards and sheets

// Sheets of light that float free in the theatre: the board (how much there is of everything,
// at a glance, and what just changed) and a small sheet per major component (the Kubernetes
// API, its Secrets, OpenBao, SPIRE). None is tied to a station by a line: each stands where it
// was put, and moves as a station does (Ctrl- or Option-drag). Each stands square to the
// camera, leaning back to it; its text is drawn on its plane, so it leans with it. Up close it
// is its own size in the world; from further off it is drawn larger, so it never gets too small
// to read, about its own middle.
//
// A number runs to a new value (a tween, so the frames stop with it), and the change stays
// marked for a while, let go on the slow beat. The views say what each number is and where it
// is from; a number not known yet is `undefined` (drawn as --), never a zero.
const BOARD = { w: 8.6, h: 6.9, cells: new Map(), log: [], quad: null, font: '' };
const BOARD_RUN = 0.7; // seconds a number takes to reach its new value
const BOARD_MARK_MS = 20000; // how long a change stays marked
const BOARD_LOG = 3;
const BOARD_MIN_PX = 350;
const SHEET_W = 4.6;
// A small sheet's size in the world, per unit of its plane, and the least it is drawn on screen.
// It is enlarged far less than the board: they stand apart by more than their size, and a
// sheet blown up from far off would cover its neighbours.
const SHEET_SCALE = 1.6;
const SHEET_MIN_PX = 150;
// Each small sheet's numbers as they run, and where it is on screen: key -> { cells, quad, z }.
const SHEETS = new Map();
// Where a sheet shown on hover stands on screen, this frame: a view's labels under it step aside,
// as they are drawn over the canvas and would cross its text.
const SHEET_COVER = { quad: null };
const coveredBy = (x0, y0, x1, y1) => { const q = SHEET_COVER.quad; return !!q && x1 > q[0] && x0 < q[2] && y1 > q[1] && y0 < q[3]; };
const hhmmss = (ms) => new Date(ms).toTimeString().slice(0, 8);

// A cell's number as drawn now (at clock `t`): running to its value; true while it still runs.
// A change after the first reading is marked, and kept in `log` when there is one.
function runCell(cells, log, c, now, t) {
  let st = cells.get(c.id);
  if (c.n == null) { if (st) st.known = false; return [null, false, st]; }
  if (!st) { st = { from: 0, to: c.n, t0: t, delta: 0, at: 0, known: true }; cells.set(c.id, st); }
  else if (st.to !== c.n) {
    const shown = st.from + (st.to - st.from) * easeOut(clamp((t - st.t0) / BOARD_RUN));
    if (log) {
      log.unshift({ label: c.label, from: st.to, to: c.n, at: now });
      log.length = Math.min(log.length, BOARD_LOG);
    }
    Object.assign(st, { from: shown, delta: c.n - st.to, to: c.n, t0: t, at: now });
  }
  st.known = true;
  const u = REDUCED ? 1 : clamp((t - st.t0) / BOARD_RUN);
  return [Math.round(st.from + (st.to - st.from) * easeOut(u)), u < 1, st];
}

// The plane of a sheet `w` wide at pos: null when the camera is too close to it. Its width lies
// along the camera's own right, so its lines of text run level on screen; it leans back most of
// the way to face a camera above it, so it is not read from under its chin. `minPx` is the
// width it keeps on screen.
function sheetPlane(pos, w, minPx, scale = 1) {
  const c0 = toCam(pos);
  if (c0[2] < 4) return null;
  const k = Math.max(scale, minPx / (w * cam.F / c0[2]));
  const bx = norm([cam.r[0], 0, cam.r[2]]), by = norm(mix([0, 1, 0], cam.u, 0.8)), bz = cross(bx, by);
  const at3 = (x, y, z = 0) => add(pos, add(mul(bx, x * k), add(mul(by, y * k), mul(bz, z * k))));
  const dim = fog(c0[2]);
  if (!BOARD.font) BOARD.font = getComputedStyle(document.body).getPropertyValue('--mono').trim() || 'ui-monospace, Menlo, monospace';
  // Text on the plane at (x, y): `size` is the height of its letters, in the world's units.
  const text = (str, x, y, size, color, alpha, o = {}) => {
    const c = toCam(at3(x, y));
    if (c[2] <= NEAR) return;
    const p = proj(c), px = proj(toCam(at3(x + 1, y))), py = proj(toCam(at3(x, y + 1)));
    ctx.save();
    ctx.transform(px[0] - p[0], px[1] - p[1], p[0] - py[0], p[1] - py[1], p[0], p[1]);
    ctx.scale(size / 100, size / 100);
    ctx.font = `${o.weight || 600} 100px ${BOARD.font}`;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${o.track ?? 10}px`;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = 'middle';
    if (o.glow) { ctx.shadowColor = rgba(color, 0.9 * dim); ctx.shadowBlur = 10; }
    ctx.fillStyle = rgba(color, alpha * dim);
    ctx.fillText(str, 0, 0);
    ctx.restore();
  };
  const rule = (x0, y0, x1, y1, color, alpha, width = 1, o = {}) => lines([at3(x0, y0), at3(x1, y1)], [[0, 1]], color, alpha, width, { focus: false, ...o });
  return { at3, text, rule, dim, z: c0[2], k, up: by };
}

// The sheet itself, hw by hh about its middle: a faint fill, its scan lines, a frame with
// heavier corners, and a second frame a little behind it, so it has depth when the camera rises
// or falls; `solid`, dark glass under it, for a sheet over the scene. Returns its box on screen,
// for picking.
function sheetFrame(P, hw, hh, color, picked, solid = false) {
  const { at3, dim } = P;
  const corners = [at3(-hw, hh), at3(hw, hh), at3(hw, -hh), at3(-hw, -hh)];
  const cs = corners.map(toCam);
  let quad = null;
  if (cs.every((c) => c[2] > NEAR)) {
    const ps = cs.map(proj);
    quad = [Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1]))];
    ctx.beginPath();
    ps.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
    if (solid) { ctx.fillStyle = 'rgba(5,8,15,0.93)'; ctx.fill(); }
    ctx.fillStyle = rgba(color, (picked ? 0.075 : 0.05) * dim);
    ctx.fill();
  }
  const scan = { pts: [], edges: [] };
  for (let y = -hh + 0.2; y < hh; y += 0.2) { const o = scan.pts.length; scan.pts.push(at3(-hw, y), at3(hw, y)); scan.edges.push([o, o + 1]); }
  lines(scan.pts, scan.edges, color, 0.07, 1, { focus: false });
  lines(corners, chain(4, true), color, picked ? 0.75 : 0.45, 1, { glow: picked });
  lines([at3(-hw, hh, -0.5), at3(hw, hh, -0.5), at3(hw, -hh, -0.5), at3(-hw, -hh, -0.5)], chain(4, true), color, 0.14, 1, { focus: false });
  const arm = Math.min(0.55, hh * 0.3), br = [];
  for (const [sx, sy] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) br.push(at3(sx * (hw - arm), sy * hh), at3(sx * hw, sy * hh), at3(sx * hw, sy * (hh - arm)));
  lines(br, [[0, 1], [1, 2], [3, 4], [4, 5], [6, 7], [7, 8], [9, 10], [10, 11]], color, 0.95, 2, { glow: true });
  return quad;
}

// One number in a cell cw wide at (cx, y): its digits, smaller when there are too many for its
// width, its label under them, by how much it just changed, and a bar that runs out as the
// digits reach the new value. True while it still runs.
function sheetNumber(P, cells, log, c, cx, y, cw, color, now, t, big = 0.85) {
  const [shown, running, st] = runCell(cells, log, c, now, t);
  const fresh = !!st?.at && now - st.at < BOARD_MARK_MS;
  const digits = shown == null ? '--' : String(shown), size = Math.min(big, (cw - 0.6) / (digits.length * 0.6));
  if (shown == null) P.text(digits, cx, y - 0.95 * big / 0.85, size, C.muted, 0.55, { track: 0, weight: 300 });
  else P.text(digits, cx, y - 0.95 * big / 0.85, size, fresh ? C.ink : color, 1, { track: 0, weight: 300, glow: true });
  P.text(c.label.toUpperCase(), cx, y - 1.63 * big / 0.85, 0.2 * Math.max(0.85, big / 0.85), C.muted, 0.95, { track: 12 });
  if (fresh && st.delta && shown != null) P.text(`${st.delta > 0 ? '+' : '-'}${Math.abs(st.delta)}`, cx + digits.length * 0.6 * size + 0.12, y - 0.72 * big / 0.85, 0.22, st.delta > 0 ? C.ok : C.carrier, 0.95, { track: 4, weight: 700 });
  if (running) {
    const u = clamp((t - st.t0) / BOARD_RUN);
    P.rule(cx, y - 1.4 * big / 0.85, cx + (cw - 0.35) * easeOut(u), y - 1.4 * big / 0.85, C.ink, 1 - u, 1.6, { glow: true });
  }
  return running;
}

// The board at pos, from `facts` ([api, openbao, spire], each { title, color, cells, foot }):
// the Kubernetes API across the top, OpenBao and SPIRE side by side under it, and the last
// changes at its foot. o: { picked, ready, t }. True while a number still runs.
function drawClusterBoard(pos, facts, o) {
  BOARD.quad = null;
  const hw = BOARD.w / 2, hh = BOARD.h / 2;
  const P = pos && sheetPlane(pos, BOARD.w, Math.min(BOARD_MIN_PX, W * 0.27));
  if (!P) return false;
  const now = Date.now();
  BOARD.quad = sheetFrame(P, hw, hh, C.wire, o.picked);

  // The head: what it is, and when it last changed.
  const L = -hw + 0.4, top = hh - 0.4;
  P.text('RECESS', L, top, 0.24, C.ink, 0.95, { track: 22 });
  P.text('CLUSTER', L + 1.4, top, 0.24, C.wire, 0.8, { track: 22 });
  const last = BOARD.log[0];
  P.text(last ? `LAST CHANGE ${hhmmss(last.at)}` : o.ready ? 'LIVE' : 'WAITING', hw - 0.4, top, 0.19, last && now - last.at < BOARD_MARK_MS ? C.ink : C.muted, 0.9, { align: 'right', track: 12 });
  P.rule(-hw, hh - 0.75, hw, hh - 0.75, C.wire, 0.35);

  const [api, bao, spire] = facts;
  const parts = [{ s: api, x: L, y: 2.35, w: 7.8 }, { s: bao, x: L, y: -0.05, w: 3.3 }, { s: spire, x: L + 3.7, y: -0.05, w: 4.1 }];
  P.rule(L, 0.3, hw - 0.4, 0.3, C.wire, 0.18);
  P.rule(L + 3.5, -0.2, L + 3.5, -2.15, C.wire, 0.22);
  let busy = false;
  for (const { s, x, y, w } of parts) {
    const cw = w / s.cells.length;
    P.text(s.title.toUpperCase(), x, y, 0.24, s.color, 0.95, { track: 18, weight: 700 });
    P.rule(x, y - 0.25, x + w, y - 0.25, s.color, 0.4);
    s.cells.forEach((c, ci) => { busy = sheetNumber(P, BOARD.cells, BOARD.log, c, x + cw * ci, y, cw, s.color, now, o.t) || busy; });
    if (s.foot) P.text(s.foot.toUpperCase(), x, y - 2.0, 0.15, C.muted, 0.8, { track: 6 });
  }

  // The foot: the last changes, the newest first.
  P.rule(-hw, -hh + 1.05, hw, -hh + 1.05, C.wire, 0.25);
  const lineOf = (e) => `${e.label.toUpperCase()} ${e.from} > ${e.to}  ${hhmmss(e.at)}`;
  if (!BOARD.log.length) P.text(o.ready ? 'NO CHANGE SINCE THIS PAGE OPENED' : 'WAITING FOR THE CLUSTER', L, -hh + 0.72, 0.19, C.muted, 0.8, { track: 10 });
  BOARD.log.slice(0, 2).forEach((e, i) => P.text(lineOf(e), L, -hh + 0.72 - i * 0.38, 0.19, i || now - e.at >= BOARD_MARK_MS ? C.muted : C.ink, i ? 0.7 : 0.95, { track: 8 }));
  return busy;
}

// A small sheet at pos, by `key`: { title, sub (a line under it), color, cells (numbers, `cols`
// to a row), rows ([label, value, tag]: text, a design fact dimmer), foot }. o: { picked, ready,
// t }, and for a sheet shown over what it speaks of while hovered: `above` (it stands that far
// over pos, its foot there), `scale` and `minPx` (its size), `nopick` (it cannot be picked),
// `cover` (solid, and the labels under it step aside).
// True while a number still runs.
const SHEET_CELL_H = 1.5, SHEET_ROW_H = 0.36;
function sheetHeight(spec) {
  const cellRows = Math.ceil((spec.cells || []).length / (spec.cols || 2));
  const rows = (spec.rows || []).length;
  return 0.85 + (spec.sub ? 0.3 : 0) + cellRows * SHEET_CELL_H + (rows ? 0.2 + rows * SHEET_ROW_H : 0) + (spec.foot ? 0.38 : 0) + 0.25;
}
function drawSheet(key, pos, spec, o) {
  let state = SHEETS.get(key);
  if (!state) { state = { cells: new Map(), quad: null, z: 0 }; SHEETS.set(key, state); }
  state.quad = null;
  const w = SHEET_W, h = sheetHeight(spec), hw = w / 2, hh = h / 2;
  const scale = o.scale ?? SHEET_SCALE, minPx = o.minPx ?? Math.min(SHEET_MIN_PX, W * 0.12);
  let P = pos && sheetPlane(pos, w, minPx, scale);
  if (P && o.above != null) {
    // Over pos; under it instead when that would put its head under the bar at the top.
    const P0 = P, over = sheetPlane(add(pos, mul(P0.up, hh * P0.k + o.above)), w, minPx, scale);
    const top = over && toCam(over.at3(0, hh));
    P = top && top[2] > NEAR && proj(top)[1] >= 60 ? over : sheetPlane(add(pos, mul(P0.up, -(hh * P0.k + o.above))), w, minPx, scale);
  }
  if (!P) return false;
  const now = Date.now(), col = spec.color, L = -hw + 0.32, R = hw - 0.32;
  const quad = sheetFrame(P, hw, hh, col, o.picked, !!o.cover);
  state.quad = o.nopick ? null : quad;
  if (o.cover) SHEET_COVER.quad = quad;
  state.z = P.z;

  // The head: its name, and whether one of its numbers just changed.
  let y = hh - 0.4;
  P.text(spec.title.toUpperCase(), L, y, 0.25, col, 0.95, { track: 18, weight: 700 });
  const fresh = [...state.cells.values()].reduce((m, st) => Math.max(m, st.at || 0), 0);
  P.text(fresh && now - fresh < BOARD_MARK_MS ? hhmmss(fresh) : o.ready ? 'LIVE' : 'WAITING', R, y, 0.15, fresh && now - fresh < BOARD_MARK_MS ? C.ink : C.muted, 0.85, { align: 'right', track: 10 });
  if (spec.sub) P.text(spec.sub.toUpperCase(), L, hh - 0.7, 0.14, C.muted, 0.9, { track: 8 });
  y = hh - 0.68 - (spec.sub ? 0.3 : 0);
  P.rule(-hw, y, hw, y, col, 0.4);

  // The numbers, `cols` to a row.
  let busy = false;
  const cols = spec.cols || 2, cw = (R - L) / cols;
  (spec.cells || []).forEach((c, i) => {
    const cy = y - 0.08 - Math.floor(i / cols) * SHEET_CELL_H;
    busy = sheetNumber(P, state.cells, null, c, L + cw * (i % cols), cy, cw, col, now, o.t, 0.62) || busy;
  });
  y -= Math.ceil((spec.cells || []).length / cols) * SHEET_CELL_H;

  // The rows: a name, and its value at the right.
  if ((spec.rows || []).length) {
    P.rule(L, y + 0.05, R, y + 0.05, col, 0.18);
    y -= 0.2;
    for (const [label, value, tag] of spec.rows) {
      y -= SHEET_ROW_H;
      const none = value == null || value === '';
      P.text(String(label).toUpperCase(), L, y + SHEET_ROW_H / 2, 0.15, C.muted, 0.95, { track: 10 });
      P.text(none ? '--' : String(value).toUpperCase(), R, y + SHEET_ROW_H / 2, 0.16, none || tag === 'design' ? C.muted : C.ink, none ? 0.55 : tag === 'design' ? 0.6 : 0.95, { align: 'right', track: 6 });
    }
  }
  if (spec.foot) P.text(spec.foot.toUpperCase(), L, -hh + 0.32, 0.13, C.muted, 0.8, { track: 6 });
  return busy;
}

// What both views show the same way: the cluster's counts (the census, src/census.rs), as
// `count(id)` gives them ({ n, why }). The Kubernetes API's sheet, and its Secrets' by type: the
// well-known types are each counted, the rest is the total less them.
const SECRET_TYPES = [
  ['Opaque', 'opaque'],
  ['kubernetes.io/service-account-token', 'service account tokens'],
  ['kubernetes.io/tls', 'tls'],
  ['kubernetes.io/dockerconfigjson', 'registry logins'],
  ['helm.sh/release.v1', 'helm releases'],
];
const COUNTED_HOW = 'counted by the API server, as you';
function apiSheet(count) {
  return { title: 'Kubernetes API', color: C.wire, cols: 3,
    cells: ['nodes', 'namespaces', 'pods', 'secrets', 'configmaps'].map((id) => ({ id, label: id, ...count(id), how: COUNTED_HOW })) };
}
function secretsSheet(count) {
  const total = count('secrets');
  const types = SECRET_TYPES.map(([t, label]) => [label, count(`secrets:${t}`).n]);
  const known = total.n != null && types.every(([, n]) => n != null);
  const other = known ? Math.max(0, total.n - types.reduce((a, [, n]) => a + n, 0)) : null;
  return { title: 'Kube Secrets', color: C.seal, cols: 1,
    cells: [{ id: 'secrets', label: 'secrets', ...total, how: COUNTED_HOW }],
    rows: [...types.map(([label, n]) => [label, n, 'seen']), ['other', other, 'derived']],
    foot: 'by type: metadata only, no data read' };
}

// A picked sheet's details, in both views: each number with where it is from, then its rows.
const mkEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function sheetTable(s) {
  const t = mkEl('table', 'routes board');
  const row = (label, v, via) => { const tr = mkEl('tr'); tr.append(mkEl('td', null, label), mkEl('td', 'n', v == null ? 'none' : String(v)), mkEl('td', 'via', via)); t.append(tr); };
  for (const c of s.cells || []) row(c.label, c.n, c.n == null ? c.why : c.how);
  for (const [label, v, tag] of s.rows || []) row(label, v, tag === 'design' ? 'by design' : tag === 'derived' ? 'derived: the total less the rest' : 'counted by the API server, as you');
  return t;
}
function sheetDetails(s) {
  const out = [mkEl('div', 'kicker', 'Sheet'), mkEl('h2', null, s.title),
    mkEl('p', 'lede', 'How much there is of it, read with your own access. It floats free of what it speaks of: Ctrl- or Option-drag it where you want it, and it stays there.'), sheetTable(s)];
  if (s.foot) out.push(mkEl('p', 'note', s.foot));
  return out;
}
// The board's details: each part's numbers, and the last changes.
function boardDetails(facts) {
  const out = [mkEl('div', 'kicker', 'Cluster'), mkEl('h2', null, 'The board'),
    mkEl('p', 'lede', 'How much there is, at a glance. Every number is read with your own access: one you may not read is left out, and the reason is here. It floats free: Ctrl- or Option-drag it where you want it.')];
  for (const f of facts) {
    out.push(mkEl('h3', null, f.title), sheetTable(f));
    if (f.foot) out.push(mkEl('p', 'note', f.foot));
  }
  out.push(mkEl('h3', null, 'Last changes'));
  if (!BOARD.log.length) out.push(mkEl('p', 'note', 'None since this page opened.'));
  for (const e of BOARD.log) out.push(mkEl('p', 'note', `${hhmmss(e.at)}  ${e.label}: ${e.from} to ${e.to}`));
  return out;
}

// The sheet under the pointer (x, y): the nearest whose box holds it, or null.
function sheetAt(x, y) {
  let best = null, bz = Infinity;
  for (const [key, st] of SHEETS) {
    const q = st.quad;
    if (q && x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3] && st.z < bz) { best = key; bz = st.z; }
  }
  return best;
}

// ------------------------------------------------------------------------------ what both views say

// mediatore's design, as both views' details panels state it: rows of [what, value].
const DESIGN = {
  spire: {
    summary: 'Issues every SPIFFE identity on the sandbox path. The broker never talks to it: it declares entries as ClusterStaticEntry objects in the Kubernetes API, and the SPIRE Controller Manager puts them on the server (ADR-0006).',
    attestation: [
      ['attestor', "the VM's TPM (ADR-0018), or x509pop with a certificate its host signs (ADR-0049)"],
      ['trust bundle', 'fetched at every boot through the gateway relay, port 3131 (ADR-0037)'],
      ['Workload API', 'the node SVID to the guest agent, the claim SVID to the egress proxy, by their selectors'],
    ],
    ca: [['upstream authority', 'OpenBao PKI signs the server\'s intermediate CA (UpstreamAuthority "vault", deploy/spire-upstream)']],
  },
  openbao: {
    summary: 'Holds the transit key that seals your credentials and the workload\'s stored output. The key never leaves it: the broker sends plaintext in and gets an envelope back, bound to the sandbox. Recess cannot reach OpenBao; what it sees is the envelopes.',
    transit: [
      ['context', 'the sandbox UID: an envelope moved onto another claim does not open'],
      ['envelope', 'key_id transit:<mount>/<key>; the vault:vN: ciphertext OpenBao returns'],
      ['rotation', 'the version prefix keeps a rotated key readable'],
      ['seals', 'the issuer session (refresh token), each delegated credential, each stored output batch (ADR-0052)'],
    ],
    login: [
      ['token', 'a projected ServiceAccount token, audience openbao, exchanged for a short-lived OpenBao token held in memory (ADR-0015)'],
      ['at rest', 'no OpenBao token, no key, nothing in a Secret or on disk'],
    ],
    pki: [['used by', "the SPIRE server, as its upstream CA: it signs the server's intermediate, rotated every ca_ttl"]],
  },
};

// ------------------------------------------------------------------------------ the layout

// Ctrl (or Alt, Option on a Mac) and press on a station takes hold of it: drag it and let go,
// or click and click again where it goes; Esc puts it back. It moves across the floor when the
// camera looks down on it, in the upright plane facing the camera when it looks level (Shift
// swaps the two). Ctrl-double-click puts it back where the code stands it. Each move is kept
// as an offset from that place, per view, so the next load stands it there again: by the
// server on your machine (layout.json beside config.env) when the Recess is yours alone; in
// this browser (localStorage, this origin) when it is shared, so each person keeps their own
// and nobody's moves become everyone's.
const LAYOUT = { view: '', moved: {}, editable: false, store: '', timer: 0 };
const LAYOUT_KEY = 'recess.layout';
// What the browser kept, as the server would accept it: at most 512 nodes per view (LAYOUT_MAX), keys of
// 1 to 256 characters, three finite offsets each within 1000. Anything else is dropped.
function readLocalLayout() {
  let all = {};
  try { all = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}'); } catch { return {}; }
  const views = {};
  for (const [view, moved] of Object.entries((all && all.views) || {})) {
    if (!moved || typeof moved !== 'object') continue;
    const ok = Object.entries(moved).filter(([k, v]) => k.length >= 1 && k.length <= 256 && Array.isArray(v) && v.length === 3
      && v.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1000)).slice(0, 512);
    if (ok.length) views[view] = Object.fromEntries(ok);
  }
  return views;
}
function localStorageWorks() {
  try { localStorage.setItem(`${LAYOUT_KEY}.probe`, '1'); localStorage.removeItem(`${LAYOUT_KEY}.probe`); return true; } catch { return false; }
}
async function loadLayout(viewName) {
  LAYOUT.view = viewName;
  try {
    const r = await fetch('/api/layout');
    if (r.ok) {
      const j = await r.json();
      if (j.editable) { LAYOUT.store = 'server'; LAYOUT.moved = (j.views && j.views[viewName]) || {}; }
    }
  } catch { /* no answer: this browser's, if it keeps one */ }
  if (!LAYOUT.store && localStorageWorks()) { LAYOUT.store = 'browser'; LAYOUT.moved = readLocalLayout()[viewName] || {}; }
  LAYOUT.editable = !!LAYOUT.store;
  for (const h of document.querySelectorAll('.layout-hint')) {
    h.hidden = !LAYOUT.editable;
    h.title = LAYOUT.store === 'browser' ? 'kept in this browser: this Recess is shared' : 'kept by Recess on this machine';
  }
  return LAYOUT.moved;
}
// The offset of `id`, plus `d`; one back to nothing is dropped. Saved a moment later.
function noteMove(id, d) {
  const o = add(LAYOUT.moved[id] || [0, 0, 0], d);
  if (o.every((v) => Math.abs(v) < 0.005)) delete LAYOUT.moved[id]; else LAYOUT.moved[id] = o;
  saveLayout();
}
const roundOffsets = (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
function saveLayout() {
  if (!LAYOUT.editable) return;
  clearTimeout(LAYOUT.timer);
  LAYOUT.timer = setTimeout(() => {
    if (LAYOUT.store === 'server') {
      fetch('/api/layout', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ view: LAYOUT.view, moved: LAYOUT.moved }, roundOffsets),
      }).catch(() => {});
      return;
    }
    // This browser's: every view's, with this one replaced (dropped when nothing is moved).
    const views = readLocalLayout();
    if (Object.keys(LAYOUT.moved).length) views[LAYOUT.view] = LAYOUT.moved; else delete views[LAYOUT.view];
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify({ views }, roundOffsets)); } catch { /* full or blocked: the move stands until the page reloads */ }
  }, 200);
}
// Move each point in place (a point listed twice, or shared by two lists, moves once).
function shiftPoints(points, d) {
  for (const p of new Set(points)) { p[0] += d[0]; p[1] += d[1]; p[2] += d[2]; }
}
// The ray from the camera through the screen point (x, y).
const screenRay = (x, y) => norm(add(cam.f, add(mul(cam.r, (x - cam.cx) / cam.F), mul(cam.u, (cam.cy - y) / cam.F))));
// Where that ray meets the floor at height p[1], or (upright) the plane through p facing the camera.
function rayHit(x, y, p, upright) {
  const n = upright ? norm([cam.f[0], 0, cam.f[2]]) : [0, 1, 0];
  const d = screenRay(x, y), dn = dot(d, n);
  if (Math.abs(dn) < 1e-3) return null;
  const t = dot(sub(p, cam.pos), n) / dn;
  return t > 0 ? add(cam.pos, mul(d, t)) : null;
}
// Whether a move goes in the upright plane: when the camera looks about level, unless Shift
// (or the thing only stands on the floor).
const moveUpright = (shift, flat = false) => !flat && (Math.abs(cam.f[1]) < 0.35) !== shift;
// Whether this pointer event asks for a move.
const moveKey = (e) => (e.ctrlKey || e.altKey) && LAYOUT.editable;
// A move begun at (x, y) on a station at p; step() gives how far it went since the last step.
function beginMove(x, y, p, upright) {
  const m = { upright, p: p.slice(), last: rayHit(x, y, p, upright) };
  if (!m.last) return null;
  m.step = (x2, y2) => {
    const h = rayHit(x2, y2, m.p, m.upright);
    if (!h) return [0, 0, 0];
    const d = sub(h, m.last);
    m.last = h;
    return m.upright ? d : [d[0], 0, d[2]];
  };
  return m;
}

// The station in hand. The window follows the pointer, not the canvas: macOS makes Ctrl-click a
// right click, and a browser may then send the rest of the press elsewhere, or not at all; a
// station taken up by a click follows the pointer with no button down, over the labels too.
// `shift(d)` moves it; `records` when shift() notes the offset itself (noteMove).
const HAND = { m: null, key: '', shift: null, records: false, total: [0, 0, 0], x: 0, y: 0, carry: false, dropped: 0 };
function takeHold(e, key, p, flat, shift, records = false) {
  const m = beginMove(e.clientX, e.clientY, p, moveUpright(e.shiftKey, flat));
  if (!m) return false;
  Object.assign(HAND, { m, key, shift, records, total: [0, 0, 0], x: e.clientX, y: e.clientY, carry: false });
  canvas.classList.add('moving');
  return true;
}
function letGo(keep) {
  if (!HAND.m) return;
  if (!keep) HAND.shift(mul(HAND.total, -1));
  else if (!HAND.records && len(HAND.total) > 0) noteMove(HAND.key, HAND.total);
  // A drop by a second click is not the double-click that puts a station back.
  if (keep && len(HAND.total) > 0) HAND.dropped = performance.now();
  HAND.m = null;
  canvas.classList.remove('moving');
}
window.addEventListener('pointermove', (e) => {
  if (!HAND.m) return;
  const d = HAND.m.step(e.clientX, e.clientY);
  if (len(d) > 0) { HAND.shift(d); HAND.total = add(HAND.total, d); }
});
window.addEventListener('pointerup', (e) => {
  if (!HAND.m) return;
  // Let go after a drag; after a click, carry it to the next click.
  if (HAND.carry || Math.hypot(e.clientX - HAND.x, e.clientY - HAND.y) > 4) letGo(true);
  else HAND.carry = true;
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && HAND.m) { letGo(false); e.stopImmediatePropagation(); }
}, true);

// Marking several, to move them together. Shift-Cmd-drag draws a square that marks every
// movable thing inside it; Cmd-click marks or unmarks one; a Shift-Cmd click, or Esc, clears.
// A move (Ctrl- or Option-drag) of a marked thing carries every marked one by the same amount,
// each kept under its own key. Only where moves are kept; elsewhere Cmd still pans. Each view
// says what a key is (Admin: a group; AgentSandbox: a station) and shows what is marked.
const MARK = { keys: new Set(), box: null, el: null };
const markKey = (e) => e.metaKey && LAYOUT.editable;
function markToggle(key) {
  if (key && !MARK.keys.delete(key)) MARK.keys.add(key);
}
function markDraw(e) {
  const b = MARK.box;
  MARK.el.style.cssText = `left:${Math.min(b.x, e.clientX)}px;top:${Math.min(b.y, e.clientY)}px;width:${Math.abs(e.clientX - b.x)}px;height:${Math.abs(e.clientY - b.y)}px`;
}
// A Shift-Cmd press begins the square; true when it did.
function markBegin(e) {
  if (!e.shiftKey || !markKey(e)) return false;
  if (!MARK.el) {
    MARK.el = document.createElement('div');
    MARK.el.id = 'marquee';
    document.body.append(MARK.el);
  }
  MARK.box = { x: e.clientX, y: e.clientY };
  markDraw(e);
  MARK.el.hidden = false;
  canvas.setPointerCapture(e.pointerId);
  return true;
}
// While the square is up it follows the pointer; true while it is.
function markMove(e) {
  if (!MARK.box) return false;
  markDraw(e);
  return true;
}
// Let go of the square: what `keysIn(x0, y0, x1, y1)` finds inside it (canvas pixels) is the
// marked set; a click with no square clears it. True when a square was up.
function markEnd(e, keysIn) {
  if (!MARK.box) return false;
  const r = canvas.getBoundingClientRect(), b = MARK.box;
  const x0 = Math.min(b.x, e.clientX) - r.left, x1 = Math.max(b.x, e.clientX) - r.left;
  const y0 = Math.min(b.y, e.clientY) - r.top, y1 = Math.max(b.y, e.clientY) - r.top;
  MARK.keys = new Set(e.type === 'pointerup' && x1 - x0 > 4 && y1 - y0 > 4 ? keysIn(x0, y0, x1, y1) : []);
  MARK.box = null;
  MARK.el.hidden = true;
  return true;
}
// Whether the screen point (x, y) of a world point p lies in a square (canvas pixels).
function inSquare(p, x0, y0, x1, y1) {
  const c = toCam(p);
  if (c[2] <= NEAR) return false;
  const [x, y] = proj(c);
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !HAND.m && MARK.keys.size) MARK.keys = new Set();
});
