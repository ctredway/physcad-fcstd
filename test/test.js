// Tests: node test/test.js [more .FCStd files...]
// 1. B-spline sums (periodic to clamped) against FreeCAD's own numbers.
// 2. Every test file in test/fixtures (made by make_fixtures.py) converted to STEP, then FreeCAD reads each
//    STEP and compares its solids with the fixture's expected values: the right solids, placed right.
// 3. Any .FCStd files named on the command line (or in FCSTD_TEST_FILES, separated by ;): every visible
//    solid converted and compared with FreeCAD's shape from the same file.
const fs = require("fs"), path = require("path"), vm = require("vm"), cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const SRC = ["bspline.js", "brep.js", "step.js", "zip.js", "xml.js", "fcstd.js"];
const ctx = vm.createContext({ console, TextDecoder, Blob, Response, DecompressionStream, Uint8Array, DataView, Map, Set, Math, JSON, Date, Error, Number, String, Promise });
vm.runInContext(SRC.map((f) => fs.readFileSync(path.join(ROOT, "src", f), "utf8")).join("\n;\n") +
  "\n;this.fcConvert=fcConvert;this.fcUnperiodize=fcUnperiodize;this.fcDeBoor=fcDeBoor;this.fcFlat=fcFlat;this.fcReal=fcReal;", ctx);

const FREECAD = process.env.FREECADCMD || ["C:/Program Files/FreeCAD 1.1/bin/freecadcmd.exe", "C:/Program Files/FreeCAD 1.0/bin/freecadcmd.exe"].find((f) => fs.existsSync(f));
let fails = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log("FAIL " + msg); } };

// ---- 1. sums
{
  ok(ctx.fcReal(1) === "1." && ctx.fcReal(-0) === "0." && ctx.fcReal(1e-7) === "1.E-7" && ctx.fcReal(-2.5) === "-2.5" && ctx.fcReal(1.5e21) === "1.5E+21", "real numbers in STEP form");
  // FreeCAD: a periodic cubic through 5 points (knots, mults, poles) and its values
  const knots = [0, 10.198039027185569, 18.44425027842089, 27.663794735713775, 37.56328967232544, 43.96641390975829], mults = [2, 1, 1, 1, 1, 2];
  const poles = [[-2.5319798188557514, 1.7297232639316089, 0], [4.032598470881692, -2.754871637298971, 0], [10.479131254240551, 0.27411689135988765, 0], [14.450420274706129, 11.711992628138708, 0], [2.1375758299609293, 13.821879493333624, 0], [-6.1513746076374733, 5.6317593693315073, 0]];
  const want = [[0, 0, 0], [0.13, 0.153987536, -0.1032004], [0.5, 0.589684832, -0.373618042], [0.77, 0.905134033, -0.549559646], [1, 1.172126143, -0.685485751], [2.3, 2.6490568, -1.222697]];
  for (const from of [undefined, 0, 5.5, 30]) {
    const u = ctx.fcUnperiodize(3, knots, mults, poles, from), fl = ctx.fcFlat(u.knots, u.mults), T = knots[5];
    let err = 0;
    for (const w of want) { let x = w[0]; if (from !== undefined && x < from) x += T; const p = ctx.fcDeBoor(3, fl, u.poles, x); err = Math.max(err, Math.hypot(p[0] - w[1], p[1] - w[2])); }
    ok(err < 1e-6, "periodic B-spline from " + from + " matches FreeCAD (off by " + err + ")");
    ok(Math.abs(u.knots[0] - (from === undefined ? 0 : from)) < 1e-12 && u.mults[0] === 4 && u.mults[u.mults.length - 1] === 4, "clamped at both ends");
  }
}

(async () => {
  const outDir = path.join(__dirname, "out");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = [];
  const safe = (s) => s.replace(/[^A-Za-z0-9_.-]+/g, "_");
  const convert = async (file, wantFor) => {
    const dir = path.dirname(file), name = path.basename(file);
    const load = async (f) => new Uint8Array(fs.readFileSync(path.join(dir, f)));
    const t0 = Date.now();
    const r = await ctx.fcConvert(new Uint8Array(fs.readFileSync(file)), name, load);
    const keys = [];
    for (const p of r.parts) {
      const key = p.path.concat([p.label]).join("/");
      keys.push(key);
      const step = path.join(outDir, safe(name + "__" + key) + ".step");
      fs.writeFileSync(step, p.step);
      const m = { file: name, key, step };
      if (wantFor) { if (wantFor[key]) m.want = wantFor[key]; }
      else { m.fcstd = path.join(dir, p.doc); m.brp = p.brpFile; m.place = p.place; }
      if (wantFor && !wantFor[key]) ok(false, name + ": brought in " + key + ", which shouldn't be");
      else manifest.push(m);
    }
    for (const n of r.notes) console.log("  note " + name + ": " + n);
    return { keys, ms: Date.now() - t0 };
  };

  // ---- 2. fixtures
  const fx = path.join(__dirname, "fixtures"), expected = JSON.parse(fs.readFileSync(path.join(fx, "expected.json"), "utf8"));
  for (const [f, want] of Object.entries(expected)) {
    const { keys } = await convert(path.join(fx, f + ".FCStd"), want);
    for (const k of Object.keys(want)) ok(keys.includes(k), f + ": " + k + " wasn't brought in");
  }
  // ---- 3. real files
  const extra = process.argv.slice(2).concat((process.env.FCSTD_TEST_FILES || "").split(";").filter(Boolean));
  for (const f of extra) {
    const { keys, ms } = await convert(f, null);
    console.log("  " + path.basename(f) + ": " + keys.length + " solids in " + ms + " ms");
  }

  // ---- FreeCAD reads them all back
  if (!FREECAD) { console.log("FreeCAD not found: set FREECADCMD to freecadcmd to check the STEP files"); process.exit(1); }
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest));
  const res = cp.spawnSync(FREECAD, [path.join(__dirname, "check.py")], { encoding: "utf8", maxBuffer: 1 << 28 });
  const line = (res.stdout || "").split(/\r?\n/).find((l) => l.startsWith("RESULTS"));
  if (!line) { console.log(res.stdout, res.stderr); ok(false, "FreeCAD check didn't run"); }
  else for (const r of JSON.parse(line.slice(7))) {
    if (r.note) console.log("  note " + r.file + ": " + r.key + ": " + r.note);
    ok(r.bad.length === 0, r.file + ": " + r.key + ": " + r.bad.join("; "));
  }
  console.log((fails ? "FAILED " + fails : "ALL OK") + " (" + passes + " passed)");
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL " + e.stack); process.exit(1); });
