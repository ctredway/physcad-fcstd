// Reading a .FCStd file, which is a zip: the central directory, then each entry inflated on demand.

/** Bytes as a Uint8Array over an ArrayBuffer, whatever form they came in (typed array, ArrayBuffer, plain array, base64). */
function fcBytes(b) {
  if (b instanceof Uint8Array && b.buffer instanceof ArrayBuffer) return b;
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (typeof b === "string") return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  if (b && ArrayBuffer.isView(b)) return Uint8Array.from(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
  if (b && b.type === "Buffer" && Array.isArray(b.data)) return Uint8Array.from(b.data);
  if (b && typeof b.length === "number") return Uint8Array.from(b);
  if (b && typeof b === "object") return Uint8Array.from(Object.keys(b).sort((x, y) => x - y).map((k) => b[k]));
  throw new Error("couldn't read the file's bytes (" + Object.prototype.toString.call(b) + ")");
}

/** Entries of a zip: Map name -> { method, size, csize, offset }. */
function fcZipEntries(bytes) {
  bytes = fcBytes(bytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file (a .FCStd file is one)");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("zip: broken central directory");
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), size = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, size, csize, offset });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

/** An entry's bytes (stored or deflated). */
async function fcZipRead(bytes, entry) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const o = entry.offset;
  if (dv.getUint32(o, true) !== 0x04034b50) throw new Error("zip: broken entry");
  const start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
  const data = bytes.subarray(start, start + entry.csize);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error("zip: compression method " + entry.method + " isn't supported");
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** An entry as text, or null when the zip hasn't got it. */
async function fcZipText(bytes, entries, name) {
  const e = entries.get(name);
  if (!e) return null;
  return new TextDecoder().decode(await fcZipRead(bytes, e));
}
