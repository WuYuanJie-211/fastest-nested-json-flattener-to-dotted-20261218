// Fastest Nested JSON Flattener to Dotted CSV
//
// Reads one test's JSON (an array of objects) and writes the flattened
// CSV table: nested plain objects become dotted column names, arrays
// stay as compact JSON text, null/missing cells are empty, columns are
// every flattened name sorted in JavaScript's default (UTF-16 code
// unit) order, and every line ends with a single LF.
//
// Instead of JSON.parse plus an object-graph walk, the input text is
// scanned once. The spec bounds make that exact: every number in the
// input is already written in JSON.stringify form (so a number cell is
// its lexeme), and inside arrays every value is JSON.stringify form
// apart from whitespace between tokens (so an array cell is its own
// text with that whitespace dropped; a non-canonical escape inside an
// array falls back to JSON.parse + JSON.stringify for that array).
// Keys walk a trie keyed by decoded key segments, so each distinct
// dotted column name is built and hashed once no matter how many rows
// repeat it; two trie paths that spell the same dotted name (a "a.b"
// key beside a nested a.b) merge through the name map. Cells are
// CSV-escaped as they are scanned, rows keep (column id, cell) pairs,
// and after the global sort each row is emitted by column index:
// sparse rows sort their few present cells (insertion sort when tiny,
// a typed-array sort of touched indexes otherwise) and write the empty
// runs as comma repeats, dense rows fill a reused parts array.
//
// Input/output follow the grader: the only file in MAKEFUN_INPUT_DIR
// (default /input) is read and the matching .out file is written to
// MAKEFUN_OUTPUT_DIR (default /output) with mode 0644. Explicit file
// paths may be given as argv[2]/argv[3]; with no input file present
// the program reads stdin and writes stdout instead (local checks).

import { readFileSync, writeFileSync, readdirSync, mkdirSync, chmodSync } from 'node:fs';

