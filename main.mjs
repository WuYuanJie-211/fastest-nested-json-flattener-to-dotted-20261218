// Fastest Nested JSON Flattener to Dotted CSV
//
// Reads one test's JSON (an array of objects) and writes the flattened
// CSV table: nested plain objects become dotted column names, arrays
// stay as compact JSON text, null/missing cells are empty, columns are
// every flattened name sorted in JavaScript's default (UTF-16 code
// unit) order, and every line ends with a single LF.
//
// The input is decoded with JSON.parse (the runtime's C++ parser beats
// a JavaScript text scanner at escape decoding and number handling),
// then walked once. Keys descend a trie whose nodes cache their full
// dotted name (prefix-dot caching), so each distinct column name is
// built and hashed once no matter how many rows repeat it; a "a.b"
// key and a nested a.b land on different trie nodes but merge through
// the name map, so they share one column. Null-prototype dictionaries
// keep keys like __proto__ and constructor safe. Each leaf cell is
// CSV-escaped as it is found (quoted exactly when it holds a comma, a
// double quote, LF or CR, inner quotes doubled) and stored as a
// (column id, cell) pair; after the global sort each row is emitted by
// column index: sparse rows sort their few present cells (insertion
// sort when tiny, a typed-array sort of touched indexes otherwise)
// and write the empty runs as comma repeats, dense rows fill a reused
// parts array. Output accumulates in chunks and is written once.
//
// Input/output follow the grader: the only file in MAKEFUN_INPUT_DIR
// (default /input) is read and the matching .out file is written to
// MAKEFUN_OUTPUT_DIR (default /output) with mode 0644. Explicit file
// paths may be given as argv[2]/argv[3]; with no input file present
// the program reads stdin and writes stdout instead (local checks).

import { readFileSync, writeFileSync, readdirSync, mkdirSync, chmodSync } from 'node:fs';

const NEED = /[",\n\r]/;
function quote(s) {
  return NEED.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

// An array's JSON text with more than one item always holds a comma,
// so it always needs quoting; only its inner quotes are in question.
function quoteArray(s, len) {
  if (len > 1) return s.indexOf('"') === -1 ? '"' + s + '"' : '"' + s.replaceAll('"', '""') + '"';
  return quote(s);
}

function solve(data) {
  const colNames = [];
  const nameToId = new Map();
  const root = { m: null, id: -1, name: '' };
  const allIds = [];
  const allCells = [];
  const rowStart = [0];

  function getChild(node, key) {
    if (node.m === null) {
      node.m = Object.create(null);
      const ch = { m: null, id: -1, name: node.name ? node.name + '.' + key : key };
      node.m[key] = ch;
      return ch;
    }
    let ch = node.m[key];
    if (ch === undefined) {
      ch = { m: null, id: -1, name: node.name ? node.name + '.' + key : key };
      node.m[key] = ch;
    }
    return ch;
  }

  function walk(obj, node) {
    for (const k in obj) {
      const v = obj[k];
      const ch = getChild(node, k);
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        walk(v, ch);
        continue;
      }
      let id = ch.id;
      if (id < 0) {
        id = nameToId.get(ch.name);
        if (id === undefined) {
          id = colNames.length;
          colNames.push(ch.name);
          nameToId.set(ch.name, id);
        }
        ch.id = id;
      }
      allIds.push(id);
      if (v === null) allCells.push('');
      else if (typeof v === 'string') allCells.push(quote(v));
      else if (typeof v === 'object') allCells.push(quoteArray(JSON.stringify(v), v.length));
      else if (typeof v === 'boolean') allCells.push(v ? 'true' : 'false');
      else allCells.push(String(v));
    }
  }

  for (let i = 0; i < data.length; i++) {
    walk(data[i], root);
    rowStart.push(allIds.length);
  }

  const names = colNames.slice().sort(); // default order: UTF-16 code units
  const n = names.length;
  const finalOf = new Int32Array(n);
  for (let p = 0; p < n; p++) finalOf[nameToId.get(names[p])] = p;

  const chunks = [];
  {
    const header = new Array(n);
    for (let p = 0; p < n; p++) header[p] = quote(names[p]);
    chunks.push(header.join(','), '\n');
  }
  const nRows = rowStart.length - 1;
  if (n === 0) {
    for (let r = 0; r < nRows; r++) chunks.push('\n');
    return chunks.join('');
  }

  const parts = new Array(n).fill('');
  const commaCache = [''];
  function commas(k) {
    let s = commaCache[k];
    if (s === undefined) {
      s = ','.repeat(k);
      if (k <= 4096) commaCache[k] = s;
    }
    return s;
  }
  let touched = new Int32Array(1024);

  for (let r = 0; r < nRows; r++) {
    const a = rowStart[r];
    const b = rowStart[r + 1];
    const cnt = b - a;
    if (cnt === 0) {
      chunks.push(commas(n - 1), '\n');
      continue;
    }
    for (let j = a; j < b; j++) allIds[j] = finalOf[allIds[j]];
    if (cnt * 4 < n) {
      if (cnt <= 20) {
        for (let j = a + 1; j < b; j++) {
          const idv = allIds[j];
          const cv = allCells[j];
          let k = j - 1;
          while (k >= a && allIds[k] > idv) {
            allIds[k + 1] = allIds[k];
            allCells[k + 1] = allCells[k];
            k--;
          }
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
        for (let j = a; j < b; j++) {
          parts[allIds[j]] = allCells[j];
          touched[j - a] = allIds[j];
        }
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
const out = solve(JSON.parse(text));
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
