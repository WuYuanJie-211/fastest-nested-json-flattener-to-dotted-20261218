# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun competition](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/WuYuanJie-211/fastest-nested-json-flattener-to-dotted-20261218/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/WuYuanJie-211/fastest-nested-json-flattener-to-dotted-20261218/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Flattens a JSON array of objects into one CSV table: nested plain
objects become dotted column names (`user.name`, `a.b.c`), arrays stay
as compact JSON text, `null` and missing fields are empty cells, and
the columns are every flattened name sorted in JavaScript's default
UTF-16 code-unit order. Fields are quoted exactly when they hold a
comma, a double quote, LF or CR (inner quotes doubled), and every
line ends with a single LF.

## Run

```sh
node main.ts
```

`main.ts` is a one-line shim importing `main.mjs`, where the entry
lives. Each run reads the only file in `MAKEFUN_INPUT_DIR` (default
`/input`) and writes the matching `.out` file to
`MAKEFUN_OUTPUT_DIR` (default `/output`). Explicit input/output paths
may be passed as arguments; with no input file present it reads stdin
and writes stdout, which is handy for local checks:

```sh
echo '[{"id":1,"user":{"name":"Ada","age":30}},{"id":2,"user":{"name":"Bob, Jr."},"active":true}]' | node main.ts
# active,id,user.age,user.name
# ,1,30,Ada
# true,2,,"Bob, Jr."
```

## How it works

The input is decoded with `JSON.parse` — the runtime's C++ parser
decodes escapes and numbers faster than a JavaScript text scanner —
then walked once. Keys descend a trie keyed by decoded key segments
— null-prototype dictionaries keep keys like `__proto__` or
`constructor` safe — whose nodes cache their full dotted name, so
each distinct column name is built and hashed once no matter how
many rows repeat it; a `"a.b"` key merges with a nested `a.b`
through the name map. Each leaf cell is CSV-escaped as it is found
(one regex test for a comma, quote, LF or CR; arrays with more than
one item always need quoting, so only their inner quotes are
checked) and stored as a (column id, cell) pair. Column names then
sort with the default string order and rows emit by column index:
dense rows fill a reused parts array joined by commas, sparse rows
sort their few present cells and write the empty runs as comma
repeats. Output accumulates in chunks and the file is written once,
with mode 0644.
