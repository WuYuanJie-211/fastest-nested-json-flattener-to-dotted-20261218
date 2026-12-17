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

One `JSON.parse`, then a recursive walk that carries a key stack and
joins it with `.` only at leaves, rendering each cell on the spot
(strings as-is, numbers and booleans via `String`, arrays via
`JSON.stringify`, `null` as empty). Column names collect in a
null-prototype object so keys like `__proto__` or `constructor` are
safe, sort with the default string order, and map to column indexes.
Rows render into a reused parts array joined by commas — or, when a
row fills under a quarter of a wide table, by sorting its few present
cells and emitting the empty runs as comma repeats. A quote-test
regex decides RFC 4180 quoting, output accumulates in chunks, and
the file is written once.
