export type HiddenRowInterval = {
  start: number;
  end: number;
};

export type HiddenColumnInterval = {
  start: number;
  end: number;
};

export type VisibleRow = {
  logicalRow: number;
  visibleIndex: number;
  offset: number;
  height: number;
};

export type VisibleColumn = {
  logicalColumn: number;
  visibleIndex: number;
  offset: number;
  width: number;
};

export type RowVisibilityIndex = {
  readonly rowCount: number;
  readonly visibleRowCount: number;
  isRowVisible: (logicalRow: number) => boolean;
  getVisibleIndex: (logicalRow: number) => number | null;
  getLogicalRow: (visibleIndex: number) => number | null;
  getVisibleRow: (logicalRow: number) => VisibleRow | null;
  /**
   * Returns the physical offset immediately before a logical row boundary.
   * Hidden rows contribute no height, so this is defined even when the row at
   * the boundary is hidden.
   */
  getBoundaryOffset: (logicalRow: number) => number | null;
  getRowOffset: (logicalRow: number) => number | null;
  getVisibleOffset: (visibleIndex: number) => number | null;
  getLogicalRowAtOffset: (offset: number) => number | null;
  getNextVisibleRow: (logicalRow: number) => number | null;
  getPreviousVisibleRow: (logicalRow: number) => number | null;
  getVisibleRowsInViewport: (
    offset: number,
    viewportHeight: number,
    overscan?: number,
  ) => VisibleRow[];
  getTotalHeight: () => number;
};

export type ColumnVisibilityIndex = {
  readonly columnCount: number;
  readonly visibleColumnCount: number;
  isColumnVisible: (logicalColumn: number) => boolean;
  getVisibleIndex: (logicalColumn: number) => number | null;
  getLogicalColumn: (visibleIndex: number) => number | null;
  getVisibleColumn: (logicalColumn: number) => VisibleColumn | null;
  /**
   * Returns the physical offset immediately before a logical column boundary.
   * Hidden columns contribute no width, so this is defined even when the
   * column at the boundary is hidden.
   */
  getBoundaryOffset: (logicalColumn: number) => number | null;
  getColumnOffset: (logicalColumn: number) => number | null;
  getVisibleOffset: (visibleIndex: number) => number | null;
  getLogicalColumnAtOffset: (offset: number) => number | null;
  getNextVisibleColumn: (logicalColumn: number) => number | null;
  getPreviousVisibleColumn: (logicalColumn: number) => number | null;
  getVisibleColumnsInViewport: (
    offset: number,
    viewportWidth: number,
    overscan?: number,
  ) => VisibleColumn[];
  getTotalWidth: () => number;
};

type AxisInterval = {
  start: number;
  end: number;
};

type AxisLabels = {
  count: string;
  defaultSize: string;
  hiddenItem: string;
  overrideIndex: string;
  overrideSize: string;
  totalExtent: string;
};

type VisibleSegment = {
  start: number;
  end: number;
  visibleStart: number;
  offsetStart: number;
  extent: number;
  overrideIndexes: number[];
  overrideSizes: number[];
  overrideOffsets: number[];
  cumulativeDeltas: number[];
};

type AxisVisibleEntry = {
  logicalIndex: number;
  visibleIndex: number;
  offset: number;
  size: number;
};

type AxisVisibilityEngine = {
  readonly count: number;
  readonly visibleCount: number;
  isVisible: (logicalIndex: number) => boolean;
  getVisibleIndex: (logicalIndex: number) => number | null;
  getLogicalIndex: (visibleIndex: number) => number | null;
  getVisibleEntry: (logicalIndex: number) => AxisVisibleEntry | null;
  getBoundaryOffset: (logicalIndex: number) => number | null;
  getOffset: (logicalIndex: number) => number | null;
  getVisibleOffset: (visibleIndex: number) => number | null;
  getLogicalAtOffset: (offset: number) => number | null;
  getNextVisible: (logicalIndex: number) => number | null;
  getPreviousVisible: (logicalIndex: number) => number | null;
  getVisibleInViewport: <T>(
    offset: number,
    viewportExtent: number,
    overscan: number,
    mapEntry: (entry: AxisVisibleEntry) => T,
  ) => T[];
  getTotalExtent: () => number;
};

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer.`);
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer.`);
  }
}

