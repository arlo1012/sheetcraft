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
