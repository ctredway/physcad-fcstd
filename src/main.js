// FreeCAD import's main script (a Worker): open a .FCStd, turn each visible solid into STEP, and import them
// into components laid out like the FreeCAD document (the file, then its App::Part containers and groups).

/** Base64 of bytes (in slices: String.fromCharCode takes only so many arguments). */
function fcBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A file's bytes from a folder the person picked for this plugin. */
async function fcReadIn(folder, file) {
  const sep = folder.includes("\\") ? "\\" : "/", path = folder.replace(/[\\/]+$/, "") + sep + fcBaseName(file);
  try { return await physcad.files.read(path, { as: "bytes" }); } catch (e) { throw new Error(path + ": " + (e.message || e)); }
}

/** The file part of a path (FreeCAD keeps links to other files as relative paths). */
function fcBaseName(p) { return String(p).split(/[\\/]/).pop(); }

/**
 * Import a FreeCAD document's visible solids. bytes, name: the .FCStd. Returns { file, imported: [{ label,
 * path, component }], notes }.
 */
async function fcImport(bytes, name, ctx, folder) {
  // a linked .FCStd: from the folder the file came from when there is one, else the person opens it
  // (each linked file once per import: fcConvert keeps the documents it has opened)
  const loadDoc = async (file) => {
    const want = fcBaseName(file);
    if (folder) {
      try { return await fcReadIn(folder, file); } catch (e) { /* not there: ask */ }
    }
    await physcad.ui.toast(physcad.tx("{0} links to {1}: open it so its parts come in too (Cancel leaves them out)", name, want), "info");
    const f = await physcad.files.open({ title: physcad.tx("Open {0} (linked from {1})", want, name), extensions: ["FCStd"], as: "bytes" });
    if (!f) throw new Error(physcad.tx("not opened"));
    if (f.name.toLowerCase() !== want.toLowerCase()) notesOut.push(physcad.tx("{0} was opened in place of {1}", f.name, want));
    return f.bytes;
  };
  const notesOut = [];

  if (ctx) await ctx.progress(null, physcad.tx("Reading {0}", name));
  const { parts, notes } = await fcConvert(bytes, name, loadDoc);
  notes.push(...notesOut);
  if (!parts.length) return { file: name, imported: [], notes };

  const doc = await physcad.model.document();
  const active = doc.activeComponent || "root";
  const comps = new Map(); // container path -> component id
  const compFor = async (path) => {
    const key = path.join("\u0000");
    if (comps.has(key)) return comps.get(key);
    const parent = path.length ? await compFor(path.slice(0, -1)) : active;
    const label = path.length ? path[path.length - 1] : name.replace(/\.fcstd$/i, "");
    const c = await physcad.commands.run("component.create", { name: label, parent, activate: false });
    comps.set(key, c.id);
    return c.id;
  };

  const imported = [];
  try {
    for (let i = 0; i < parts.length; i++) {
      if (ctx && ctx.cancelled) { notes.push(physcad.tx("cancelled after {0} of {1} solids", i, parts.length)); break; }
      const p = parts[i];
      if (ctx) await ctx.progress(i / parts.length, p.label);
      const comp = await compFor(p.path);
      await physcad.commands.run("component.activate", { id: comp });
      const data = fcBase64(new TextEncoder().encode(p.step));
      await physcad.commands.run("file.importStep", { data, fileName: p.label + ".step", component: p.label, move: false });
      imported.push({ label: p.label, path: p.path, component: comp });
    }
  } finally {
    await physcad.commands.run("component.activate", { id: active });
  }
  return { file: name, imported, notes };
}

physcad.commands.register({
  id: "importFcstd",
  title: "Import FreeCAD file",
  description: "Pick a FreeCAD .FCStd file and import its visible solids as bodies, each in a component named after it, inside components for the file and its App::Part containers, placed as in FreeCAD (App::Link placements included; links to other .FCStd files: the person opens each one). file: a .FCStd's name to read from folder (a folder picked for this plugin before; without folder, the person picks it), where its links are looked for first. data (base64) and name: that file. Returns (with folder when one was used) what was imported and notes on what was left out.",
  params: { type: "object", properties: { file: { type: "string" }, folder: { type: "string" }, data: { type: "string" }, name: { type: "string" } }, additionalProperties: false },
  async run(args, ctx) {
    args = args || {};
    let folder = null;
    if (args.file) {
      folder = args.folder || await physcad.files.pickFolder();
      if (!folder) return { cancelled: true };
    }
    const f = args.file ? { name: fcBaseName(args.file), bytes: await fcReadIn(folder, args.file) }
      : args.data ? { name: args.name || "Imported.FCStd", bytes: Uint8Array.from(atob(args.data), (c) => c.charCodeAt(0)) }
      : await physcad.files.open({ title: physcad.tx("Import FreeCAD file"), extensions: ["FCStd"], as: "bytes" });
    if (!f) return { cancelled: true };
    const r = await fcImport(f.bytes, f.name, ctx, folder);
    if (folder) r.folder = folder;
    const n = r.imported.length;
    if (!n) await physcad.ui.toast(physcad.tx("No visible solids in {0}", f.name) + (r.notes.length ? ": " + r.notes[0] : ""), "warning");
    else await physcad.ui.toast(physcad.tx("{0}: {1} solids imported", f.name, n) + (r.notes.length ? physcad.tx(" ({0} notes)", r.notes.length) : ""), r.notes.length ? "warning" : "success");
    return r;
  },
});

physcad.ui.addToolbarButton({ command: "importFcstd", tip: physcad.tx("Import FreeCAD file") });