function assertSafeExtent(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer.`);
  }
}

function lowerBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (values[middle]! < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function upperBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (values[middle]! <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function isLogicalIndex(logicalIndex: number, count: number): boolean {
  return Number.isSafeInteger(logicalIndex) && logicalIndex >= 0 && logicalIndex < count;
}

function normalizeHiddenIntervals(
  count: number,
  hiddenIndexes: Iterable<number>,
  hiddenIntervals: Iterable<AxisInterval>,
  hiddenItemLabel: string,
): AxisInterval[] {
  const intervals: AxisInterval[] = [];
  for (const index of hiddenIndexes) {
    assertNonNegativeInteger(index, hiddenItemLabel);
    if (index < count) intervals.push({ start: index, end: index });
  }
  for (const interval of hiddenIntervals) {
    assertNonNegativeInteger(interval.start, "Hidden interval start");
    assertNonNegativeInteger(interval.end, "Hidden interval end");
    const start = Math.min(interval.start, interval.end);
    const end = Math.min(count - 1, Math.max(interval.start, interval.end));
    if (start <= end) intervals.push({ start, end });
  }
  intervals.sort((left, right) => left.start - right.start || left.end - right.end);

  const normalized: AxisInterval[] = [];
  for (const interval of intervals) {
    const previous = normalized.at(-1);
    if (previous && interval.start <= previous.end + 1) {
      previous.end = Math.max(previous.end, interval.end);
    } else {
      normalized.push({ ...interval });
    }
  }
  return normalized;
}

function findSegmentByLogical(
  segments: readonly VisibleSegment[],
  logicalIndex: number,
): VisibleSegment | undefined {
  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const segment = segments[middle]!;
    if (logicalIndex < segment.start) high = middle - 1;
    else if (logicalIndex > segment.end) low = middle + 1;
    else return segment;
  }
  return undefined;
}

function findSegmentIndexByVisibleIndex(
  segments: readonly VisibleSegment[],
  visibleIndex: number,
): number {
  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const segment = segments[middle]!;
    const end = segment.visibleStart + segment.end - segment.start;
    if (visibleIndex < segment.visibleStart) high = middle - 1;
    else if (visibleIndex > end) low = middle + 1;
    else return middle;
  }
  return -1;
}

function findSegmentByVisibleIndex(
  segments: readonly VisibleSegment[],
  visibleIndex: number,
): VisibleSegment | undefined {
  const index = findSegmentIndexByVisibleIndex(segments, visibleIndex);
  return index >= 0 ? segments[index] : undefined;
}

function findSegmentByOffset(
  segments: readonly VisibleSegment[],
  offset: number,
): VisibleSegment | undefined {
  let low = 0;
  let high = segments.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const segment = segments[middle]!;
    if (offset < segment.offsetStart) high = middle - 1;
    else if (offset >= segment.offsetStart + segment.extent) low = middle + 1;
    else return segment;
  }
  return undefined;
}

function getDeltaBefore(segment: VisibleSegment, logicalIndex: number): number {
  const position = lowerBound(segment.overrideIndexes, logicalIndex) - 1;
  return position >= 0 ? segment.cumulativeDeltas[position]! : 0;
}

function getOffsetInSegment(
  segment: VisibleSegment,
  logicalIndex: number,
  defaultSize: number,
): number {
  return (
    segment.offsetStart +
    (logicalIndex - segment.start) * defaultSize +
    getDeltaBefore(segment, logicalIndex)
  );
}

function getSizeInSegment(
  segment: VisibleSegment,
  logicalIndex: number,
  defaultSize: number,
): number {
  const position = lowerBound(segment.overrideIndexes, logicalIndex);
  return segment.overrideIndexes[position] === logicalIndex
    ? segment.overrideSizes[position]!
    : defaultSize;
}

function createAxisVisibilityEngine(options: {
  count: number;
  defaultSize: number;
  overrides?: ReadonlyMap<number, number>;
  hiddenIndexes?: Iterable<number>;
  hiddenIntervals?: Iterable<AxisInterval>;
  labels: AxisLabels;
}): AxisVisibilityEngine {
  const { count, defaultSize, labels } = options;
  assertNonNegativeInteger(count, labels.count);
  assertPositiveInteger(defaultSize, labels.defaultSize);

  const hiddenIntervals = normalizeHiddenIntervals(
    count,
    options.hiddenIndexes ?? [],
    options.hiddenIntervals ?? [],
    labels.hiddenItem,
  );
  const segments: VisibleSegment[] = [];
  let start = 0;
  for (const hidden of hiddenIntervals) {
    if (start < hidden.start) {
      segments.push({
        start,
        end: hidden.start - 1,
        visibleStart: 0,
        offsetStart: 0,
        extent: 0,
        overrideIndexes: [],
        overrideSizes: [],
        overrideOffsets: [],
        cumulativeDeltas: [],
      });
    }
    start = hidden.end + 1;
  }
  if (start < count) {
    segments.push({
      start,
      end: count - 1,
      visibleStart: 0,
      offsetStart: 0,
      extent: 0,
      overrideIndexes: [],
      overrideSizes: [],
      overrideOffsets: [],
      cumulativeDeltas: [],
    });
  }

  const overrides = [...(options.overrides ?? new Map())]
    .map(([index, size]) => {
      assertNonNegativeInteger(index, labels.overrideIndex);
      assertPositiveInteger(size, labels.overrideSize);
      return { index, size };
    })
    .filter(({ index, size }) => index < count && size !== defaultSize)
    .sort((left, right) => left.index - right.index);

  let overridePointer = 0;
  let visibleCount = 0;
  let totalExtent = 0;
  for (const segment of segments) {
    while (
      overridePointer < overrides.length &&
      overrides[overridePointer]!.index < segment.start
    ) {
      overridePointer += 1;
    }
    segment.visibleStart = visibleCount;
    segment.offsetStart = totalExtent;
    let cumulativeDelta = 0;
    while (overridePointer < overrides.length && overrides[overridePointer]!.index <= segment.end) {
      const override = overrides[overridePointer]!;
      const overrideOffset =
        segment.offsetStart + (override.index - segment.start) * defaultSize + cumulativeDelta;
      segment.overrideOffsets.push(overrideOffset);
      segment.overrideIndexes.push(override.index);
      segment.overrideSizes.push(override.size);
      cumulativeDelta += override.size - defaultSize;
      segment.cumulativeDeltas.push(cumulativeDelta);
      overridePointer += 1;
    }
    const span = segment.end - segment.start + 1;
    segment.extent = span * defaultSize + cumulativeDelta;
    assertSafeExtent(segment.extent, labels.totalExtent);
    visibleCount += span;
    totalExtent += segment.extent;
    assertSafeExtent(totalExtent, labels.totalExtent);
  }
  const segmentStarts = segments.map((segment) => segment.start);

  function getVisibleEntry(logicalIndex: number): AxisVisibleEntry | null {
    if (!isLogicalIndex(logicalIndex, count)) return null;
    const segment = findSegmentByLogical(segments, logicalIndex);
    if (!segment) return null;
    return {
      logicalIndex,
      visibleIndex: segment.visibleStart + logicalIndex - segment.start,
      offset: getOffsetInSegment(segment, logicalIndex, defaultSize),
      size: getSizeInSegment(segment, logicalIndex, defaultSize),
    };
  }

  function getLogicalIndex(visibleIndex: number): number | null {
    if (!Number.isSafeInteger(visibleIndex) || visibleIndex < 0 || visibleIndex >= visibleCount) {
      return null;
    }
    const segment = findSegmentByVisibleIndex(segments, visibleIndex);
    return segment ? segment.start + visibleIndex - segment.visibleStart : null;
  }

  function getLogicalAtOffset(offset: number): number | null {
    if (!Number.isFinite(offset) || offset < 0 || offset >= totalExtent) return null;
    const segment = findSegmentByOffset(segments, offset);
    if (!segment) return null;
    if (segment.overrideOffsets.length === 0) {
      return segment.start + Math.floor((offset - segment.offsetStart) / defaultSize);
    }
    const position = upperBound(segment.overrideOffsets, offset) - 1;
    if (position < 0) {
      return segment.start + Math.floor((offset - segment.offsetStart) / defaultSize);
    }
    const overrideEnd = segment.overrideOffsets[position]! + segment.overrideSizes[position]!;
    if (offset < overrideEnd) {
      return segment.overrideIndexes[position]!;
    }
    return (
      segment.overrideIndexes[position]! + 1 + Math.floor((offset - overrideEnd) / defaultSize)
    );
  }

  function getBoundaryOffset(logicalIndex: number): number | null {
    if (!Number.isSafeInteger(logicalIndex) || logicalIndex < 0 || logicalIndex > count) {
      return null;
    }
    if (logicalIndex === 0) return 0;
    if (logicalIndex === count) return totalExtent;

    const containingSegment = findSegmentByLogical(segments, logicalIndex);
    if (containingSegment) {
      return getOffsetInSegment(containingSegment, logicalIndex, defaultSize);
    }

    const insertion = lowerBound(segmentStarts, logicalIndex);
    const previous = insertion > 0 ? segments[insertion - 1] : undefined;
    return previous ? previous.offsetStart + previous.extent : 0;
  }

  function getNextVisible(logicalIndex: number): number | null {
    if (!isLogicalIndex(logicalIndex, count)) return null;
    const next = findSegmentByLogical(segments, logicalIndex + 1);
    if (next) return logicalIndex + 1;
    const insertion = lowerBound(segmentStarts, logicalIndex + 1);
    return segments[insertion]?.start ?? null;
  }

  function getPreviousVisible(logicalIndex: number): number | null {
    if (!isLogicalIndex(logicalIndex, count)) return null;
    const previous = findSegmentByLogical(segments, logicalIndex - 1);
    if (previous) return logicalIndex - 1;
    const insertion = lowerBound(segmentStarts, logicalIndex);
    return insertion > 0 ? segments[insertion - 1]!.end : null;
  }

  return {
    count,
    visibleCount,
    isVisible(logicalIndex) {
      return getVisibleEntry(logicalIndex) !== null;
    },
    getVisibleIndex(logicalIndex) {
      return getVisibleEntry(logicalIndex)?.visibleIndex ?? null;
    },
    getLogicalIndex,
    getVisibleEntry,
    getBoundaryOffset,
    getOffset(logicalIndex) {
      return getVisibleEntry(logicalIndex)?.offset ?? null;
    },
    getVisibleOffset(visibleIndex) {
      const logicalIndex = getLogicalIndex(visibleIndex);
      return logicalIndex === null ? null : (getVisibleEntry(logicalIndex)?.offset ?? null);
    },
    getLogicalAtOffset,
    getNextVisible,
    getPreviousVisible,
    getVisibleInViewport<T>(
      offset: number,
      viewportExtent: number,
      overscan: number,
      mapEntry: (entry: AxisVisibleEntry) => T,
    ): T[] {
      if (
        !Number.isFinite(offset) ||
        !Number.isFinite(viewportExtent) ||
        viewportExtent <= 0 ||
        totalExtent === 0
      ) {
        return [];
      }
      const startOffset = Math.max(0, offset);
      if (startOffset >= totalExtent) return [];
      const startLogical = getLogicalAtOffset(startOffset);
      const endOffset = Math.min(totalExtent, startOffset + viewportExtent);
      const logicalAtEndOffset = getLogicalAtOffset(endOffset);
      const endLogical =
        logicalAtEndOffset === null
          ? getLogicalIndex(visibleCount - 1)
          : getVisibleEntry(logicalAtEndOffset)?.offset === endOffset
            ? getPreviousVisible(logicalAtEndOffset)
            : logicalAtEndOffset;
      if (startLogical === null || endLogical === null) return [];
      const startIndex = getVisibleEntry(startLogical)?.visibleIndex ?? null;
      const endIndex = getVisibleEntry(endLogical)?.visibleIndex ?? null;
      if (startIndex === null || endIndex === null) return [];
      const normalizedOverscan = Number.isFinite(overscan) ? Math.max(0, Math.floor(overscan)) : 0;
      const items: T[] = [];
      const first = Math.max(0, startIndex - normalizedOverscan);
      const last = Math.min(visibleCount - 1, endIndex + normalizedOverscan);
      let segmentIndex = findSegmentIndexByVisibleIndex(segments, first);
      let visibleIndex = first;
      while (visibleIndex <= last && segmentIndex >= 0 && segmentIndex < segments.length) {
        const segment = segments[segmentIndex]!;
        const segmentVisibleEnd = segment.visibleStart + segment.end - segment.start;
        const segmentLastVisible = Math.min(last, segmentVisibleEnd);
        let logicalIndex = segment.start + (visibleIndex - segment.visibleStart);
        let itemOffset = getOffsetInSegment(segment, logicalIndex, defaultSize);
        const { overrideIndexes, overrideSizes } = segment;
        let pointer =
          overrideIndexes.length > 0
            ? lowerBound(overrideIndexes, logicalIndex)
            : overrideIndexes.length;
        while (visibleIndex <= segmentLastVisible) {
          let size = defaultSize;
          if (pointer < overrideIndexes.length && overrideIndexes[pointer] === logicalIndex) {
            size = overrideSizes[pointer]!;
            pointer += 1;
          }
          items.push(mapEntry({ logicalIndex, visibleIndex, offset: itemOffset, size }));
          itemOffset += size;
          logicalIndex += 1;
          visibleIndex += 1;
        }
        segmentIndex += 1;
      }
      return items;
    },
    getTotalExtent: () => totalExtent,
  };
}

function toVisibleRow(entry: AxisVisibleEntry): VisibleRow {
  return {
    logicalRow: entry.logicalIndex,
    visibleIndex: entry.visibleIndex,
    offset: entry.offset,
    height: entry.size,
  };
}

function toVisibleColumn(entry: AxisVisibleEntry): VisibleColumn {
  return {
    logicalColumn: entry.logicalIndex,
    visibleIndex: entry.visibleIndex,
    offset: entry.offset,
    width: entry.size,
  };
}

export function createRowVisibilityIndex(options: {
  rowCount: number;
  defaultRowHeight: number;
  rowHeights?: ReadonlyMap<number, number>;
  hiddenRows?: Iterable<number>;
  hiddenIntervals?: Iterable<HiddenRowInterval>;
}): RowVisibilityIndex {
  const engine = createAxisVisibilityEngine({
    count: options.rowCount,
    defaultSize: options.defaultRowHeight,
    overrides: options.rowHeights,
    hiddenIndexes: options.hiddenRows,
    hiddenIntervals: options.hiddenIntervals,
    labels: {
      count: "Row count",
      defaultSize: "Default row height",
      hiddenItem: "Hidden row",
      overrideIndex: "Row height index",
      overrideSize: "Row height",
      totalExtent: "Total row height",
    },
  });

  return {
    rowCount: engine.count,
    visibleRowCount: engine.visibleCount,
    isRowVisible: engine.isVisible,
    getVisibleIndex: engine.getVisibleIndex,
    getLogicalRow: engine.getLogicalIndex,
    getVisibleRow(logicalRow) {
      const entry = engine.getVisibleEntry(logicalRow);
      return entry ? toVisibleRow(entry) : null;
    },
    getBoundaryOffset: engine.getBoundaryOffset,
    getRowOffset: engine.getOffset,
    getVisibleOffset: engine.getVisibleOffset,
    getLogicalRowAtOffset: engine.getLogicalAtOffset,
    getNextVisibleRow: engine.getNextVisible,
    getPreviousVisibleRow: engine.getPreviousVisible,
    getVisibleRowsInViewport(offset, viewportHeight, overscan = 0) {
      return engine.getVisibleInViewport(offset, viewportHeight, overscan, toVisibleRow);
    },
    getTotalHeight: engine.getTotalExtent,
  };
}

export function createColumnVisibilityIndex(options: {
  columnCount: number;
  defaultColumnWidth: number;
  columnWidths?: ReadonlyMap<number, number>;
  hiddenColumns?: Iterable<number>;
  hiddenIntervals?: Iterable<HiddenColumnInterval>;
}): ColumnVisibilityIndex {
  const engine = createAxisVisibilityEngine({
    count: options.columnCount,
    defaultSize: options.defaultColumnWidth,
    overrides: options.columnWidths,
    hiddenIndexes: options.hiddenColumns,
    hiddenIntervals: options.hiddenIntervals,
    labels: {
      count: "Column count",
      defaultSize: "Default column width",
      hiddenItem: "Hidden column",
      overrideIndex: "Column width index",
      overrideSize: "Column width",
      totalExtent: "Total column width",
    },
  });

  return {
    columnCount: engine.count,
    visibleColumnCount: engine.visibleCount,
    isColumnVisible: engine.isVisible,
    getVisibleIndex: engine.getVisibleIndex,
    getLogicalColumn: engine.getLogicalIndex,
    getVisibleColumn(logicalColumn) {
      const entry = engine.getVisibleEntry(logicalColumn);
      return entry ? toVisibleColumn(entry) : null;
    },
    getBoundaryOffset: engine.getBoundaryOffset,
    getColumnOffset: engine.getOffset,
    getVisibleOffset: engine.getVisibleOffset,
    getLogicalColumnAtOffset: engine.getLogicalAtOffset,
    getNextVisibleColumn: engine.getNextVisible,
    getPreviousVisibleColumn: engine.getPreviousVisible,
    getVisibleColumnsInViewport(offset, viewportWidth, overscan = 0) {
      return engine.getVisibleInViewport(offset, viewportWidth, overscan, toVisibleColumn);
    },
    getTotalWidth: engine.getTotalExtent,
  };
}
