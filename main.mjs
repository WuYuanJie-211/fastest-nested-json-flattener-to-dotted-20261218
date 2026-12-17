// Fastest Nested JSON Flattener to Dotted CSV
//
// Reads one test's JSON (an array of objects) and writes the flattened
// CSV table: nested plain objects become dotted column names, arrays
// stay as compact JSON text, null/missing cells are empty, columns are
// every flattened name sorted in JavaScript's default (UTF-16 code
// unit) order, and every line ends with a single LF.
//
// Input/output follow the grader: the only file in MAKEFUN_INPUT_DIR
// (default /input) is read and the matching .out file is written to
// MAKEFUN_OUTPUT_DIR (default /output). Explicit file paths may be
// given as argv[2]/argv[3]; with no input file present the program
// reads stdin and writes stdout instead (local sample checks only).

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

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
    return { text: readFileSync(join(inDir, name), 'utf8'), outPath: join(outDir, name.replace(/\.in$/, '.out')) };
  }
  return { text: readFileSync(0, 'utf8'), outPath: null };
}

const { text, outPath } = readInput();
const data = JSON.parse(text);

// Flatten every row into a flat [name, renderedCell, name, renderedCell]
// list while collecting the global column set. A key stack joined only
// at leaves keeps deep nesting cheap; null-prototype objects keep keys
// like "__proto__" and "constructor" safe.
const seen = Object.create(null);
const colList = [];
const rows = new Array(data.length);
const stack = [];

function flat(obj, pairs) {
  for (const k in obj) {
    const v = obj[k];
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      stack.push(k);
      flat(v, pairs);
      stack.pop();
    } else {
      stack.push(k);
      const name = stack.join('.');
      stack.pop();
      if (seen[name] === undefined) { seen[name] = 1; colList.push(name); }
      pairs.push(name, v === null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? JSON.stringify(v) : String(v));
    }
  }
}

for (let i = 0; i < data.length; i++) {
  const pairs = [];
  flat(data[i], pairs);
  rows[i] = pairs;
}

colList.sort(); // default order: UTF-16 code units, whole names
const idx = Object.create(null);
for (let i = 0; i < colList.length; i++) idx[colList[i]] = i;

const NEED = /[",\n\r]/;
const quote = (s) => (NEED.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s);

const chunks = [colList.map(quote).join(','), '\n'];
const n = colList.length;
const parts = new Array(n);
for (const pairs of rows) {
  const cnt = pairs.length >> 1;
  if (cnt * 4 < n) {
    // Sparse row: sort its few present cells by column and emit the
    // empty runs as comma repeats instead of filling a wide array.
    const ents = new Array(cnt);
    for (let j = 0, e = 0; j < pairs.length; j += 2, e++) ents[e] = [idx[pairs[j]], quote(pairs[j + 1])];
    ents.sort((x, y) => x[0] - y[0]);
    let line = '', prev = 0, first = true;
    for (const [ci, s] of ents) { line += ','.repeat(first ? ci : ci - prev) + s; prev = ci; first = false; }
    line += ','.repeat(cnt === 0 ? n - 1 : n - 1 - prev) + '\n';
    chunks.push(line);
  } else {
    parts.fill('');
    for (let j = 0; j < pairs.length; j += 2) parts[idx[pairs[j]]] = quote(pairs[j + 1]);
    chunks.push(parts.join(','), '\n');
  }
}

const out = chunks.join('');
if (outPath) {
  mkdirSync(join(outPath, '..'), { recursive: true });
  writeFileSync(outPath, out);
} else {
  process.stdout.write(out);
}
