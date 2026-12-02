// A small XML reader for FreeCAD's Document.xml: elements with attributes and children (text is dropped,
// FreeCAD keeps its values in attributes).

function fcXmlDecode(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) =>
    e === "amp" ? "&" : e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" :
    String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}

/** Parse XML into { name, attrs, children } (the document's root element). */
function fcXml(text) {
  const root = { name: "#doc", attrs: {}, children: [] };
  const stack = [root];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf("<", i);
    if (lt < 0) break;
    if (text.startsWith("<!--", lt)) { i = text.indexOf("-->", lt) + 3; continue; }
    if (text.startsWith("<![CDATA[", lt)) { i = text.indexOf("]]>", lt) + 3; continue; }
    if (text[lt + 1] === "?" || text[lt + 1] === "!") { i = text.indexOf(">", lt) + 1; continue; }
    if (text[lt + 1] === "/") { // closing tag
      const gt = text.indexOf(">", lt);
      const name = text.slice(lt + 2, gt).trim();
      while (stack.length > 1 && stack[stack.length - 1].name !== name) stack.pop();
      if (stack.length > 1) stack.pop();
      i = gt + 1;
      continue;
    }
    // opening tag: name, then attributes (quoted values may hold '>')
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(text[j])) j++;
    const el = { name: text.slice(lt + 1, j), attrs: {}, children: [] };
    let self = false;
    for (;;) {
      while (j < n && /\s/.test(text[j])) j++;
      if (text[j] === ">") { j++; break; }
      if (text[j] === "/" && text[j + 1] === ">") { self = true; j += 2; break; }
      let k = j;
      while (k < n && !/[\s=/>]/.test(text[k])) k++;
      const an = text.slice(j, k);
      while (k < n && /\s/.test(text[k])) k++;
      if (text[k] === "=") {
        k++;
        while (k < n && /\s/.test(text[k])) k++;
        const q = text[k];
        const end = text.indexOf(q, k + 1);
        el.attrs[an] = fcXmlDecode(text.slice(k + 1, end));
        j = end + 1;
      } else { el.attrs[an] = ""; j = k; }
      if (j >= n) break;
    }
    stack[stack.length - 1].children.push(el);
    if (!self) stack.push(el);
    i = j;
  }
  return root.children[0] || root;
}

/** Child elements named name. */
function fcKids(el, name) { return el ? el.children.filter((c) => c.name === name) : []; }
function fcKid(el, name) { return el ? el.children.find((c) => c.name === name) : undefined; }
