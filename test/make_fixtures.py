# Builds the test .FCStd files with FreeCAD (run with freecadcmd) and writes, for each, the solids the
# plugin should bring in: label -> volume, area, bounding box and solid count, as FreeCAD places them.
#   freecadcmd test/make_fixtures.py   (writes test/fixtures/*.FCStd and test/fixtures/expected.json)
import FreeCAD as App, Part, Sketcher, json, math, os
from FreeCAD import Vector as V, Placement as Pl, Rotation as R

HERE = os.path.dirname(os.path.abspath(__file__)) if "__file__" in dir() else os.path.join(os.getcwd(), "test")
OUT = os.path.join(HERE, "fixtures")
os.makedirs(OUT, exist_ok=True)
expected = {}

def facts(shape):
    b = shape.optimalBoundingBox(False, False)
    return {"volume": shape.Volume, "area": shape.Area, "bbox": [b.XMin, b.YMin, b.ZMin, b.XMax, b.YMax, b.ZMax], "solids": len(shape.Solids)}

def world(o):
    # o's shape where FreeCAD shows it: its own placement (or a link's), then its containers'
    s = Part.getShape(o, "", needSubElement=False, transform=True)
    g = o.getParentGeoFeatureGroup()
    if g is not None:
        s = s.copy(); s.Placement = g.getGlobalPlacement().multiply(s.Placement)
    return s

def save(doc, name, visible):
    # visible: {key: object}, key = the containers' labels and the solid's, joined with "/"
    doc.recompute()
    for o in doc.Objects:
        if o.isValid() is False: raise RuntimeError(name + ": " + o.Label + " failed")
    doc.saveAs(os.path.join(OUT, name + ".FCStd"))
    expected[name] = {k: facts(world(o)) for k, o in visible.items()}

# ---- 1. Part primitives and features, some placed, some hidden
d = App.newDocument("prims")
box = d.addObject("Part::Box", "Box"); box.Length, box.Width, box.Height = 20, 12, 8
box.Placement = Pl(V(5, 6, 7), R(V(1, 1, 0.3), 37))
cyl = d.addObject("Part::Cylinder", "Cylinder"); cyl.Radius, cyl.Height = 4, 15; cyl.Placement = Pl(V(-30, 0, 0), R(V(0, 1, 0), 90))
sph = d.addObject("Part::Sphere", "Sphere"); sph.Radius = 6; sph.Placement.Base = V(0, 40, 0)
con = d.addObject("Part::Cone", "ConeDown"); con.Radius1, con.Radius2, con.Height = 6, 2, 9; con.Placement.Base = V(30, 0, 0)
cup = d.addObject("Part::Cone", "ConeUp"); cup.Radius1, cup.Radius2, cup.Height = 2, 7, 9; cup.Placement.Base = V(45, 0, 0)
tip = d.addObject("Part::Cone", "ConePoint"); tip.Radius1, tip.Radius2, tip.Height = 5, 0, 9; tip.Placement.Base = V(60, 0, 0)
tor = d.addObject("Part::Torus", "Torus"); tor.Radius1, tor.Radius2 = 10, 3; tor.Placement = Pl(V(0, -40, 5), R(V(1, 0, 0), 20))
b2 = d.addObject("Part::Box", "FilletBase"); b2.Length = b2.Width = b2.Height = 10; b2.Placement.Base = V(0, 70, 0)
fil = d.addObject("Part::Fillet", "Fillet"); fil.Base = b2; fil.Edges = [(i, 2.0, 2.0) for i in range(1, 13)]
b2.Visibility = False
b3 = d.addObject("Part::Box", "ChamferBase"); b3.Length = b3.Width = b3.Height = 10; b3.Placement.Base = V(20, 70, 0)
cha = d.addObject("Part::Chamfer", "Chamfer"); cha.Base = b3; cha.Edges = [(1, 1.5, 1.5), (2, 1.5, 1.5)]
b3.Visibility = False
ell = d.addObject("Part::Ellipse", "Ell"); ell.MajorRadius, ell.MinorRadius = 7, 3
ext = d.addObject("Part::Extrusion", "EllipseBar"); ext.Base = ell; ext.Dir = V(1, 2, 10); ext.LengthFwd = 12; ext.Solid = True; ext.DirMode = "Custom"
ell.Visibility = False
cut_a = d.addObject("Part::Box", "CutA"); cut_a.Length = cut_a.Width = 14; cut_a.Height = 6; cut_a.Placement.Base = V(-40, 40, 0)
cut_b = d.addObject("Part::Cylinder", "CutB"); cut_b.Radius = 4; cut_b.Height = 10; cut_b.Placement.Base = V(-33, 47, -2)
cut = d.addObject("Part::Cut", "BoxMinusCyl"); cut.Base, cut.Tool = cut_a, cut_b
cut_a.Visibility = cut_b.Visibility = False
# a vase: B-spline profile revolved (surface of revolution), and a loft (B-spline surfaces)
bs = Part.BSplineCurve(); bs.interpolate([V(5, 0, 0), V(8, 0, 6), V(4, 0, 12), V(6, 0, 18)])
prof = Part.Wire([Part.LineSegment(V(0, 0, 0), V(5, 0, 0)).toShape(), bs.toShape(), Part.LineSegment(V(6, 0, 18), V(0, 0, 18)).toShape(), Part.LineSegment(V(0, 0, 18), V(0, 0, 0)).toShape()])
vase = d.addObject("Part::Feature", "Vase"); vase.Shape = Part.Face(prof).revolve(V(0, 0, 0), V(0, 0, 1), 360); vase.Placement.Base = V(-60, -40, 0)
c1 = Part.Wire(Part.Circle(V(0, 0, 0), V(0, 0, 1), 6).toShape())
e2w = Part.Wire(Part.Circle(V(1, 0, 10), V(0, 0.2, 1), 8).toShape())
c3 = Part.Wire(Part.Circle(V(2, 1, 20), V(0.1, 0, 1), 4).toShape())
loft = d.addObject("Part::Feature", "Loft"); loft.Shape = Part.makeLoft([c1, e2w, c3], True, False); loft.Placement.Base = V(80, 40, 0)
hid = d.addObject("Part::Box", "HiddenBox"); hid.Visibility = False
save(d, "prims", {o.Label: o for o in [box, cyl, sph, con, cup, tip, tor, fil, cha, ext, cut, vase, loft]})

