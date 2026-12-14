"use client";

/**
 * Dependency-free windowing for long item lists (B10 EFFICIENCY territory).
 *
 * Only the rows intersecting the scroll viewport (plus overscan rows) are
 * mounted; a tall spacer preserves the full scroll height. Rows have a
 * fixed height (`rowHeight`) and are absolutely positioned, so scrolling
 * a 2,000-item list touches a few dozen DOM nodes. `renderItem` output is
 * rendered as-is - buttons stay buttons, cards stay cards.
 *
 * With `columns > 1` each virtual row is a CSS grid row holding that many
 * items (used by the catalog picker cards); `columns` may be a function
 * of the measured container width for responsive grids.
 */

import React, { useEffect, useRef, useState } from "react";

export interface VirtualWindowInput {
  itemCount: number;
  rowHeight: number;
  scrollTop: number;
  viewportHeight: number;
  /** Extra rows rendered above/below the viewport. Default 3. */
  overscan?: number;
  /** Items per row. Default 1. */
  columns?: number;
}

export interface VirtualWindow {
  rowCount: number;
  /** First rendered row (inclusive). */
  startRow: number;
  /** One past the last rendered row. */
  endRow: number;
  /** First rendered item (inclusive). */
  startIndex: number;
  /** One past the last rendered item. */
  endIndex: number;
  /** Y offset of the first rendered row within the spacer. */
  offsetTop: number;
  totalHeight: number;
}

export function rowCountFor(itemCount: number, columns = 1): number {
  const cols = Math.max(1, Math.floor(columns) || 1);
  return Math.max(0, Math.ceil(Math.max(0, itemCount) / cols));
}

/** Pure window math - exported for tests (tests/efficiency). */
export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const rowHeight = Math.max(1, input.rowHeight);
  const columns = Math.max(1, Math.floor(input.columns ?? 1) || 1);
  const overscan = Math.max(0, Math.floor(input.overscan ?? 3) || 0);
  const itemCount = Math.max(0, Math.floor(input.itemCount) || 0);
  const rowCount = rowCountFor(itemCount, columns);
  const totalHeight = rowCount * rowHeight;

  if (rowCount === 0) {
    return { rowCount, startRow: 0, endRow: 0, startIndex: 0, endIndex: 0, offsetTop: 0, totalHeight: 0 };
  }

  const scrollTop = Math.max(0, input.scrollTop || 0);
  const viewportHeight = Math.max(0, input.viewportHeight || 0);
  const firstVisible = Math.floor(scrollTop / rowHeight);
  const lastVisible = Math.ceil((scrollTop + viewportHeight) / rowHeight);
  const startRow = Math.min(rowCount, Math.max(0, firstVisible - overscan));
  const endRow = Math.min(rowCount, Math.max(startRow, lastVisible + overscan));

  return {
    rowCount,
    startRow,
    endRow,
    startIndex: Math.min(itemCount, startRow * columns),
    endIndex: Math.min(itemCount, endRow * columns),
    offsetTop: startRow * rowHeight,
    totalHeight,
  };
}

export interface VirtualListProps<T> {
  items: readonly T[];
  rowHeight: number;
  /** Extra rows above/below the viewport. Default 3. */
  overscan?: number;
  /** Fixed number, or a function of measured container width (responsive grids). Default 1. */
  columns?: number | ((containerWidth: number) => number);
  /** Gap in px between grid columns (and below each row in grid mode). Default 0. */
  gap?: number;
  /** Container height (px number or CSS string). Default "480px". */
  height?: number | string;
  style?: React.CSSProperties;
  className?: string;
  ariaLabel?: string;
  /** When this changes, the scroll position resets to the top (e.g. a new filter). */
  resetKey?: string | number;
  /** Viewport height assumed before the container is measured. Default 560. */
  fallbackViewportHeight?: number;
  /** Wrap each rendered item in a role="listitem" box. Default false. */
  listSemantics?: boolean;
  getItemKey?: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
}

export function VirtualList<T>({
  items,
  rowHeight,
  overscan = 3,
  columns = 1,
  gap = 0,
  height = "480px",
  style,
  className,
  ariaLabel,
  resetKey,
  fallbackViewportHeight = 560,
  listSemantics = false,
  getItemKey,
  renderItem,
}: VirtualListProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(fallbackViewportHeight);
  const [containerWidth, setContainerWidth] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        setViewportHeight(rect.height);
        setContainerWidth(rect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (resetKey === undefined) return;
    const el = containerRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
  }, [resetKey]);

  useEffect(
    () => () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    },
    []
  );

  const handleScroll = () => {
    if (typeof requestAnimationFrame === "undefined") {
      setScrollTop(containerRef.current?.scrollTop ?? 0);
      return;
    }
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      setScrollTop(containerRef.current?.scrollTop ?? 0);
    });
  };

  const resolvedColumns = Math.max(
    1,
    Math.floor(typeof columns === "function" ? columns(containerWidth) : columns) || 1
  );
  const window_ = computeVirtualWindow({
    itemCount: items.length,
    rowHeight,
    scrollTop,
    viewportHeight,
    overscan,
    columns: resolvedColumns,
  });

  const rows: React.ReactNode[] = [];
  for (let row = window_.startRow; row < window_.endRow; row += 1) {
    const rowStart = row * resolvedColumns;
    const rowItems = items.slice(rowStart, rowStart + resolvedColumns);
    rows.push(
      <div
        key={row}
        style={{
          position: "absolute",
          top: row * rowHeight,
          left: 0,
          right: 0,
          height: rowHeight,
          paddingBottom: gap > 0 ? gap : undefined,
          boxSizing: "border-box",
          display: resolvedColumns > 1 ? "grid" : undefined,
          gridTemplateColumns:
            resolvedColumns > 1 ? `repeat(${resolvedColumns}, minmax(0, 1fr))` : undefined,
          gap: resolvedColumns > 1 && gap > 0 ? gap : undefined,
        }}
      >
        {rowItems.map((item, offset) => {
          const index = rowStart + offset;
          const key = getItemKey ? getItemKey(item, index) : ((item as { id?: string }).id ?? index);
          const rendered = renderItem(item, index);
          return listSemantics ? (
            <div key={String(key)} role="listitem" style={{ height: "100%", minWidth: 0 }}>
              {rendered}
            </div>
          ) : (
            <React.Fragment key={String(key)}>{rendered}</React.Fragment>
          );
        })}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      aria-label={ariaLabel}
      role={listSemantics ? "list" : undefined}
      className={className}
      style={{ height, overflowY: "auto", position: "relative", ...style }}
    >
      <div style={{ height: window_.totalHeight, position: "relative" }}>{rows}</div>
    </div>
  );
}