function solve(text) {
  const len = text.length;
  let i = 0;
  const colNames = [];
  const nameToId = new Map();
  const root = { m: null, rc: null, id: -1, name: '' };
  const allIds = [];
  const allCells = [];
  const rowStart = [0];

  function hex(c) { return c >= 97 ? c - 87 : c >= 65 ? c - 55 : c - 48; }

  let strEnd = 0;
  function findEnd(s) {
    let j = s;
    while (true) {
      const b = text.indexOf('\\', j);
      const q = text.indexOf('"', j);
      if (b === -1 || q < b) { strEnd = q; return; }
      j = b + 2;
    }
  }

  // Decode an escaped key body text[s..e).
  function decodeRaw(s, e) {
    let out = '';
    let seg = s;
    let j = s;
    while (j < e) {
      const b = text.indexOf('\\', j);
      if (b === -1 || b >= e) { out += text.slice(seg, e); break; }
      out += text.slice(seg, b);
      const c = text.charCodeAt(b + 1);
      if (c === 117) {
        out += String.fromCharCode((hex(text.charCodeAt(b + 2)) << 12) | (hex(text.charCodeAt(b + 3)) << 8) | (hex(text.charCodeAt(b + 4)) << 4) | hex(text.charCodeAt(b + 5)));
        j = b + 6;
      } else {
        out += (c === 110 ? '\n' : c === 114 ? '\r' : c === 116 ? '\t' : c === 98 ? '\b' : c === 102 ? '\f' : text[b + 1]);
        j = b + 2;
      }
      seg = j;
    }
    return out;
  }

  // Decode an escaped string cell whose body starts at s; finds the
  // closing quote (strEnd) and returns the CSV-escaped cell. Quotes in
  // the decoded text are doubled as they are produced: a decoded '"'
  // always forces quoting, so doubling early is safe.
  function decodeCell(s) {
    let out = '';
    let seg = s;
    let j = s;
    let needQ = false;
    while (true) {
      const b = text.indexOf('\\', j);
      const q = text.indexOf('"', j);
      if (b === -1 || q < b) {
        const s0 = text.slice(seg, q);
        if (!needQ && s0.indexOf(',') !== -1) needQ = true;
        out += s0;
        strEnd = q;
        break;
      }
      const s0 = text.slice(seg, b);
      if (!needQ && s0.indexOf(',') !== -1) needQ = true;
      out += s0;
      const c = text.charCodeAt(b + 1);
      if (c === 117) {
        const code = (hex(text.charCodeAt(b + 2)) << 12) | (hex(text.charCodeAt(b + 3)) << 8) | (hex(text.charCodeAt(b + 4)) << 4) | hex(text.charCodeAt(b + 5));
        if (code === 34) { out += '""'; needQ = true; }
        else { if (code === 44 || code === 10 || code === 13) needQ = true; out += String.fromCharCode(code); }
        j = b + 6;
      } else if (c === 34) { out += '""'; needQ = true; j = b + 2; }
      else if (c === 110) { out += '\n'; needQ = true; j = b + 2; }
      else if (c === 114) { out += '\r'; needQ = true; j = b + 2; }
      else { out += (c === 116 ? '\t' : c === 98 ? '\b' : c === 102 ? '\f' : text[b + 1]); j = b + 2; }
      seg = j;
    }
    return needQ ? '"' + out + '"' : out;
  }

  // Array cell: the array's own text with whitespace between tokens
  // dropped, in one pass. Escapes JSON.stringify would not produce
  // (\/, \u002c, \u000A, uppercase hex, ...) mark the array
  // non-canonical and it is normalized through JSON.parse instead.
  function parseArrayCell() {
    const start = i;
    let j = i;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let seg = start;
    let parts = null;
    let nonCanon = false;
    while (j < len) {
      const c = text.charCodeAt(j);
      if (inStr) {
        if (esc) {
          esc = false;
          if (c === 47) nonCanon = true;
          else if (c === 117) {
            const h1 = text.charCodeAt(j + 1), h2 = text.charCodeAt(j + 2), h3 = text.charCodeAt(j + 3), h4 = text.charCodeAt(j + 4);
            if (h1 !== 48 || h2 !== 48 || (h3 !== 48 && h3 !== 49) || !((h4 >= 48 && h4 <= 57) || (h4 >= 97 && h4 <= 102))) nonCanon = true;
            else { const code = ((h3 - 48) << 4) | hex(h4); if (code === 8 || code === 9 || code === 10 || code === 12 || code === 13) nonCanon = true; }
          }
        } else if (c === 92) esc = true;
        else if (c === 34) inStr = false;
      } else if (c === 34) inStr = true;
      else if (c === 91 || c === 123) depth++;
      else if (c === 93 || c === 125) { depth--; if (depth === 0) { j++; break; } }
      else if (c === 32 || c === 10 || c === 13 || c === 9) {
        if (parts === null) parts = [];
        if (j > seg) parts.push(text.slice(seg, j));
        j++;
        while (j < len) { const w = text.charCodeAt(j); if (w === 32 || w === 10 || w === 13 || w === 9) j++; else break; }
        seg = j;
        continue;
      }
      j++;
    }
    i = j;
    let s;
    if (nonCanon) s = JSON.stringify(JSON.parse(text.slice(start, j)));
    else if (parts === null) s = text.slice(start, j);
    else { if (j > seg) parts.push(text.slice(seg, j)); s = parts.join(''); }
    // JSON.stringify text holds no literal LF/CR, so only , and " quote it.
    return (s.indexOf(',') !== -1 || s.indexOf('"') !== -1) ? '"' + s.replaceAll('"', '""') + '"' : s;
  }

  function leaf(node, cell) {
    let id = node.id;
    if (id < 0) {
      id = nameToId.get(node.name);
      if (id === undefined) { id = colNames.length; colNames.push(node.name); nameToId.set(node.name, id); }
      node.id = id;
    }
    allIds.push(id);
    allCells.push(cell);
  }

  function parseValue(node) {
    let c = text.charCodeAt(i);
    while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
    if (c === 123) { parseObject(node); return; }
    if (c === 91) { leaf(node, parseArrayCell()); return; }
    if (c === 34) {
      const s = i + 1;
      const q = text.indexOf('"', s);
      if (q - s <= 64) {
        // Short body: one char pass decides escapes and commas. A raw
        // body holds no '"' (it would end the string) and no literal
        // LF/CR (valid JSON escapes them), so ',' is its only trigger.
        let hasBs = false;
        let hasComma = false;
        for (let j = s; j < q; j++) {
          const d = text.charCodeAt(j);
          if (d === 92) { hasBs = true; break; }
          if (d === 44) hasComma = true;
        }
        if (!hasBs) {
          i = q + 1;
          const v = text.slice(s, q);
          leaf(node, hasComma ? '"' + v + '"' : v);
          return;
        }
      } else {
        const seg = text.slice(s, q);
        if (seg.indexOf('\\') === -1) {
          i = q + 1;
          leaf(node, seg.indexOf(',') === -1 ? seg : '"' + seg + '"');
          return;
        }
      }
      const cell = decodeCell(s);
      i = strEnd + 1;
      leaf(node, cell);
      return;
    }
    if (c === 116) { i += 4; leaf(node, 'true'); return; }
    if (c === 102) { i += 5; leaf(node, 'false'); return; }
    if (c === 110) { i += 4; leaf(node, ''); return; }
    const s = i;
    let hasE = false;
    while (i < len) {
      const d = text.charCodeAt(i);
      if (d >= 48 && d <= 57) i++;
      else if (d === 45 || d === 43 || d === 46 || d === 101) i++;
      else if (d === 69) { hasE = true; i++; }
      else break;
    }
    const lex = text.slice(s, i);
    // The spec writes numbers in JSON.stringify form; -0 and capital-E
    // lexemes are the cheap exceptions worth normalizing anyway.
    leaf(node, hasE ? String(Number(lex)) : (lex === '-0' ? '0' : lex));
  }

  function getChild(node, key) {
    if (node.m === null) {
      node.m = Object.create(null);
      const ch = { m: null, rc: null, id: -1, name: node.name ? node.name + '.' + key : key };
      node.m[key] = ch;
      return ch;
    }
    let ch = node.m[key];
    if (ch === undefined) {
      ch = { m: null, rc: null, id: -1, name: node.name ? node.name + '.' + key : key };
      node.m[key] = ch;
    }
    return ch;
  }

  function parseObject(node) {
    let c = text.charCodeAt(i);
    while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
    i++; // {
    c = text.charCodeAt(i);
    while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
    if (c === 125) { i++; return; }
    while (true) {
      // i is at the key's opening quote.
      const s = i + 1;
      const q = text.indexOf('"', s);
      let child;
      let hasBs = false;
      if (q - s <= 64) {
        for (let j = s; j < q; j++) { if (text.charCodeAt(j) === 92) { hasBs = true; break; } }
      } else {
        hasBs = text.slice(s, q).indexOf('\\') !== -1;
      }
      if (!hasBs) {
        i = q + 1;
        child = getChild(node, text.slice(s, q));
      } else {
        // Escaped keys repeat in the same raw spelling; cache raw -> child.
        findEnd(s);
        const e = strEnd;
        i = e + 1;
        const raw = text.slice(s, e);
        if (node.rc === null) node.rc = new Map();
        child = node.rc.get(raw);
        if (child === undefined) { child = getChild(node, decodeRaw(s, e)); node.rc.set(raw, child); }
      }
      c = text.charCodeAt(i);
      while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
      i++; // :
      parseValue(child);
      c = text.charCodeAt(i);
      while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
      i++; // , or }
      if (c === 125) break;
      c = text.charCodeAt(i);
      while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
    }
  }

  let c0 = text.charCodeAt(i);
  while (c0 === 32 || c0 === 10 || c0 === 13 || c0 === 9) { i++; c0 = text.charCodeAt(i); }
  i++; // [
  c0 = text.charCodeAt(i);
  while (c0 === 32 || c0 === 10 || c0 === 13 || c0 === 9) { i++; c0 = text.charCodeAt(i); }
  if (c0 !== 93) {
    while (true) {
      parseObject(root);
      rowStart.push(allIds.length);
      let c = text.charCodeAt(i);
      while (c === 32 || c === 10 || c === 13 || c === 9) { i++; c = text.charCodeAt(i); }
      i++; // , or ]
      if (c === 93) break;
    }
  }

  const names = colNames.slice().sort(); // default order: UTF-16 code units
  const n = names.length;
  const finalOf = new Int32Array(n);
  for (let p = 0; p < n; p++) finalOf[nameToId.get(names[p])] = p;

  const NEED = /[",\n\r]/;
  const header = new Array(n);
  for (let p = 0; p < n; p++) {
    const s = names[p];
    header[p] = NEED.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  }
  const chunks = [header.join(','), '\n'];
  const nRows = rowStart.length - 1;
  if (n === 0) {
    for (let r = 0; r < nRows; r++) chunks.push('\n');
    return chunks.join('');
  }

  const parts = new Array(n).fill('');
  const commaCache = [''];
  function commas(k) {
    let s = commaCache[k];
    if (s === undefined) { s = ','.repeat(k); if (k <= 4096) commaCache[k] = s; }
    return s;
  }
  let touched = new Int32Array(1024);

  for (let r = 0; r < nRows; r++) {
    const a = rowStart[r];
    const b = rowStart[r + 1];
    const cnt = b - a;
    if (cnt === 0) { chunks.push(commas(n - 1), '\n'); continue; }
    for (let j = a; j < b; j++) allIds[j] = finalOf[allIds[j]];
    if (cnt * 4 < n) {
      if (cnt <= 20) {
        for (let j = a + 1; j < b; j++) {
          const idv = allIds[j];
          const cv = allCells[j];
          let k = j - 1;
          while (k >= a && allIds[k] > idv) { allIds[k + 1] = allIds[k]; allCells[k + 1] = allCells[k]; k--; }
          allIds[k + 1] = idv;
          allCells[k + 1] = cv;
        }
        let prev = 0;
        let line = '';
        for (let j = a; j < b; j++) {
          const ci = allIds[j];
          line += commas(ci - prev) + allCells[j];
          prev = ci;
        }
        chunks.push(line + commas(n - 1 - prev) + '\n');
      } else {
        if (touched.length < cnt) touched = new Int32Array(cnt);
        for (let j = a; j < b; j++) { parts[allIds[j]] = allCells[j]; touched[j - a] = allIds[j]; }
        const sorted = touched.subarray(0, cnt).sort();
        let prev = 0;
        let line = '';
        for (let j = 0; j < cnt; j++) {
          const ci = sorted[j];
          line += commas(ci - prev) + parts[ci];
          prev = ci;
          parts[ci] = '';
        }
        chunks.push(line + commas(n - 1 - prev) + '\n');
      }
    } else {
      for (let j = a; j < b; j++) parts[allIds[j]] = allCells[j];
      chunks.push(parts.join(','), '\n');
      for (let j = a; j < b; j++) parts[allIds[j]] = '';
    }
  }
  return chunks.join('');
}

function readInput() {
  const argvIn = process.argv[2];
  if (argvIn) return { text: readFileSync(argvIn, 'utf8'), outPath: process.argv[3] || null };
  const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  let name = null;
  try {
    const files = readdirSync(inDir);
    name = files.find((x) => x.endsWith('.in')) || files[0] || null;
  } catch { /* no input directory: fall through to stdin */ }
  if (name) {
    const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
    const inPath = (inDir.endsWith('/') ? inDir : inDir + '/') + name;
    const outName = name.endsWith('.in') ? name.slice(0, -3) + '.out' : name;
    const outPath = (outDir.endsWith('/') ? outDir : outDir + '/') + outName;
    return { text: readFileSync(inPath, 'utf8'), outPath };
  }
  return { text: readFileSync(0, 'utf8'), outPath: null };
}

const { text, outPath } = readInput();
const out = solve(text);
if (outPath) {
  try {
    writeFileSync(outPath, out, { mode: 0o644 });
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const slash = outPath.lastIndexOf('/');
    mkdirSync(slash > 0 ? outPath.slice(0, slash) : '.', { recursive: true });
    writeFileSync(outPath, out, { mode: 0o644 });
  }
  chmodSync(outPath, 0o644); // the mode option is masked by umask; pin 0644
} else {
  process.stdout.write(out);
}
