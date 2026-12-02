// Reading a FreeCAD document: its objects and properties from Document.xml, which ones are visible solids,
// and where each sits (App::Part containers, App::Link placements, links into other .FCStd files).

/** Open a .FCStd from its bytes: { name, entries, objects: Map name -> object, bytes }. */
async function fcOpenDoc(bytes, name) {
  bytes = fcBytes(bytes);
  const entries = fcZipEntries(bytes);
  const xmlText = await fcZipText(bytes, entries, "Document.xml");
  if (xmlText === null) throw new Error(name + " has no Document.xml: is it a FreeCAD file?");
  const root = fcXml(xmlText);
  const objects = new Map();
  for (const o of fcKids(fcKid(root, "Objects"), "Object")) objects.set(o.attrs.name, { name: o.attrs.name, type: o.attrs.type, props: new Map() });
  for (const od of fcKids(fcKid(root, "ObjectData"), "Object")) {
    const ob = objects.get(od.attrs.name);
    if (!ob) continue;
    for (const pr of fcKids(fcKid(od, "Properties"), "Property")) ob.props.set(pr.attrs.name, pr);
  }
  // visibility: Document.xml has it (FreeCAD 0.19 on); older files keep it only in GuiDocument.xml
  const gui = await fcZipText(bytes, entries, "GuiDocument.xml");
  const guiVis = new Map();
  if (gui) {
    const g = fcXml(gui);
    for (const vp of fcKids(fcKid(g, "ViewProviderData"), "ViewProvider")) {
      const pr = fcKids(fcKid(vp, "Properties"), "Property").find((p) => p.attrs.name === "Visibility");
      const b = pr && fcKid(pr, "Bool");
      if (b) guiVis.set(vp.attrs.name, b.attrs.value === "true");
    }
  }
  return { name, bytes, entries, objects, guiVis };
}

// ---- property values
function fcProp(ob, name) { return ob.props.get(name); }
function fcPropKid(ob, name, kid) { const p = fcProp(ob, name); return p && fcKid(p, kid); }
function fcLabel(ob) { const s = fcPropKid(ob, "Label", "String"); return s ? s.attrs.value : ob.name; }
function fcVisible(doc, ob) {
  const b = fcPropKid(ob, "Visibility", "Bool");
  if (b) return b.attrs.value === "true";
  return doc.guiVis.has(ob.name) ? doc.guiVis.get(ob.name) : true;
}
function fcBool(ob, name, dflt) { const b = fcPropKid(ob, name, "Bool"); return b ? b.attrs.value === "true" : dflt; }
function fcInt(ob, name) { const b = fcPropKid(ob, name, "Integer"); return b ? Number(b.attrs.value) : 0; }
function fcLinks(ob, name) { const l = fcPropKid(ob, name, "LinkList"); return l ? fcKids(l, "Link").map((k) => k.attrs.value) : []; }
function fcShapeFile(ob) { const p = fcPropKid(ob, "Shape", "Part"); return p ? p.attrs.file : null; }

/** A FreeCAD placement as a transform. */
function fcPlacement(ob, name) {
  const p = fcPropKid(ob, name || "Placement", "PropertyPlacement");
  if (!p) return FC_ID;
  const a = (k) => Number(p.attrs[k] || 0);
  const x = a("Q0"), y = a("Q1"), z = a("Q2"), w = p.attrs.Q3 === undefined ? 1 : a("Q3");
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), a("Px")],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), a("Py")],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), a("Pz")],
  ];
}
function fcScale(ob) {
  const v = fcPropKid(ob, "ScaleVector", "PropertyVector");
  if (!v) return FC_ID;
  const s = [Number(v.attrs.valueX), Number(v.attrs.valueY), Number(v.attrs.valueZ)];
  return [[s[0], 0, 0, 0], [0, s[1], 0, 0], [0, 0, s[2], 0]];
}
/** What a link points at: { file ("" = this document), name }. */
function fcLinkTarget(ob) {
  const p = fcProp(ob, "LinkedObject");
  if (!p) return null;
  const x = fcKid(p, "XLink") || fcKid(p, "Link");
  if (!x || !(x.attrs.name || x.attrs.value)) return null;
  return { file: x.attrs.file || "", name: x.attrs.name || x.attrs.value };
}

const FC_SKIP = /^(Sketcher::|App::(Origin|Line|Plane|Point|Placement|TextDocument|FeaturePython$)|PartDesign::(Plane|Line|Point|CoordinateSystem|ShapeBinder|SubShapeBinder)|Spreadsheet::|Assembly::(JointGroup|ViewGroup|BomGroup|SimulationGroup)|TechDraw::|Spreadsheet|Image::|Mesh::|Points::)/;
const FC_CONTAINERS = /^(App::Part|Assembly::AssemblyObject)$/;

