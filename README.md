# FreeCAD Import for PhysCAD

A [PhysCAD](https://physcad.io) plugin that opens FreeCAD `.FCStd` files. Every visible solid comes in as a body, placed where it is in FreeCAD, in components that follow the FreeCAD document:

- a component for the file, then one for each `App::Part` (and Assembly) container and each group folder
- each solid in a component named after it (a link is named after the link)
- `App::Link` placements, scale and "Link Transform", links to whole containers, nested links
- links into other `.FCStd` files: the plugin asks you to open each linked file (Cancel leaves its parts out)

It reads the shapes FreeCAD saved in the file and turns each into STEP in the plugin itself (plain JavaScript, no FreeCAD needed), then PhysCAD's own STEP import brings it in.

## Install

1. In PhysCAD: Preferences > Labs > turn on Third-party plugins.
2. Download `fcstd-import-<version>.physcadplugin` from the releases and open it in Preferences > Plugins.
3. Click **Import FreeCAD file** on the toolbar (or find it in the command palette) and pick a `.FCStd`.

## What it brings in

Visible solids only: hidden objects, sketches, datum planes and lines, spreadsheets and TechDraw pages stay out. For a PartDesign Body that is its finished shape (its features are hidden). Hide something in FreeCAD and save to leave it out.

Not yet:
- link arrays (`ElementCount` > 0), noted after the import
- shapes FreeCAD stored in binary BREP (`.bin`, an option in FreeCAD's preferences), noted
- mirrored placements, noted
- colours and materials
- loose faces, shells and wires (only solids)

The imported bodies are plain STEP imports: they are not linked back to the FreeCAD file and have no FreeCAD history.

## For the AI

The command `importFcstd` also takes `file` (a `.FCStd` name) and `folder` (a folder picked for the plugin), or `data` (the file as base64) and `name`.

## Development

```
src/            the converter: bspline.js, brep.js (OpenCascade's text BREP), step.js (STEP AP214 writer),
                zip.js, xml.js, fcstd.js (the FreeCAD document), main.js (the PhysCAD command)
node tools/bundle.js     write main.js from src/
node test/test.js        tests (needs FreeCAD 1.x for freecadcmd)
node tools/package.js    dist/fcstd-import-<version>.physcadplugin
```

`test/test.js` converts the fixtures in `test/fixtures` (made by `test/make_fixtures.py` in freecadcmd) and checks every STEP file in FreeCAD: volume, area, exact bounding box and validity against FreeCAD's own numbers. Pass more `.FCStd` files on the command line (or in `FCSTD_TEST_FILES`, separated by `;`) to check them against the shapes saved in them, compared by fine mesh. A source whose edges miss their faces by more than 0.001 mm (FreeCAD can save such shapes, and then its own volumes disagree) is checked by area and bounding box instead, with a note.

In PhysCAD, load the folder with Preferences > Plugins > Developer: load from folder.

## License

MIT