# ---- 2. PartDesign: a placed Body with a periodic B-spline pad, a pocket, a revolution and fillets
d = App.newDocument("partdesign")
body = d.addObject("PartDesign::Body", "Body"); body.Placement = Pl(V(10, -5, 3), R(V(0, 0, 1), 25))
sk = body.newObject("Sketcher::SketchObject", "Outline"); sk.AttachmentSupport = (d.getObject("XY_Plane"), [""]); sk.MapMode = "FlatFace"
n = 7
poles = [V(20 * math.cos(2 * math.pi * i / n) * (1 + 0.25 * (i % 2)), 14 * math.sin(2 * math.pi * i / n), 0) for i in range(n)]
pb = Part.BSplineCurve(); pb.buildFromPolesMultsKnots(poles, [1] * (n + 1), [i / n for i in range(n + 1)], True, 3)
sk.addGeometry(pb, False)
pad = body.newObject("PartDesign::Pad", "Pad"); pad.Profile = sk; pad.Length = 8
sk2 = body.newObject("Sketcher::SketchObject", "Hole"); sk2.AttachmentSupport = (pad, ["Face2"]) if False else (d.getObject("XY_Plane"), [""]); sk2.MapMode = "FlatFace"
sk2.AttachmentOffset = Pl(V(0, 0, 8), R())
sk2.addGeometry(Part.Circle(V(3, 2, 0), V(0, 0, 1), 4), False)
poc = body.newObject("PartDesign::Pocket", "Pocket"); poc.Profile = sk2; poc.Length = 5
sk3 = body.newObject("Sketcher::SketchObject", "Ring"); sk3.AttachmentSupport = (d.getObject("XZ_Plane"), [""]); sk3.MapMode = "FlatFace"
sk3.addGeometry(Part.LineSegment(V(22, 0, 0), V(26, 0, 0)), False); sk3.addGeometry(Part.LineSegment(V(26, 0, 0), V(26, 6, 0)), False)
sk3.addGeometry(Part.LineSegment(V(26, 6, 0), V(22, 6, 0)), False); sk3.addGeometry(Part.LineSegment(V(22, 6, 0), V(22, 0, 0)), False)
rev = body.newObject("PartDesign::Revolution", "Revolution"); rev.Profile = sk3; rev.ReferenceAxis = (d.getObject("Z_Axis"), [""]); rev.Angle = 360
d.recompute()
fe = body.newObject("PartDesign::Fillet", "Fillet"); fe.Base = (rev, [e for e in ["Edge%d" % (i + 1) for i in range(len(rev.Shape.Edges))] if abs(rev.Shape.getElement(e).BoundBox.ZMax - 6) < 1e-6 and rev.Shape.getElement(e).Curve.TypeId == "Part::GeomCircle"][:2]); fe.Radius = 0.8
body.Tip = fe
other = d.addObject("PartDesign::Body", "HiddenBody"); ob = other.newObject("PartDesign::AdditiveBox", "B"); other.Visibility = False
save(d, "partdesign", {"Body": body})

