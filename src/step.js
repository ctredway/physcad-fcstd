// STEP (AP214) writer for solids read by fcParseBrep: each solid becomes a MANIFOLD_SOLID_BREP (or a
// BREP_WITH_VOIDS) of advanced faces, with its geometry moved into place by the shape's locations.

/** A real in STEP form: always with a decimal point ("1.", "-2.5", "1.E-07"). */
function fcReal(v) {
  if (!Number.isFinite(v)) throw new Error("STEP: not a finite number");
  if (Object.is(v, -0) || v === 0) return "0.";
  let s = String(v);
  let [m, e] = s.split("e");
  if (!m.includes(".")) m += ".";
  return e === undefined ? m : m + "E" + e;
}

function fcStr(s) { return "'" + String(s).replace(/'/g, "''").replace(/[^\x20-\x7e]/g, "_") + "'"; }

const fcCompose = (parent, child) => (parent === "-" ? (child === "+" ? "-" : child === "-" ? "+" : child) : child);

/**
 * STEP text for the solids in a parsed BREP.
 *   brep: from fcParseBrep;  place: a transform applied on top of the shape's own locations;  name: product name.
 * Returns { text, solids, skipped } (skipped: what wasn't a solid, e.g. loose faces).
 */
function fcStep(brep, place, name) {
  const det = (M) => M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) - M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) + M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
  const ents = [];
  const add = (s) => { ents.push(s); return "#" + ents.length; };
  const memo = new Map();
  const once = (key, make) => { if (!memo.has(key)) memo.set(key, make()); return memo.get(key); };

  // ---- geometry under a transform
  const P = (M, p) => [0, 1, 2].map((i) => M[i][0] * p[0] + M[i][1] * p[1] + M[i][2] * p[2] + M[i][3]);
  const D = (M, d) => { const v = [0, 1, 2].map((i) => M[i][0] * d[0] + M[i][1] * d[1] + M[i][2] * d[2]); const l = Math.hypot(...v); return v.map((c) => c / l); };
  const scale = (M) => Math.cbrt(Math.abs(det(M)));
  const pt = (p) => add("CARTESIAN_POINT('',(" + p.map(fcReal).join(",") + "))");
  const dir = (d) => add("DIRECTION('',(" + d.map(fcReal).join(",") + "))");
  // OpenCascade frames can be left-handed (y = -(n x x), mirrored geometry): their parameters run the other
  // way round. STEP's are always right-handed, so write the axis as x cross y, which keeps the parameters.
  const leftHanded = (a) => a.y && (a.n[1] * a.x[2] - a.n[2] * a.x[1]) * a.y[0] + (a.n[2] * a.x[0] - a.n[0] * a.x[2]) * a.y[1] + (a.n[0] * a.x[1] - a.n[1] * a.x[0]) * a.y[2] < 0;
  const ax2 = (M, a, flipN) => {
    const n = D(M, a.n).map((c) => (leftHanded(a) !== !!flipN ? -c : c));
    return add("AXIS2_PLACEMENT_3D(''," + pt(P(M, a.p)) + "," + dir(n) + "," + dir(D(M, a.x)) + ")");
  };
  const list = (a) => "(" + a.join(",") + ")";
  const reals = (a) => list(a.map(fcReal));

  const bsplineCurve = (M, c, from) => {
    let { knots, mults, poles, weights } = c;
    if (c.periodic) {
      const hom = poles.map((p, i) => p.map((v) => v * weights[i]).concat([weights[i]]));
      const u = fcUnperiodize(c.deg, knots, mults, hom, from);
      knots = u.knots; mults = u.mults; weights = u.poles.map((h) => h[3]); poles = u.poles.map((h) => h.slice(0, 3).map((v) => v / h[3]));
    }
    const cps = list(poles.map((p) => pt(P(M, p))));
    const closed = ".F.";
    if (!c.rational || weights.every((w) => Math.abs(w - weights[0]) < 1e-15)) {
      return add("B_SPLINE_CURVE_WITH_KNOTS(''," + c.deg + "," + cps + ",.UNSPECIFIED.," + closed + ",.F.," + list(mults) + "," + reals(knots) + ",.UNSPECIFIED.)");
    }
    return add("( BOUNDED_CURVE() B_SPLINE_CURVE(" + c.deg + "," + cps + ",.UNSPECIFIED.," + closed + ",.F.) B_SPLINE_CURVE_WITH_KNOTS(" + list(mults) + "," + reals(knots) +
      ",.UNSPECIFIED.) CURVE() GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_CURVE(" + reals(weights) + ") REPRESENTATION_ITEM('') )");
  };

  const curve = (M, c, from) => {
    switch (c.type) {
      case "line": return add("LINE(''," + pt(P(M, c.p)) + "," + add("VECTOR(''," + dir(D(M, c.d)) + ",1.)") + ")");
      case "circle": return add("CIRCLE(''," + ax2(M, c.ax) + "," + fcReal(c.r * scale(M)) + ")");
      case "ellipse": return add("ELLIPSE(''," + ax2(M, c.ax) + "," + fcReal(c.r1 * scale(M)) + "," + fcReal(c.r2 * scale(M)) + ")");
      case "parabola": return add("PARABOLA(''," + ax2(M, c.ax) + "," + fcReal(c.f * scale(M)) + ")");
      case "hyperbola": return add("HYPERBOLA(''," + ax2(M, c.ax) + "," + fcReal(c.r1 * scale(M)) + "," + fcReal(c.r2 * scale(M)) + ")");
      case "bspline": return bsplineCurve(M, c, from);
      case "trimmed": return curve(M, c.basis, from);
      case "offset": return add("OFFSET_CURVE_3D(''," + curve(M, c.basis, from) + "," + fcReal(c.off * scale(M)) + ",.F.," + dir(D(M, c.d)) + ")");
      default: throw new Error("STEP: can't write a " + c.type + " curve");
    }
  };

  const unperSurf = (s) => { // periodic B-spline surface → clamped, direction by direction
    let { poles, weights, uknots, umults, vknots, vmults } = s;
    let hom = poles.map((row, i) => row.map((p, j) => p.map((v) => v * weights[i][j]).concat([weights[i][j]])));
    if (s.uper) { // columns: for each j, the u-curve
      const cols = hom[0].map((_, j) => fcUnperiodize(s.ud, uknots, umults, hom.map((row) => row[j])));
      uknots = cols[0].knots; umults = cols[0].mults;
      hom = cols[0].poles.map((_, i) => cols.map((c) => c.poles[i]));
    }
    if (s.vper) {
      const rows = hom.map((row) => fcUnperiodize(s.vd, vknots, vmults, row));
      vknots = rows[0].knots; vmults = rows[0].mults; hom = rows.map((r) => r.poles);
    }
    return { uknots, umults, vknots, vmults, poles: hom.map((row) => row.map((h) => h.slice(0, 3).map((v) => v / h[3]))), weights: hom.map((row) => row.map((h) => h[3])) };
  };

  const surface = (M, s) => {
    switch (s.type) {
      case "plane": return add("PLANE(''," + ax2(M, s.ax) + ")");
      case "cylinder": return add("CYLINDRICAL_SURFACE(''," + ax2(M, s.ax) + "," + fcReal(s.r * scale(M)) + ")");
      case "cone": {
        // STEP wants a positive semi-angle: a negative one is the same cone about the reversed axis
        // (u and v both change sign, so the surface keeps its normal)
        // (in a left-handed frame, written right-handed, v runs the other way: the angle changes sign)
        const ang = leftHanded(s.ax) ? -s.ang : s.ang;
        return add("CONICAL_SURFACE(''," + ax2(M, s.ax, ang < 0) + "," + fcReal(s.r * scale(M)) + "," + fcReal(Math.abs(ang)) + ")");
      }
      case "sphere": return add("SPHERICAL_SURFACE(''," + ax2(M, s.ax) + "," + fcReal(s.r * scale(M)) + ")");
      case "torus": return add("TOROIDAL_SURFACE(''," + ax2(M, s.ax) + "," + fcReal(s.R * scale(M)) + "," + fcReal(s.r * scale(M)) + ")");
      case "extrusion": return add("SURFACE_OF_LINEAR_EXTRUSION(''," + curve(M, s.basis) + "," + add("VECTOR(''," + dir(D(M, s.d)) + ",1.)") + ")");
      case "revolution": return add("SURFACE_OF_REVOLUTION(''," + curve(M, s.basis) + "," + add("AXIS1_PLACEMENT(''," + pt(P(M, s.p)) + "," + dir(D(M, s.d)) + ")") + ")");
      case "bsurf": {
        const g = s.uper || s.vper ? unperSurf(s) : s;
        const cps = list(g.poles.map((row) => list(row.map((p) => pt(P(M, p))))));
        const flatW = [].concat(...g.weights);
        const tail = s.ud + "," + s.vd + "," + cps + ",.UNSPECIFIED.,.F.,.F.,.F.";
        const knots = list(g.umults) + "," + list(g.vmults) + "," + reals(g.uknots) + "," + reals(g.vknots) + ",.UNSPECIFIED.";
        if (!s.rational || flatW.every((w) => Math.abs(w - flatW[0]) < 1e-15)) return add("B_SPLINE_SURFACE_WITH_KNOTS(''," + tail + "," + knots + ")");
        return add("( BOUNDED_SURFACE() B_SPLINE_SURFACE(" + tail + ") B_SPLINE_SURFACE_WITH_KNOTS(" + knots + ") GEOMETRIC_REPRESENTATION_ITEM() RATIONAL_B_SPLINE_SURFACE(" +
          list(g.weights.map((row) => reals(row))) + ") REPRESENTATION_ITEM('') SURFACE() )");
      }
      case "rtrimmed": return surface(M, s.basis);
      case "offset": return add("OFFSET_SURFACE(''," + surface(M, s.basis) + "," + fcReal(s.off * scale(M)) + ",.F.)");
      default: throw new Error("STEP: can't write a " + s.type + " surface");
    }
  };

  // ---- topology
  const loc = (i) => brep.locations[i];
  // a transform as a key (rounded: the same place reached by different location chains, and -0 = 0)
  const mkey = (M) => M.map((r) => r.map((v) => String(Math.round(v * 1e9) / 1e9 || 0)).join(",")).join(";");
  const vertex = (ref, M) => {
    const s = brep.byRef(ref.ref), Mv = fcMul(M, loc(ref.loc));
    return once("v" + ref.ref + "|" + mkey(Mv), () => add("VERTEX_POINT(''," + pt(P(Mv, s.p)) + ")"));
  };
  const edge = (ref, M) => { // the EDGE_CURVE, shared by the faces either side
    const s = brep.byRef(ref.ref), Me = fcMul(M, loc(ref.loc));
    return once("e" + ref.ref + "|" + mkey(Me), () => {
      if (!s.curve) throw new Error("an edge has no 3D curve");
      const vf = s.sub.find((q) => q.ori === "+"), vr = s.sub.find((q) => q.ori === "-");
      if (!vf || !vr) throw new Error("an edge without both end vertices");
      const c = curve(fcMul(Me, loc(s.curveLoc)), brep.curves[s.curve], s.first);
      return add("EDGE_CURVE(''," + vertex(vf, Me) + "," + vertex(vr, Me) + "," + c + ",.T.)");
    });
  };
  // a loop's edges in the order their parameter curves join up on the face (OpenCascade doesn't need its
  // wires in order, STEP does: a torus's two seams, for one, can come round in any order)
  const uvEnds = (es, lo, fs) => {
    const reps = (es.pcurves || []).filter((r) => r.surf === fs.surface);
    const r = reps.find((q) => q.loc === fs.surfaceLoc) || reps[0];
    if (!r) return null;
    const c = brep.curves2d[r.pc2 && lo === "-" ? r.pc2 : r.pc1];
    const a = c && fcEval2d(c, r.first), b = c && fcEval2d(c, r.last);
    if (!a || !b) return null;
    return lo === "-" ? [b, a] : [a, b];
  };
  const near = (p, q) => Math.abs(p[0] - q[0]) <= 1e-6 * (1 + Math.abs(p[0])) && Math.abs(p[1] - q[1]) <= 1e-6 * (1 + Math.abs(p[1]));
  // chain items whose ends meet (meet(a, b): a's end is b's start), starting from the first; null if they don't
  const chain = (items, meet) => {
    const left = items.slice(1), out = [items[0]];
    while (left.length) {
      const last = out[out.length - 1];
      // where several could follow, not the same edge straight back (a seam, run the other way)
      const cand = left.map((it, i) => [it, i]).filter(([it]) => meet(last, it));
      if (!cand.length) return null;
      const pick = cand.find(([it]) => it.e.ref !== last.e.ref) || cand[0];
      out.push(left.splice(pick[1], 1)[0]);
    }
    return meet(out[out.length - 1], out[0]) ? out : null;
  };
  const inOrder = (items) => {
    if (items.length < 2) return items;
    const uvMeet = (a, b) => near(a.uv[1], b.uv[0]), vMeet = (a, b) => a.vk[1] === b.vk[0];
    const hasUV = items.every((it) => it.uv);
    const joined = (m) => items.every((it, i) => m(it, items[(i + 1) % items.length]));
    // their parameter curves when every edge has one on this face (planes often don't), else their vertices
    if (hasUV && joined(uvMeet)) return items;
    const byUV = hasUV && chain(items, uvMeet);
    if (byUV) return byUV;
    if (joined(vMeet)) return items;
    return chain(items, vMeet) || items;
  };
  const face = (ref, ori, M) => {
    const s = brep.byRef(ref.ref), Mf = fcMul(M, loc(ref.loc)), o = fcCompose(ori, ref.ori);
    const bounds = [];
    for (const w of s.sub) {
      const ws = brep.byRef(w.ref), Mw = fcMul(Mf, loc(w.loc));
      if (ws.kind !== "wire") continue;
      let items = [];
      for (const e of ws.sub) {
        const es = brep.byRef(e.ref), lo = fcCompose(w.ori, e.ori); // its way round the face as the face is defined
        if (lo !== "+" && lo !== "-") continue;
        // its start and end vertices (as the loop runs), keyed by shape and place
        const Me = fcMul(Mw, loc(e.loc)), vf = es.sub.find((q) => q.ori === "+"), vr = es.sub.find((q) => q.ori === "-");
        const vkey = (q) => (q ? q.ref + "|" + mkey(fcMul(Me, loc(q.loc))) : "?" + Math.random());
        const vk = lo === "+" ? [vkey(vf), vkey(vr)] : [vkey(vr), vkey(vf)];
        items.push({ e, es, lo, uv: uvEnds(es, lo, s), vk });
      }
      items = inOrder(items);
      if (o === "-") items.reverse(); // a reversed face: the loop runs the other way
      const oes = [];
      for (const it of items) {
        if (it.es.degenerated) continue;
        const eo = fcCompose(o, it.lo);
        oes.push(add("ORIENTED_EDGE('',*,*," + edge(it.e, Mw) + "," + (eo === "+" ? ".T." : ".F.") + ")"));
      }
      if (oes.length) bounds.push(add("FACE_BOUND(''," + add("EDGE_LOOP(''," + list(oes) + ")") + ",.T.)"));
      else { // a loop of only degenerated edges: the vertex where they meet (a cone's tip)
        const e0 = ws.sub.map((e) => brep.byRef(e.ref)).find((es) => es.kind === "edge");
        if (e0 && e0.sub.length) bounds.push(add("FACE_BOUND(''," + add("VERTEX_LOOP(''," + vertex(e0.sub[0], fcMul(Mw, loc(ws.sub[0].loc))) + ")") + ",.T.)"));
      }
    }
    const sf = brep.surfaces[s.surface], surf = surface(fcMul(Mf, loc(s.surfaceLoc)), sf);
    // a curved surface in a left-handed frame has its normal inward, STEP's always point out
    const flip = /^(cylinder|cone|sphere|torus)$/.test(sf.type) && leftHanded(sf.ax);
    return add("ADVANCED_FACE(''," + list(bounds) + "," + surf + "," + ((o === "+") !== flip ? ".T." : ".F.") + ")");
  };
  const shell = (ref, ori, M, closed) => {
    const s = brep.byRef(ref.ref), Ms = fcMul(M, loc(ref.loc)), o = fcCompose(ori, ref.ori);
    const faces = s.sub.filter((q) => brep.byRef(q.ref).kind === "face").map((q) => face(q, o, Ms));
    return add((closed ? "CLOSED_SHELL" : "OPEN_SHELL") + "(''," + list(faces) + ")");
  };

  const solids = [], skipped = [];
  const walk = (ref, ori, M) => {
    const s = brep.byRef(ref.ref), Ms = fcMul(M, loc(ref.loc)), o = fcCompose(ori, ref.ori);
    if (det(Ms) < 0) throw new Error("mirrored placements aren't supported yet");
    if (s.kind === "compound" || s.kind === "compsolid") { for (const q of s.sub) walk(q, o, Ms); return; }
    if (s.kind === "solid") {
      const shells = s.sub.filter((q) => brep.byRef(q.ref).kind === "shell");
      if (!shells.length) { skipped.push("an empty solid"); return; }
      const outer = shell(shells[0], o, Ms, true);
      if (shells.length === 1) solids.push(add("MANIFOLD_SOLID_BREP(''," + outer + ")"));
      else solids.push(add("BREP_WITH_VOIDS(''," + outer + "," + list(shells.slice(1).map((q) => add("ORIENTED_CLOSED_SHELL('',*," + shell(q, o, Ms, true) + ",.F.)"))) + ")"));
      return;
    }
    skipped.push("a loose " + s.kind);
  };
  if (brep.root) walk(brep.root, "+", place);

  // ---- the file: one product holding the solids, millimetres
  // product entities are numbered after the geometry
  const ctx = "#" + (ents.length + 1);
  const n0 = ents.length;
  const E = [
    "( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#" + (n0 + 5) + ")) GLOBAL_UNIT_ASSIGNED_CONTEXT((#" + (n0 + 2) + ",#" + (n0 + 3) + ",#" + (n0 + 4) + ")) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY') )",
    "( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )",
    "( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )",
    "( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )",
    "UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-07),#" + (n0 + 2) + ",'distance_accuracy_value','confusion accuracy')",
    "APPLICATION_CONTEXT('core data for automotive mechanical design processes')",
    "APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#" + (n0 + 6) + ")",
    "PRODUCT_CONTEXT('',#" + (n0 + 6) + ",'mechanical')",
    "PRODUCT(" + fcStr(name) + "," + fcStr(name) + ",'',(#" + (n0 + 8) + "))",
    "PRODUCT_DEFINITION_FORMATION('',''," + "#" + (n0 + 9) + ")",
    "PRODUCT_DEFINITION_CONTEXT('part definition',#" + (n0 + 6) + ",'design')",
    "PRODUCT_DEFINITION('design','',#" + (n0 + 10) + ",#" + (n0 + 11) + ")",
    "PRODUCT_DEFINITION_SHAPE('',''," + "#" + (n0 + 12) + ")",
    "AXIS2_PLACEMENT_3D('',#" + (n0 + 15) + ",#" + (n0 + 16) + ",#" + (n0 + 17) + ")",
    "CARTESIAN_POINT('',(0.,0.,0.))", "DIRECTION('',(0.,0.,1.))", "DIRECTION('',(1.,0.,0.))",
    "ADVANCED_BREP_SHAPE_REPRESENTATION(" + fcStr(name) + ",(#" + (n0 + 14) + (solids.length ? "," + solids.join(",") : "") + ")," + ctx + ")",
    "SHAPE_DEFINITION_REPRESENTATION(#" + (n0 + 13) + ",#" + (n0 + 18) + ")",
    "PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#" + (n0 + 9) + "))",
  ];
  const all = ents.concat(E);
  const stamp = new Date().toISOString().slice(0, 19);
  const text = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('FreeCAD file import'),'2;1');\nFILE_NAME(" + fcStr(name) + ",'" + stamp + "',(''),(''),'physcad-fcstd','FreeCAD','');\n" +
    "FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));\nENDSEC;\nDATA;\n" +
    all.map((s, i) => "#" + (i + 1) + " = " + s + ";").join("\n") + "\nENDSEC;\nEND-ISO-10303-21;\n";
  return { text, solids: solids.length, skipped };
}

