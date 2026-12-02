**FreeCAD Import: a plugin that opens FreeCAD .FCStd files in PhysCAD**

PhysCAD can't open FreeCAD projects on its own, so I made a plugin that does. Pick a `.FCStd` and every visible solid comes in as a body, right where it sits in FreeCAD, in components that follow the FreeCAD document.

**What it handles**
• PartDesign Bodies and Part workbench solids (fillets, chamfers, lofts, revolves, B-spline surfaces...)
• `App::Part` containers and group folders become nested components
• `App::Link`, including placements, scale, links to whole assemblies and nested links
• Links into other `.FCStd` files: it asks you to open each linked file
• FreeCAD doesn't need to be installed: the conversion runs inside the plugin

I've been loading my own FreeCAD projects with it (a multi-part paintball loader: printed cup, spindle, formed plates and the assemblies that tie them together) and they come in very well. Every part lands in the right place, and every body checks out as a valid solid.

**Not yet:** link arrays, shapes saved in binary BREP, mirrored parts, colours and materials. It tells you after the import if it skipped anything.

**Install**
1. Preferences > Labs > turn on Third-party plugins
2. Download `fcstd-import-0.1.0.physcadplugin` from https://github.com/ctredway/physcad-fcstd/releases/tag/v0.1.0
3. Open it in Preferences > Plugins, then click **Import FreeCAD file** on the toolbar

It's free and open source (MIT). If you have FreeCAD files that don't come in right, I'd love to hear about it: post here or open an issue on GitHub, ideally with the file (or a cut-down copy).