# ---- 3. Assembly: App::Part containers (nested, placed), links in the file with placements and scale, a folder
d = App.newDocument("assembly")
src = d.addObject("PartDesign::Body", "Bracket")
bx = src.newObject("PartDesign::AdditiveBox", "Block"); bx.Length, bx.Width, bx.Height = 30, 10, 5
cy = src.newObject("PartDesign::SubtractiveCylinder", "Bore"); cy.Radius = 3; cy.Height = 5; cy.Placement.Base = V(8, 5, 0)
src.Placement = Pl(V(0, 0, 0), R(V(0, 0, 1), 10))
src.Visibility = False
asm = d.addObject("App::Part", "Assembly"); asm.Placement = Pl(V(100, 0, 0), R(V(0, 0, 1), 90))
sub = d.addObject("App::Part", "SubAssembly"); sub.Placement = Pl(V(0, 50, 0), R(V(1, 0, 0), 30)); asm.addObject(sub)
plate = d.addObject("Part::Box", "Plate"); plate.Length, plate.Width, plate.Height = 40, 40, 2; plate.Placement.Base = V(-5, -5, -2); asm.addObject(plate)
pin = d.addObject("Part::Cylinder", "Pin"); pin.Radius, pin.Height = 2, 12; pin.Placement.Base = V(3, 4, 0); sub.addObject(pin)
l1 = d.addObject("App::Link", "BracketA"); l1.LinkedObject = src; l1.Placement = Pl(V(0, 0, 10), R(V(0, 0, 1), 45)); asm.addObject(l1)
l2 = d.addObject("App::Link", "BracketB"); l2.LinkedObject = src; l2.Placement = Pl(V(-50, 20, 0), R(V(0, 1, 0), 15))
l3 = d.addObject("App::Link", "BracketKeep"); l3.LinkedObject = src; l3.LinkTransform = True; l3.Placement = Pl(V(0, -30, 0), R())
l4 = d.addObject("App::Link", "BracketBig"); l4.LinkedObject = src; l4.Placement = Pl(V(0, -80, 0), R()); l4.ScaleVector = V(2, 2, 2)
l5 = d.addObject("App::Link", "SubCopy"); l5.LinkedObject = sub; l5.Placement = Pl(V(-80, -80, 0), R(V(0, 0, 1), 60))
fold = d.addObject("App::DocumentObjectGroup", "Folder")
fb = d.addObject("Part::Box", "FolderBox"); fb.Placement.Base = V(0, 0, -40); fold.addObject(fb)
save(d, "assembly", {"Assembly/Plate": plate, "Assembly/SubAssembly/Pin": pin, "Assembly/BracketA": l1, "BracketB": l2, "BracketKeep": l3, "BracketBig": l4, "Folder/FolderBox": fb,
                     "SubCopy/Pin": l5})  # a link to a container brings in what's in it (here Pin), placed by the link

# ---- 4. Links into another file (prims.FCStd in the same folder)
App.closeDocument("assembly")
p = App.openDocument(os.path.join(OUT, "prims.FCStd"))
d = App.newDocument("external"); d.saveAs(os.path.join(OUT, "external.FCStd"))  # a link to another file needs its owner saved first
x1 = d.addObject("App::Link", "ExtTorus"); x1.LinkedObject = p.getObject("Torus"); x1.Placement = Pl(V(0, 0, 50), R(V(0, 0, 1), 90))
x2 = d.addObject("App::Link", "ExtVase"); x2.LinkedObject = p.getObject("Vase"); x2.Placement = Pl(V(10, 10, 10), R())
save(d, "external", {"ExtTorus": x1, "ExtVase": x2})

for f in os.listdir(OUT):
    if f.endswith(".FCBak"): os.remove(os.path.join(OUT, f))
json.dump(expected, open(os.path.join(OUT, "expected.json"), "w"), indent=1)
print("FIXTURES OK", {k: len(v) for k, v in expected.items()})
