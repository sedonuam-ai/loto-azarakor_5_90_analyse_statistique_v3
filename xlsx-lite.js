/* xlsx-lite.js — lecteur .xlsx minimal, sans dépendance, fonctionne hors ligne.
   Lit : classeur (.xlsx) = archive ZIP de fichiers XML. Fournit XlsxLite.read(arrayBuffer) -> {sheets:[{name,rows:[{r,cells:[]}]}]}.
   Décompression : DecompressionStream('deflate-raw') si disponible, sinon inflate JavaScript intégré. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.XlsxLite = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- inflate (RFC 1951), d'après l'algorithme « puff » ---------- */
  var LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  var LEXT  = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  var DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  var DEXT  = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  var CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

  function huff(lengths) {
    var count = new Uint16Array(16), symbol = new Uint16Array(lengths.length), offs = new Uint16Array(16), i;
    for (i = 0; i < lengths.length; i++) count[lengths[i]]++;
    for (i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    for (i = 0; i < lengths.length; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
    return { count: count, symbol: symbol };
  }

  function inflateRaw(src, outSize) {
    var out = new Uint8Array(outSize), op = 0, pos = 0, bitbuf = 0, bitcnt = 0;
    function bits(n) {
      var v = bitbuf;
      while (bitcnt < n) {
        if (pos >= src.length) throw new Error("Archive tronquée");
        v |= src[pos++] << bitcnt; bitcnt += 8;
      }
      bitbuf = v >>> n; bitcnt -= n;
      return v & ((1 << n) - 1);
    }
    function decode(h) {
      var code = 0, first = 0, index = 0, len, c;
      for (len = 1; len <= 15; len++) {
        code |= bits(1); c = h.count[len];
        if (code - c < first) return h.symbol[index + (code - first)];
        index += c; first += c; first <<= 1; code <<= 1;
      }
      throw new Error("Code de compression invalide");
    }
    var fixedL = null, fixedD = null;
    function fixed() {
      if (!fixedL) {
        var l = new Uint8Array(288), i;
        for (i = 0; i < 144; i++) l[i] = 8;
        for (; i < 256; i++) l[i] = 9;
        for (; i < 280; i++) l[i] = 7;
        for (; i < 288; i++) l[i] = 8;
        fixedL = huff(l);
        var d = new Uint8Array(30); for (i = 0; i < 30; i++) d[i] = 5;
        fixedD = huff(d);
      }
    }
    function codes(lc, dc) {
      for (;;) {
        var sym = decode(lc);
        if (sym < 256) {
          if (op >= out.length) throw new Error("Taille décompressée inattendue");
          out[op++] = sym;
        } else if (sym === 256) return;
        else {
          sym -= 257; if (sym >= 29) throw new Error("Symbole invalide");
          var len = LBASE[sym] + bits(LEXT[sym]);
          var ds = decode(dc); if (ds >= 30) throw new Error("Distance invalide");
          var dist = DBASE[ds] + bits(DEXT[ds]);
          if (dist > op) throw new Error("Distance trop grande");
          if (op + len > out.length) throw new Error("Taille décompressée inattendue");
          while (len--) { out[op] = out[op - dist]; op++; }
        }
      }
    }
    var last;
    do {
      last = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        if (pos + 4 > src.length) throw new Error("Archive tronquée");
        var len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        if (pos + len > src.length || op + len > out.length) throw new Error("Bloc invalide");
        out.set(src.subarray(pos, pos + len), op); op += len; pos += len;
      } else if (type === 1) {
        fixed(); codes(fixedL, fixedD);
      } else if (type === 2) {
        var nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4, i;
        if (nlen > 286 || ndist > 30) throw new Error("Table invalide");
        var lengths = new Uint8Array(19);
        for (i = 0; i < ncode; i++) lengths[CLORDER[i]] = bits(3);
        var lencode = huff(lengths), idx = 0, all = new Uint8Array(nlen + ndist);
        while (idx < nlen + ndist) {
          var s = decode(lencode);
          if (s < 16) all[idx++] = s;
          else {
            var prev = 0, rep;
            if (s === 16) { if (idx === 0) throw new Error("Table invalide"); prev = all[idx - 1]; rep = 3 + bits(2); }
            else if (s === 17) rep = 3 + bits(3);
            else rep = 11 + bits(7);
            if (idx + rep > nlen + ndist) throw new Error("Table invalide");
            while (rep--) all[idx++] = prev;
          }
        }
        codes(huff(all.subarray(0, nlen)), huff(all.subarray(nlen)));
      } else throw new Error("Type de bloc invalide");
    } while (!last);
    if (op !== outSize) throw new Error("Taille décompressée incorrecte");
    return out;
  }

  async function inflate(bytes, outSize, opts) {
    var forceJs = opts && opts.forceJs;
    if (!forceJs && typeof DecompressionStream === "function" && typeof Response === "function" && typeof Blob === "function") {
      try {
        var ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        var buf = await new Response(ds).arrayBuffer();
        if (buf.byteLength === outSize) return new Uint8Array(buf);
      } catch (e) { /* repli sur la version JavaScript */ }
    }
    return inflateRaw(bytes, outSize);
  }

  /* ---------- ZIP ---------- */
  var MAX_TOTAL = 60 * 1024 * 1024;
  function u16(b, o) { return b[o] | (b[o + 1] << 8); }
  function u32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }

  function readZipDirectory(b) {
    var i, eocd = -1;
    for (i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
      if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Ce fichier n'est pas un classeur .xlsx valide (archive ZIP introuvable).");
    var n = u16(b, eocd + 10), off = u32(b, eocd + 16), files = {}, total = 0;
    for (i = 0; i < n; i++) {
      if (off + 46 > b.length || u32(b, off) !== 0x02014b50) throw new Error("Archive ZIP endommagée.");
      var method = u16(b, off + 10), csize = u32(b, off + 20), usize = u32(b, off + 24),
          nl = u16(b, off + 28), el = u16(b, off + 30), cl = u16(b, off + 32), lho = u32(b, off + 42);
      var name = new TextDecoder("utf-8").decode(b.subarray(off + 46, off + 46 + nl));
      total += usize;
      if (total > MAX_TOTAL) throw new Error("Fichier trop volumineux pour être importé.");
      files[name] = { method: method, csize: csize, usize: usize, lho: lho };
      off += 46 + nl + el + cl;
    }
    return files;
  }

  async function readEntry(b, files, name, opts) {
    var f = files[name]; if (!f) return null;
    if (u32(b, f.lho) !== 0x04034b50) throw new Error("Archive ZIP endommagée.");
    var start = f.lho + 30 + u16(b, f.lho + 26) + u16(b, f.lho + 28);
    var data = b.subarray(start, start + f.csize);
    if (f.method === 0) return data;
    if (f.method === 8) return inflate(data, f.usize, opts);
    throw new Error("Méthode de compression non prise en charge.");
  }

  /* ---------- XML (expressions régulières : pas de DOM, utilisable dans les tests Node) ---------- */
  function unesc(s) {
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, g) {
      if (g === "amp") return "&"; if (g === "lt") return "<"; if (g === "gt") return ">";
      if (g === "quot") return '"'; if (g === "apos") return "'";
      var cp = g[1] === "x" ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch (e) { return ""; }
    });
  }
  function attr(s, name) {
    var m = new RegExp("(?:^|\\s)" + name + '="([^"]*)"').exec(s);
    return m ? unesc(m[1]) : null;
  }
  function textOf(xml) {           // concatène les <t> (hors prononciation <rPh>)
    xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
    var out = "", re = /<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g, m;
    while ((m = re.exec(xml))) out += m[1] ? unesc(m[1]) : "";
    return out;
  }
  function colIndex(ref) {
    var m = /^([A-Z]+)/.exec(ref), n = 0, i;
    if (!m) return -1;
    for (i = 0; i < m[1].length; i++) n = n * 26 + (m[1].charCodeAt(i) - 64);
    return n - 1;
  }
  function parseShared(xml) {
    var out = [], re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g, m;
    while ((m = re.exec(xml))) out.push(m[1] ? textOf(m[1]) : "");
    return out;
  }
  function parseSheet(xml, shared) {
    var rows = [], reRow = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, m, autoR = 0;
    while ((m = reRow.exec(xml))) {
      autoR++;
      var r = parseInt(attr(m[1], "r"), 10) || autoR; autoR = r;
      var cells = [], body = m[2] || "", reC = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, c, nextCol = 0;
      while ((c = reC.exec(body))) {
        var ref = attr(c[1], "r"), ci = ref ? colIndex(ref) : nextCol; nextCol = ci + 1;
        var t = attr(c[1], "t"), inner = c[2] || "", val = null, v;
        if (t === "inlineStr") { var is = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner); val = is ? textOf(is[1]) : ""; }
        else {
          v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
          if (v) {
            var raw = unesc(v[1]);
            if (t === "s") val = shared[parseInt(raw, 10)] != null ? shared[parseInt(raw, 10)] : null;
            else if (t === "str") val = raw;
            else if (t === "b") val = raw === "1" ? 1 : 0;
            else if (t === "e") val = null;
            else { var num = Number(raw); val = raw.trim() !== "" && isFinite(num) ? num : null; }
          }
        }
        if (ci >= 0 && val !== null && val !== "") cells[ci] = val;
      }
      rows.push({ r: r, cells: cells });
    }
    return rows;
  }

  async function read(arrayBuffer, opts) {
    var b = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    if (b.length < 22) throw new Error("Fichier vide ou trop petit.");
    var files = readZipDirectory(b), dec = new TextDecoder("utf-8");
    var wbBytes = await readEntry(b, files, "xl/workbook.xml", opts);
    if (!wbBytes) throw new Error("Ce fichier n'est pas un classeur Excel (.xlsx) : xl/workbook.xml introuvable.");
    var wb = dec.decode(wbBytes);
    var relBytes = await readEntry(b, files, "xl/_rels/workbook.xml.rels", opts);
    var rels = {};
    if (relBytes) {
      var rr = /<Relationship\b([^>]*?)\/?>/g, mm, rx = dec.decode(relBytes);
      while ((mm = rr.exec(rx))) { var id = attr(mm[1], "Id"), tg = attr(mm[1], "Target"); if (id && tg) rels[id] = tg; }
    }
    var ssBytes = await readEntry(b, files, "xl/sharedStrings.xml", opts);
    var shared = ssBytes ? parseShared(dec.decode(ssBytes)) : [];
    var sheets = [], rs = /<sheet\b([^>]*?)\/?>/g, s, idx = 0;
    while ((s = rs.exec(wb))) {
      idx++;
      var name = attr(s[1], "name") || ("Feuille" + idx), rid = attr(s[1], "r:id");
      var target = rid && rels[rid] ? rels[rid] : "worksheets/sheet" + idx + ".xml";
      target = target.charAt(0) === "/" ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      var xb = await readEntry(b, files, target, opts);
      if (!xb) continue;
      sheets.push({ name: name, rows: parseSheet(dec.decode(xb), shared) });
    }
    if (!sheets.length) throw new Error("Aucune feuille lisible dans ce classeur.");
    return { sheets: sheets };
  }

  return { read: read, inflateRaw: inflateRaw, _parseSheet: parseSheet, _parseShared: parseShared };
});
