// Reader for OpenCascade's text BREP format ("CASCADE Topology V1/V2/V3"), as FreeCAD stores every shape
// inside a .FCStd file. Keeps what STEP needs: locations, 3D curves, surfaces and the topology; skips 2D
// curves, polygons and triangulations.

/** A transform: 3x4 rows [a b c d] (x' = a x + b y + c z + d ...). */
const FC_ID = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]];

function fcMul(A, B) { // A * B (apply B first)
  const r = [];
  for (let i = 0; i < 3; i++) {
    r.push([0, 1, 2, 3].map((j) => A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j] + (j === 3 ? A[i][3] : 0)));
  }
  return r;
}

function fcInv(A) { // inverse of an affine transform
  const [a, b, c] = A[0], [d, e, f] = A[1], [g, h, i] = A[2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const m = [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
  return m.map((row, k) => row.concat([-(row[0] * A[0][3] + row[1] * A[1][3] + row[2] * A[2][3])]));
}

function fcPow(A, n) {
  let r = FC_ID, B = n < 0 ? fcInv(A) : A;
  for (let k = 0; k < Math.abs(n); k++) r = fcMul(r, B);
  return r;
}

/** Parse BREP text. Returns { version, locations, curves, surfaces, shapes, root }. */
function fcParseBrep(text) {
  const head = /CASCADE Topology V(\d)/.exec(text);
  if (!head) throw new Error("not an OpenCascade BREP file");
  const version = +head[1];
  // the continuity of a seam edge is written straight after a number ("4CN"): split it off
  const toks = text.slice(head.index + head[0].length).replace(/(\d)(C0|C1|C2|C3|CN|G1|G2)(?=\s)/g, "$1 $2").split(/\s+/).filter((s) => s.length);
  let k = 0;
  const next = () => { if (k >= toks.length) throw new Error("BREP ended early"); return toks[k++]; };
  const num = () => { const v = Number(next()); if (Number.isNaN(v)) throw new Error("BREP: expected a number at token " + (k - 1) + " (" + toks[k - 1] + ")"); return v; };
  const int = () => { const v = num(); if (!Number.isInteger(v)) throw new Error("BREP: expected a whole number at token " + (k - 1)); return v; };
  const seek = (word) => { while (k < toks.length && toks[k] !== word) k++; if (k >= toks.length) throw new Error("BREP: no " + word + " section"); k++; };
  const vec = () => [num(), num(), num()];

  // ---- locations
  seek("Locations");
  const locations = [FC_ID];  // 1-based; 0 = identity
  const nl = int();
  for (let i = 0; i < nl; i++) {
    const t = int();
    if (t === 1) locations.push([[num(), num(), num(), num()], [num(), num(), num(), num()], [num(), num(), num(), num()]]);
    else if (t === 2) {
      let m = FC_ID;
      for (;;) { const li = int(); if (li === 0) break; const p = int(); m = fcMul(fcPow(locations[li], p), m); }
      locations.push(m);
    } else throw new Error("BREP: unknown location type " + t);
  }

  // ---- 2D curves (the edges' parameter curves on their faces: used to put each face's loops in order)
  seek("Curve2ds");
  const v2 = () => [num(), num()];
  const curve2d = () => {
    const t = int();
    switch (t) {
      case 1: return { type: "line", p: v2(), d: v2() };
      case 2: return { type: "circle", p: v2(), x: v2(), y: v2(), r: num() };
      case 3: return { type: "ellipse", p: v2(), x: v2(), y: v2(), r1: num(), r2: num() };
      case 4: return { type: "parabola", p: v2(), x: v2(), y: v2(), f: num() };
      case 5: return { type: "hyperbola", p: v2(), x: v2(), y: v2(), r1: num(), r2: num() };
      case 6: {
        const rational = int() === 1, deg = int(), poles = [], weights = [];
        for (let i = 0; i <= deg; i++) { poles.push(v2()); weights.push(rational ? num() : 1); }
        return { type: "bspline", deg, rational, periodic: false, poles, weights, knots: [0, 1], mults: [deg + 1, deg + 1] };
      }
      case 7: {
        const rational = int() === 1, periodic = int() === 1, deg = int(), np = int(), nk = int(), poles = [], weights = [], knots = [], mults = [];
        for (let i = 0; i < np; i++) { poles.push(v2()); weights.push(rational ? num() : 1); }
        for (let i = 0; i < nk; i++) { knots.push(num()); mults.push(int()); }
        return { type: "bspline", deg, rational, periodic, poles, weights, knots, mults };
      }
      case 8: { const u1 = num(), u2 = num(); return { type: "trimmed", u1, u2, basis: curve2d() }; }
      case 9: { const off = num(); return { type: "offset", off, basis: curve2d() }; }
      default: throw new Error("BREP: unknown 2D curve type " + t);
    }
  };
  const curves2d = [null];
  const n2 = int();
  for (let i = 0; i < n2; i++) curves2d.push(curve2d());

  // ---- 3D curves
  seek("Curves");
  const curve = () => {
    const t = int();
    const ax = () => ({ p: vec(), n: vec(), x: vec(), y: vec() });
    switch (t) {
      case 1: return { type: "line", p: vec(), d: vec() };
      case 2: { const a = ax(); return { type: "circle", ax: a, r: num() }; }
      case 3: { const a = ax(); return { type: "ellipse", ax: a, r1: num(), r2: num() }; }
      case 4: { const a = ax(); return { type: "parabola", ax: a, f: num() }; }
      case 5: { const a = ax(); return { type: "hyperbola", ax: a, r1: num(), r2: num() }; }
      case 6: {
        const rational = int() === 1, deg = int(), poles = [], weights = [];
        for (let i = 0; i <= deg; i++) { poles.push(vec()); weights.push(rational ? num() : 1); }
        return { type: "bspline", deg, rational, periodic: false, poles, weights, knots: [0, 1], mults: [deg + 1, deg + 1] };
      }
      case 7: {
        const rational = int() === 1, periodic = int() === 1, deg = int(), np = int(), nk = int(), poles = [], weights = [], knots = [], mults = [];
        for (let i = 0; i < np; i++) { poles.push(vec()); weights.push(rational ? num() : 1); }
        for (let i = 0; i < nk; i++) { knots.push(num()); mults.push(int()); }
        return { type: "bspline", deg, rational, periodic, poles, weights, knots, mults };
      }
      case 8: { const u1 = num(), u2 = num(); return { type: "trimmed", u1, u2, basis: curve() }; }
      case 9: { const off = num(), d = vec(); return { type: "offset", off, d, basis: curve() }; }
      default: throw new Error("BREP: unknown curve type " + t);
    }
  };
  const curves = [null];
  const nc = int();
  for (let i = 0; i < nc; i++) curves.push(curve());

  // ---- surfaces
  seek("Surfaces");
  const surface = () => {
    const t = int();
    const ax = () => ({ p: vec(), n: vec(), x: vec(), y: vec() });
    switch (t) {
      case 1: return { type: "plane", ax: ax() };
      case 2: { const a = ax(); return { type: "cylinder", ax: a, r: num() }; }
      case 3: { const a = ax(); return { type: "cone", ax: a, r: num(), ang: num() }; }
      case 4: { const a = ax(); return { type: "sphere", ax: a, r: num() }; }
      case 5: { const a = ax(); return { type: "torus", ax: a, R: num(), r: num() }; }
      case 6: { const d = vec(); return { type: "extrusion", d, basis: curve() }; }
      case 7: { const p = vec(), d = vec(); return { type: "revolution", p, d, basis: curve() }; }
      case 8: {
        const ur = int() === 1, vr = int() === 1, ud = int(), vd = int(), poles = [], weights = [];
        for (let i = 0; i <= ud; i++) { const row = [], wr = []; for (let j = 0; j <= vd; j++) { row.push(vec()); wr.push(ur || vr ? num() : 1); } poles.push(row); weights.push(wr); }
        return { type: "bsurf", ud, vd, rational: ur || vr, uper: false, vper: false, poles, weights, uknots: [0, 1], umults: [ud + 1, ud + 1], vknots: [0, 1], vmults: [vd + 1, vd + 1] };
      }
      case 9: {
        const ur = int() === 1, vr = int() === 1, uper = int() === 1, vper = int() === 1, ud = int(), vd = int();
        const nu = int(), nv = int(), nuk = int(), nvk = int(), poles = [], weights = [];
        for (let i = 0; i < nu; i++) { const row = [], wr = []; for (let j = 0; j < nv; j++) { row.push(vec()); wr.push(ur || vr ? num() : 1); } poles.push(row); weights.push(wr); }
        const uknots = [], umults = [], vknots = [], vmults = [];
        for (let i = 0; i < nuk; i++) { uknots.push(num()); umults.push(int()); }
        for (let i = 0; i < nvk; i++) { vknots.push(num()); vmults.push(int()); }
        return { type: "bsurf", ud, vd, rational: ur || vr, uper, vper, poles, weights, uknots, umults, vknots, vmults };
      }
      case 10: { const u1 = num(), u2 = num(), v1 = num(), v2 = num(); return { type: "rtrimmed", u1, u2, v1, v2, basis: surface() }; }
      case 11: { const off = num(); return { type: "offset", off, basis: surface() }; }
      default: throw new Error("BREP: unknown surface type " + t);
    }
  };
  const surfaces = [null];
  const ns = int();
  for (let i = 0; i < ns; i++) surfaces.push(surface());

  // ---- topology
  seek("TShapes");
  const nt = int();
  const shapes = [];        // in file order; a reference n means shapes[nt - n]
  const kinds = { Ve: "vertex", Ed: "edge", Wi: "wire", Fa: "face", Sh: "shell", So: "solid", CS: "compsolid", Co: "compound" };
  for (let i = 0; i < nt; i++) {
    const tag = next(), kind = kinds[tag];
    if (!kind) throw new Error("BREP: unknown shape type " + tag);
    const s = { kind };
    if (kind === "vertex") {
      s.tol = num(); s.p = vec();
      for (;;) { // point representations, ended by "0 0"
        const t = int();
        if (t === 0) { next(); break; }
        if (t === 1) { num(); int(); int(); } else if (t === 2) { num(); int(); int(); int(); } else if (t === 3) { num(); num(); int(); int(); }
        else throw new Error("BREP: unknown vertex representation " + t);
      }
    } else if (kind === "edge") {
      s.tol = num(); s.sameParameter = int(); s.sameRange = int(); s.degenerated = int() === 1;
      for (;;) {
        const t = int();
        if (t === 0) break;
        if (t === 1) { s.curve = int(); s.curveLoc = int(); s.first = num(); s.last = num(); }
        else if (t === 2) { (s.pcurves = s.pcurves || []).push({ pc1: int(), surf: int(), loc: int(), first: num(), last: num() }); if (version >= 2) { num(); num(); num(); num(); } }
        else if (t === 3) { const pc1 = int(), pc2 = int(); next(); (s.pcurves = s.pcurves || []).push({ pc1, pc2, surf: int(), loc: int(), first: num(), last: num() }); if (version >= 2) { for (let q = 0; q < 8; q++) num(); } }
        else if (t === 4) { next(); int(); int(); int(); int(); }
        else if (t === 5) { int(); int(); }
        else if (t === 6) { int(); int(); int(); }
        else if (t === 7) { int(); int(); int(); int(); }
        else throw new Error("BREP: unknown edge representation " + t);
      }
    } else if (kind === "face") {
      s.natural = int(); s.tol = num(); s.surface = int(); s.surfaceLoc = int();
      if (version >= 2 && toks[k] === "2") { next(); int(); } // its triangulation
    }
    // wires, shells, solids and compounds have no geometry; then the flags and the sub-shapes
    s.flags = next();
    s.sub = [];
    for (;;) {
      const t = next();
      if (t === "*") break;
      const o = t[0], n = Number(t.slice(1));
      s.sub.push({ ori: o, ref: n, loc: int() });
    }
    shapes.push(s);
  }
  // the shape itself: "+n loc"
  let root = null;
  if (k < toks.length) { const t = next(); root = { ori: t[0], ref: Number(t.slice(1)), loc: int() }; }
  const byRef = (n) => shapes[nt - n];
  return { version, locations, curves2d, curves, surfaces, shapes, byRef, root };
}


/** Point of a 2D curve at t, or null where it can't be worked out. */
function fcEval2d(c, t) {
  switch (c.type) {
    case "line": return [c.p[0] + t * c.d[0], c.p[1] + t * c.d[1]];
    case "circle": return [c.p[0] + c.r * (Math.cos(t) * c.x[0] + Math.sin(t) * c.y[0]), c.p[1] + c.r * (Math.cos(t) * c.x[1] + Math.sin(t) * c.y[1])];
    case "ellipse": return [c.p[0] + c.r1 * Math.cos(t) * c.x[0] + c.r2 * Math.sin(t) * c.y[0], c.p[1] + c.r1 * Math.cos(t) * c.x[1] + c.r2 * Math.sin(t) * c.y[1]];
    case "parabola": return [c.p[0] + (t * t) / (4 * c.f) * c.x[0] + t * c.y[0], c.p[1] + (t * t) / (4 * c.f) * c.x[1] + t * c.y[1]];
    case "hyperbola": return [c.p[0] + c.r1 * Math.cosh(t) * c.x[0] + c.r2 * Math.sinh(t) * c.y[0], c.p[1] + c.r1 * Math.cosh(t) * c.x[1] + c.r2 * Math.sinh(t) * c.y[1]];
    case "trimmed": return fcEval2d(c.basis, t);
    case "bspline": {
      const hom = c.poles.map((p, i) => [p[0] * c.weights[i], p[1] * c.weights[i], c.weights[i]]);
      let knots = c.knots, mults = c.mults, poles = hom;
      const a = knots[0], b = knots[knots.length - 1];
      if (c.periodic) { const u = fcUnperiodize(c.deg, knots, mults, hom); knots = u.knots; mults = u.mults; poles = u.poles; t = a + ((((t - a) % (b - a)) + (b - a)) % (b - a)); }
      const h = fcDeBoor(c.deg, fcFlat(knots, mults), poles, Math.min(Math.max(t, a), b));
      return [h[0] / h[2], h[1] / h[2]];
    }
    default: return null;
  }
}