/**
 * The visible solids of a document, each { label, path (container labels), place (transform), doc, file (the
 * shape's .brp in doc), from (object name) }, plus notes about what was left out.
 * loadDoc(fileName) -> Promise<doc> opens a linked .FCStd (or throws).
 */
async function fcVisibleSolids(doc, loadDoc) {
  const out = [], notes = [];
  const kids = (d, ob) => fcLinks(ob, "Group").map((n) => d.objects.get(n)).filter(Boolean);
  const top = (d) => {
    const child = new Set();
    for (const ob of d.objects.values()) {
      for (const n of fcLinks(ob, "Group")) child.add(n);
      for (const n of fcLinks(ob, "OriginFeatures")) child.add(n);
      const o = fcProp(ob, "Origin"); const l = o && fcKid(o, "Link"); if (l) child.add(l.attrs.value);
    }
    return [...d.objects.values()].filter((ob) => !child.has(ob.name));
  };

  const visit = async (d, ob, M, path, forced, depth, as) => {
    if (depth > 30) { notes.push("links nested too deep at " + fcLabel(ob)); return; }
    if (!forced && !fcVisible(d, ob)) return;
    const t = ob.type || "";
    if (FC_SKIP.test(t)) return;
    if (FC_CONTAINERS.test(t)) {
      const M2 = fcMul(M, fcPlacement(ob));
      for (const c of kids(d, ob)) await visit(d, c, M2, path.concat([as || fcLabel(ob)]), false, depth + 1);
      return;
    }
    if (t === "App::DocumentObjectGroup" || t === "App::DocumentObjectGroupPython") {
      for (const c of kids(d, ob)) await visit(d, c, M, path.concat([fcLabel(ob)]), false, depth + 1);
      return;
    }
    if (t === "App::Link" || t === "App::LinkPython" || t === "App::LinkElement") {
      if (fcInt(ob, "ElementCount") > 0) { notes.push(fcLabel(ob) + ": link arrays aren't imported yet"); return; }
      const tg = fcLinkTarget(ob);
      if (!tg) { notes.push(fcLabel(ob) + ": a link to nothing"); return; }
      let td = d;
      if (tg.file) {
        try { td = await loadDoc(tg.file); } catch (e) { notes.push(fcLabel(ob) + ": couldn't open the linked file " + tg.file + " (" + e.message + ")"); return; }
      }
      const target = td.objects.get(tg.name);
      if (!target) { notes.push(fcLabel(ob) + ": its target " + tg.name + " isn't in " + (tg.file || "this file")); return; }
      // the link's placement (and scale) stands in for the target's own, unless LinkTransform is on
      let L = fcMul(fcMul(M, fcPlacement(ob)), fcScale(ob));
      if (!fcBool(ob, "LinkTransform", false)) L = fcMul(L, fcInv(fcPlacement(target)));
      await visit(td, target, L, path, true, depth + 1, as || fcLabel(ob)); // named after the link
      return;
    }
    const file = fcShapeFile(ob);
    if (!file) return; // nothing to show (a plain group, an annotation)
    out.push({ label: as || fcLabel(ob), path, place: M, doc: d, file, from: ob.name });
  };
  for (const ob of top(doc)) await visit(doc, ob, FC_ID, [], false, 0);
  return { solids: out, notes };
}

/**
 * STEP text for each visible solid of a .FCStd: [{ label, path, step, solids }], notes.
 * loadDoc as for fcVisibleSolids.
 */
async function fcConvert(bytes, name, loadDoc) {
  const doc = await fcOpenDoc(bytes, name);
  const docs = new Map([[name, doc]]);
  const load = async (file) => {
    if (!docs.has(file)) docs.set(file, await fcOpenDoc(await loadDoc(file), file));
    return docs.get(file);
  };
  const { solids, notes } = await fcVisibleSolids(doc, load);
  const parts = [];
  for (const s of solids) {
    if (/\.bin$/i.test(s.file)) { notes.push(s.label + ": its shape is stored in binary BREP, which isn't read yet"); continue; }
    const text = await fcZipText(s.doc.bytes, s.doc.entries, s.file);
    if (!text || !text.trim()) continue;
    let r;
    try { r = fcStep(fcParseBrep(text), s.place, s.label); } catch (e) { notes.push(s.label + ": " + e.message); continue; }
    if (!r.solids) { if (r.skipped.length) notes.push(s.label + ": not a solid (" + [...new Set(r.skipped)].join(", ") + ")"); continue; }
    parts.push({ label: s.label, path: s.path, step: r.text, solids: r.solids, from: s.from, doc: s.doc.name, brpFile: s.file, place: s.place });
  }
  return { parts, notes };
}
