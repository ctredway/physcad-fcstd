# Run by test/test.js with freecadcmd: reads test/out/manifest.json, opens each STEP file the plugin wrote,
# and compares its solids with what FreeCAD itself has (the fixture's expected values, or the .brp shape
# straight from the .FCStd moved by the same placement). Prints one JSON line: RESULTS [...]
import FreeCAD as App, Part, MeshPart, json, os, zipfile

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in dir() else os.path.join(os.getcwd(), "test")
man = json.load(open(os.path.join(HERE, "out", "manifest.json")))

def facts(shape, mesh=False):
    b = shape.optimalBoundingBox(False, False)
    f = {"volume": shape.Volume, "area": shape.Area, "bbox": [b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax], "solids": len(shape.Solids)}
    if mesh:  # real models: OpenCascade's B-rep sums drift on approximated fillet and intersection curves, a fine mesh doesn't
        m = MeshPart.meshFromShape(Shape=shape, LinearDeflection=0.01, AngularDeflection=0.1)
        f["brep"] = [f["volume"], f["area"]]
        f["volume"], f["area"] = m.Volume, m.Area
        f["loose"] = max([e.Tolerance for e in shape.Edges] + [0])
    return f

LOOSE = 1e-3  # mm: a source whose edges miss their faces by more than this can't be measured for volume

def compare(got, want, tol):
    bad = strict(got, want, tol)
    if not bad or want.get("loose", 0) <= LOOSE: return bad
    return loose(got, want)

def loose(got, want):
    # FreeCAD's own volumes of such a shape disagree with each other (B-rep, mesh, mesh at other sizes):
    # check the surfaces instead, area (B-rep, face by face sums) and bounding box to the source's tolerance
    bad = []
    if got["solids"] != want["solids"]: bad.append("solids %d, want %d" % (got["solids"], want["solids"]))
    if abs(got["brep"][1] - want["brep"][1]) > 1e-3 * want["brep"][1]: bad.append("area %.9g, want %.9g (loose source)" % (got["brep"][1], want["brep"][1]))
    if any(abs(a - b) > want["loose"] + 1e-5 * max(1.0, abs(b)) for a, b in zip(got["bbox"], want["bbox"])): bad.append("bbox %s, want %s" % ([round(v, 4) for v in got["bbox"]], [round(v, 4) for v in want["bbox"]]))
    return bad

def strict(got, want, tol):
    bad = []
    if got["solids"] != want["solids"]: bad.append("solids %d, want %d" % (got["solids"], want["solids"]))
    if "brep" in got: tol_note = " (B-rep: %.9g vs %.9g)" % (got["brep"][0], want["brep"][0])
    else: tol_note = ""
    for k in ("volume", "area"):
        if abs(got[k] - want[k]) > tol * max(1.0, abs(want[k])): bad.append("%s %.9g, want %.9g" % (k, got[k], want[k]))
    # exact bounding boxes (OpenCascade's quick ones are loose on curved faces)
    if any(abs(a - b) > (1e-5 if "brep" in got else 1e-6) * max(1.0, abs(b)) for a, b in zip(got["bbox"], want["bbox"])): bad.append("bbox %s, want %s" % ([round(v, 4) for v in got["bbox"]], [round(v, 4) for v in want["bbox"]]))
    return [b + tol_note if b.startswith("volume") else b for b in bad]

results = []
for m in man:
    r = {"key": m["key"], "file": m["file"]}
    try:
        s = Part.Shape(); s.read(m["step"])
        sol = Part.makeCompound(s.Solids) if s.Solids else s
        r["valid"] = all(x.isValid() for x in s.Solids) and len(s.Solids) > 0
        real = "want" not in m
        got = facts(sol, real)
        if "want" in m:
            want = m["want"]
        else:  # the .brp from the .FCStd, moved as the plugin moved it
            t = zipfile.ZipFile(m["fcstd"]).read(m["brp"]).decode()
            b = Part.Shape(); b.importBrepFromString(t)
            M = m["place"]
            mat = App.Matrix(M[0][0], M[0][1], M[0][2], M[0][3], M[1][0], M[1][1], M[1][2], M[1][3], M[2][0], M[2][1], M[2][2], M[2][3], 0, 0, 0, 1)
            b = b.transformGeometry(mat) if abs(mat.determinant() - 1) > 1e-9 else (b.transformShape(mat) or b)
            want = facts(Part.makeCompound(b.Solids), True)
        r["bad"] = compare(got, want, 1e-4 if real else 1e-7) + ([] if r["valid"] else ["not a valid solid in FreeCAD"])
        r["got"] = got
        if want.get("loose", 0) > LOOSE and strict(got, want, 1e-4): r["note"] = "loose source (edges off their faces by up to %.3g mm): checked area and bounding box, not volume" % want["loose"]
    except Exception as e:
        r["bad"] = ["FreeCAD couldn't read it: %s" % e]
    results.append(r)
print("RESULTS" + json.dumps(results))
