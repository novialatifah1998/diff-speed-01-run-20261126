# diff-speed-01 — fast drop-in for makefun-diff 1.0.0

`run({ old, new })` in `solve.js` returns exactly makefun-diff 1.0.0's
`diffPatch` of the two texts, per the competition spec: lines cut after
every `\n` (`\r` is part of its line, a last line with no `\n` is a line
too), lines equal only when the same code units, common prefix then common
suffix, then Myers's greedy search with make.fun's tie-break (the deletion
wins when deletion and insertion reach the same point into the old text),
no edge pruning, snakes over every run of equal lines, first path to reach
both ends wins; patch `makefun-diff/1 old=N new=M hunks=H deleted=D
inserted=I`, hunks `@ os ol ns nl` with up to 3 kept lines before and after
each change run, runs at most 6 kept lines apart sharing a hunk, deletions
before insertions, a line with no trailing newline written with one and
followed by `%`.

`main.ts` is the harness entry point: it reads cases from
`$MAKEFUN_INPUT_DIR/cases.json` (default `/input`), answers each case with
`run()`, and writes the answers to `$MAKEFUN_OUTPUT_DIR` (default `/output`).

## Speed

Lines are interned to integer ids once, so the search compares ints, not
strings. The search keeps one `Int32Array` of furthest-x per diagonal per
`d` (values store x+1, 0 = unreachable, so no fill pass is needed), with
the reference's exact candidate bounds and tie-break, then backtracks the
first reaching path from the stored arrays. No object is allocated per
diagonal per `d`, unlike the reference, which builds a linked path object
for every one. Measured locally on the kit's practice set (4 cases, ~25k
lines each): ~0.37–0.51 s per set against ~1.42 s for makefun-diff 1.0.0
itself, about 3–4x faster, with byte-identical answers on every case.
