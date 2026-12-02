// B-spline helpers: flat knot vectors, evaluation, knot insertion, and turning OpenCascade's periodic
// B-splines (which STEP can't hold) into ordinary clamped ones over the same period.

/** Knots with multiplicities to a flat knot vector. */
function fcFlat(knots, mults) {
  const f = [];
  knots.forEach((k, i) => { for (let m = 0; m < mults[i]; m++) f.push(k); });
  return f;
}

/** A flat knot vector back to distinct knots and multiplicities (equal within tol). */
function fcUnflat(flat, tol) {
  const knots = [], mults = [];
  for (const k of flat) {
    if (knots.length && Math.abs(k - knots[knots.length - 1]) <= tol) mults[mults.length - 1]++;
    else { knots.push(k); mults.push(1); }
  }
  return { knots, mults };
}

/** Point of a non-rational B-spline (poles: arrays of numbers, homogeneous if rational) at u (de Boor). */
function fcDeBoor(p, flat, poles, u) {
  const n = poles.length;
  let k = p;
  for (let i = p; i < n; i++) if (u >= flat[i]) k = i;
  const d = [];
  for (let j = 0; j <= p; j++) d.push(poles[k - p + j].slice());
  for (let r = 1; r <= p; r++) {
    for (let j = p; j >= r; j--) {
      const i = k - p + j, den = flat[i + p - r + 1] - flat[i], a = den === 0 ? 0 : (u - flat[i]) / den;
      for (let c = 0; c < d[j].length; c++) d[j][c] = (1 - a) * d[j - 1][c] + a * d[j][c];
    }
  }
  return d[p];
}

/** Insert knot u once (Boehm): returns { flat, poles } (poles may be homogeneous). */
function fcInsert(p, flat, poles, u) {
  let k = -1;
  for (let i = 0; i < flat.length - 1; i++) if (flat[i] <= u && u < flat[i + 1]) k = i;
  if (k < 0) k = flat.length - p - 2; // u at the very end
  const np = [];
  for (let i = 0; i <= poles.length; i++) {
    if (i <= k - p) np.push(poles[i].slice());
    else if (i > k) np.push(poles[i - 1].slice());
    else {
      const den = flat[i + p] - flat[i], a = den === 0 ? 0 : (u - flat[i]) / den;
      np.push(poles[i].map((v, c) => (1 - a) * poles[i - 1][c] + a * v));
    }
  }
  const nf = flat.slice(0, k + 1).concat([u], flat.slice(k + 1));
  return { flat: nf, poles: np };
}

/**
 * A periodic B-spline (OpenCascade's form: knots k1..km with mults, first and last mult equal, period km - k1,
 * poles.length = sum(mults) - mult(last)) as a clamped one over [k1, km].
 * Poles may carry a weight as their last number (pass homogeneous coordinates: x*w, y*w, z*w, w).
 * from: where the clamped curve starts (default k1); it runs one period from there.
 * Returns { knots, mults, poles }.
 */
function fcUnperiodize(p, knots, mults, poles, from) {
  const n = poles.length, T = knots[knots.length - 1] - knots[0];
  const base = fcFlat(knots.slice(0, -1), mults.slice(0, -1)); // n knots, one period
  if (base.length !== n) throw new Error("periodic B-spline: " + n + " poles but " + base.length + " knots in a period");
  // OpenCascade's flat knots for a periodic curve: the period's knots with p (+1) more each side, so that
  // pole i's basis function starts at flat knot i of the sequence that begins mult(k1) - 1 knots before k1... (checked by fcPeriodicOffset)
  const F = (j) => { const q = Math.floor(j / n), r = j - q * n; return base[r] + q * T; };
  const off = mults[0] - p - 1; // the flat index (relative to k1's first copy) where pole 0's support begins
  // extended unclamped spline: poles i = -p .. n + p - 1 (wrapped), flat knots for each
  const lo = -2 * n - p - 1, hi = 3 * n + p;
  let P = [], flat = [];
  for (let i = lo; i <= hi; i++) P.push(poles[((i % n) + n) % n].slice());
  for (let j = lo + off; j <= hi + p + 1 + off; j++) flat.push(F(j));
  const a = from === undefined ? knots[0] : from, b = a + T, tol = 1e-12 * Math.max(1, Math.abs(T));
  // clamp at a and b: insert until each has multiplicity p (+1 from the end condition)
  const count = (u) => flat.filter((k) => Math.abs(k - u) <= tol).length;
  for (const u of [a, b]) {
    while (count(u) < p) { const r = fcInsert(p, flat, P, u); flat = r.flat; P = r.poles; }
  }
  // keep the part over [a, b]: poles whose basis starts at or after the last copy of a... and before b
  const ia = flat.findIndex((k) => Math.abs(k - a) <= tol); // first copy of a
  const ib = flat.length - 1 - [...flat].reverse().findIndex((k) => Math.abs(k - b) <= tol); // last copy of b
  // with p copies of a starting at ia, the clamped curve's poles start at index ia - 1
  const s = ia - 1, e = ib + 1 - p; // poles s .. e-1
  const outFlat = [a].concat(flat.slice(ia, ib + 1), [b]);
  const outPoles = P.slice(s, e);
  const u = fcUnflat(outFlat, tol);
  if (outPoles.length !== outFlat.length - p - 1) throw new Error("unperiodize: " + outPoles.length + " poles for " + outFlat.length + " knots");
  return { knots: u.knots, mults: u.mults, poles: outPoles };
}

