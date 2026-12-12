# Workbook microbenchmarks

Install with `bun install --frozen-lockfile` and run `bun run build:packages` in
each checkout. Run the same script twice from the newer checkout.

```sh
node scripts/performance/workbook.mjs /path/to/baseline
node scripts/performance/workbook.mjs
```

Compare the `digest` objects before comparing times. Each XLSX digest includes
the compatibility report and every uncompressed part name and byte sequence in
sorted order. This ignores ZIP timestamps and compression details. Each range
must also match the expected rectangle.

## Local observations

Windows, Node 24.24.0, baseline `08cc0701` and candidate `f518d319`. Times are
medians in milliseconds from five samples after one warm-up. Both checkouts
produced identical digests in all five cases.

| Case                                            |  Baseline | Candidate | Speedup |
| ----------------------------------------------- | --------: | --------: | ------: |
| Current region, 30,000 rows in insertion order  |   280.541 |     1.197 | 234.37× |
| Same cells inserted bottom to top               |   278.072 |     4.936 |  56.34× |
| Current region, 100 × 100                       |     1.687 |     0.512 |   3.29× |
| XLSX, 5,000 cells without bindings              |    31.748 |    28.001 |   1.13× |
| XLSX, 5,000 cells with alternating named styles | 7,261.970 |    48.155 | 150.80× |

The current region always starts at A1. Insertion order affects how many
cells need indexing. Both export cases define the same two styles and use
32 columns. The timer covers the public encoder through the returned ZIP.
Fixture setup, digest checks, browser rendering, Worker transport and file
saving are excluded. Small differences can fall within run-to-run variation.
These results are observations on synthetic workbooks, with no timing
threshold in the test suite.

## Workspace editing

Use the same two built checkouts. The second script loads the specified
checkout's Web modules through Vite and mounts its Vue controller in a
renderer without a DOM.

```sh
node scripts/performance/workspace.mjs /path/to/baseline
node scripts/performance/workspace.mjs
```

Windows, Node 24.24.0, baseline `08cc0701` and candidate `ed5376ea`.
The table reports the median of three run medians in milliseconds. Each
process warms up twice per case, then records 21 edits or seven refreshes.
The two checkouts ran in alternating order. The SHA-256 digests agreed across
all six processes for each case. They include the serialized workbook,
history stacks and revision after the edits, undo and redo, plus all observed
formula values or extents and height overrides during the run.

| Operation                                                 | Baseline | Candidate | Speedup |
| --------------------------------------------------------- | -------: | --------: | ------: |
| Overwrite one number among 100,000                        |   88.338 |     0.587 | 150.49× |
| Same edit plus display snapshot and automatic row heights |  980.543 |     5.328 | 184.04× |
| Overwrite one of 10,000 numbers and read 500 formulas     |   15.844 |     0.859 |  18.44× |

The input fills 200 columns with unformatted numbers in row order. Each
edit overwrites a different cell in column A. In the formula case each
formula doubles its own row's column A value, so only one depends directly
on each edit. The height calculation uses a fixed measurement stub. The
timings exclude fixture construction, undo, redo, serialization, persistence,
DOM updates and painting. Highly connected formulas, formatted cells and
dynamic arrays can require substantially more work.
