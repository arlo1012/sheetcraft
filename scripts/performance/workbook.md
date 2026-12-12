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

## Incremental display refresh

Run both modes on the same checkout. `--full-scan` omits the layout revision
hint. Both paths use the same controller, calculation session, Vue computed
snapshot and row-height calculator.

```sh
node scripts/performance/workspace.mjs --full-scan
node scripts/performance/workspace.mjs
```

Windows, Node 24.24.0, runtime `ef2022c8`, scripts `ac372344`. Each column
reports the median of three process medians in milliseconds. Each process
discards two refreshes and measures seven. The first refresh builds the
candidate list. Both fixtures overwrite one existing value among 100,000
unstyled cells. All six processes agreed on each case's digest, including
the edited value, extent, row-height overrides and undo/redo state.

| Edit through display refresh | Full scan | Reuse | Speedup |
| ---------------------------- | --------: | ----: | ------: |
| Number                       |     5.590 | 0.794 |   7.04× |
| Single-line text             |    13.390 | 0.788 |  16.99× |

The timer ends before DOM updates, painting or persistence. Inserts, styles,
spills and dense formula sheets can still require a full scan. The other
four workspace fixtures do not read a display snapshot.

## Range dependency lookup

Build Core in both checkouts and run the new script against each build.

```sh
node --expose-gc scripts/performance/range-dependencies.mjs /path/to/baseline
node --expose-gc scripts/performance/range-dependencies.mjs
```

Windows, Node 24.24.0, baseline `0d4b3e47`, indexed Core `e9407135`.
Each output formula depends on a distinct single-cell range in column B of
another sheet. The script checks the exact dirty set for 13 batches of
64 changes before timing lookups. Times are medians of three process medians
in milliseconds. After warm-up, each process measures seven builds and nine
rounds of 13 lookups. Lookup time is per batch.

|  Ranges | Operation       | Baseline |  Indexed |
| ------: | --------------- | -------: | -------: |
|      64 | Build graph     |  0.02620 |  0.08500 |
|      64 | Find dependents |  0.02266 |  0.02885 |
| 100,000 | Build graph     | 13.63420 | 57.18960 |
| 100,000 | Find dependents | 16.01995 |  0.06058 |

The index costs more to build and the small graph was slower to query.
The 264× lookup gain applies to this dispersed set of 100,000 ranges.
Overlapping ranges can share buckets and need many more intersection checks.
This benchmark excludes parsing, formula evaluation, workbook writes and UI work.

## Paste preparation and formula memory

These separate local probes used Windows and Node 24.24.0 with baseline
`a917f23c`. They are outside the workbook script above.

For `7f98a4da`, time numeric TSV from `pasteCapturedText` up to the `onPaste`
callback. Exclude workbook changes and rendering. Warm up three times and take
the median of nine interleaved samples per version. In separate runs with
`--max-semi-space-size=160`, measure the change in `heapUsed` over preparation.
This measures allocations during the sample, excluding peak and retained heap
measurements.

| Rows × columns | Baseline time | New time | Baseline heap change | New heap change |
| -------------- | ------------: | -------: | -------------------: | --------------: |
| 10,000 × 10    |      37.37 ms | 24.69 ms |            58.44 MiB |       42.58 MiB |
| 100,000 × 1    |     190.07 ms | 80.33 ms |           153.22 MiB |       86.97 MiB |

For `89eaf7f7`, preload 20,000 rows where A contains the row number and
B contains `=A1*2+1` filled down. With `--expose-gc`, collect garbage before
creating each calculation session and again after reading all B values.
Keep the session live and report the additional heap above the loaded workbook.
After one warmup the medians of five runs were 30.79 MiB before and 15.45 MiB
after. Median cold read time fell from 207.88 ms to 170.28 ms. Every run
returned the same sum of 400,040,000.
