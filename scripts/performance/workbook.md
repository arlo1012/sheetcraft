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

## Plain text and numeric batches

The extended workspace script adds three fixtures. `textRefresh` fills the
same grid with unstyled single-line strings, then replaces one string per edit.
The two paste cases start with 20,000 numeric cells in 200 columns and 5,000
formulas in column 201. Each formula doubles the value in column A on its row.
Each sample overwrites A1:A64 or A1:A65 in one command and reads all 5,000
formulas. The input array is prepared before the timer starts.

Windows, Node 24.24.0, baseline `08cc0701` and candidate `4fd8c71e`.
These are medians of three process medians per checkout in milliseconds,
using the warm-ups and sample counts above. All six cases matched their
respective SHA-256 digests across both checkouts. The baseline runs were
collected earlier in the same session. Timings varied with system load.

| Operation                                | Baseline | Candidate | Speedup |
| ---------------------------------------- | -------: | --------: | ------: |
| Overwrite one number among 100,000       |   46.825 |     0.613 |  76.39× |
| Number edit, display and row heights     |  454.281 |     5.534 |  82.09× |
| Number edit and 500 formula reads        |    7.822 |     0.910 |   8.60× |
| Text edit, display and row heights       |  476.805 |    13.883 |  34.34× |
| Paste 64 numbers and read 5,000 formulas |   61.493 |    15.832 |   3.88× |
| Paste 65 numbers and read 5,000 formulas |   62.678 |    15.874 |   3.95× |

Compare the two paste cases within the same run. Version `4668ee3a` had a
fixed 64-cell limit and took 7.441 ms and 50.064 ms respectively in a
separate series. The new policy considers cache size and range dependencies.
With few cached formulas or many ranges it can still choose full recalculation.
For production UI and external integration checks, see the
[acceptance checklist](../../docs/acceptance/sheet-runtime.md).
