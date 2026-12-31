import React, { useEffect, useMemo, useRef, useState } from "react";
import { useThemeStore } from "@/core/theme/useThemeStore";
import type { MapCategory, MapTreeNode, MemoryMetric } from "../logic/types";
import { GROUP_HEADER_HEIGHT, layoutTreemap, nodeMetricValue } from "../logic/map-treemap-layout";

export const CATEGORY_COLORS: Record<MapCategory, string> = {
  code: "#4A90D9",
  "read-only-data": "#50B86C",
  "read-write-data": "#E8943A",
  "zero-initialized-data": "#E05252",
  other: "#8494A8"
};

export const CATEGORY_LABELS: Record<MapCategory, string> = {
  code: "Code",
  "read-only-data": "RO Data",
  "read-write-data": "RW Data",
  "zero-initialized-data": "ZI Data",
  other: "Other"
};

export function displayTreeNodeName(node: MapTreeNode, isZh: boolean): string {
  if (node.kind === "root") return isZh ? "全部内存" : "All Memory";
  if (node.kind === "category") return CATEGORY_LABELS[node.category ?? "other"];
  return node.name;
}

function formatCompactBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function truncateLabel(text: string, tileWidth: number, charWidth = 6.6, minChars = 3): string {
  const maxChars = Math.max(minChars, Math.floor((tileWidth - 10) / charWidth));
  return text.length > maxChars ? `${text.slice(0, Math.max(1, maxChars - 1))}…` : text;
}

function showTileLabel(w: number, h: number): boolean {
  return w >= 46 && h >= 20;
}

function showTileSize(w: number, h: number): boolean {
  return w >= 56 && h >= 40;
}

export interface MapTreemapProps {
  root: MapTreeNode | null;
  totalMetricBytes: number;
  metric: MemoryMetric;
  query: string;
  selectedNodeId: string | null;
  isZh: boolean;
  svgRef: React.RefObject<SVGSVGElement | null>;
  onSelect: (node: MapTreeNode) => void;
  onDrilldown: (node: MapTreeNode) => void;
}

interface HoverState {
  node: MapTreeNode;
  x: number;
  y: number;
}

export const MapTreemap: React.FC<MapTreemapProps> = ({
  root,
  totalMetricBytes,
  metric,
  query,
  selectedNodeId,
  isZh,
  svgRef,
  onSelect,
  onDrilldown
}) => {
  const theme = useThemeStore((s) => s.theme);
  const isDark = theme === "dark";

  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 720, height: 420 });
  const [hovered, setHovered] = useState<HoverState | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.max(280, Math.floor(rect.width));
      const nextH = Math.max(240, Math.floor(rect.height));
      setSize((prev) => (prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }));
    };
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => layoutTreemap(root, metric, size.width, size.height, root?.kind === "root"),
    [root, metric, size.width, size.height]
  );

  const groupsWithTiles = useMemo(
    () => new Set(layout.tiles.map((tile) => tile.parentId)),
    [layout.tiles]
  );

  const { searchMatches, ancestorsOfMatches } = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matches = new Set<string>();
    const ancestors = new Set<string>();
    if (!normalized || !root) return { searchMatches: matches, ancestorsOfMatches: ancestors };

    const findMatches = (node: MapTreeNode, parents: string[]) => {
      const matched =
        node.name.toLowerCase().includes(normalized) ||
        node.sectionNames.some((sec) => sec.toLowerCase().includes(normalized));
      if (matched) {
        matches.add(node.id);
        for (const pid of parents) ancestors.add(pid);
      }
      if (node.children.length > 0) {
        const nextParents = [...parents, node.id];
        for (const child of node.children) findMatches(child, nextParents);
      }
    };
    findMatches(root, []);
    return { searchMatches: matches, ancestorsOfMatches: ancestors };
  }, [query, root]);

  const hasQuery = query.trim().length > 0;

  const isDimmed = (node: MapTreeNode): boolean => {
    if (!hasQuery) return false;
    return !searchMatches.has(node.id) && !ancestorsOfMatches.has(node.id);
  };

  const handleTileMove = (event: React.MouseEvent, node: MapTreeNode) => {
    const host = hostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    setHovered({
      node,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    });
  };

  const handleTileClick = (node: MapTreeNode) => {
    onSelect(node);
    if (node.children.length > 0) onDrilldown(node);
  };

  const handleGroupClick = (node: MapTreeNode) => {
    onSelect(node);
    onDrilldown(node);
  };

  const groupBgFill = isDark ? "rgba(255, 255, 255, 0.045)" : "rgba(15, 40, 80, 0.055)";
  const groupStroke = isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 40, 80, 0.12)";
  const groupLabelFill = isDark ? "#c8d4e6" : "#3b4c63";
  const selectedStroke = isDark ? "#ffffff" : "#0f172a";

  const viewTotalBytes = root ? nodeMetricValue(root, metric) : 0;

  const tooltipStyle = useMemo<React.CSSProperties>(() => {
    if (!hovered) return {};
    const flipX = hovered.x > size.width * 0.62;
    const flipY = hovered.y > size.height * 0.72;
    return {
      left: `${hovered.x + (flipX ? -12 : 14)}px`,
      top: `${hovered.y + (flipY ? -12 : 16)}px`,
      transform: `translate(${flipX ? "-100%" : "0"}, ${flipY ? "-100%" : "0"})`
    };
  }, [hovered, size.width, size.height]);

  return (
    <div
      ref={hostRef}
      className="relative h-full w-full min-h-[260px] overflow-hidden bg-[var(--bg-surface)] select-none"
      onMouseLeave={() => setHovered(null)}
    >
      {layout.groups.length > 0 ? (
        <svg
          ref={svgRef}
          className="absolute inset-0 block h-full w-full"
          viewBox={`0 0 ${size.width} ${size.height}`}
          role="img"
          aria-label={isZh ? "固件内存 Treemap 可视化" : "Firmware Memory Treemap"}
        >
          {/* Level 1 Groups */}
          {layout.groups.map((group) => {
            const hasChildren = groupsWithTiles.has(group.node.id);
            const selected = selectedNodeId === group.node.id;
            const dimmed = isDimmed(group.node);
            const color = CATEGORY_COLORS[group.node.category ?? "other"] ?? CATEGORY_COLORS.other;
            const value = nodeMetricValue(group.node, metric);
            const name = displayTreeNodeName(group.node, isZh);

            return (
              <g
                key={group.node.id}
                className={hasChildren ? "group cursor-pointer" : "tile cursor-pointer"}
                onClick={() => (hasChildren ? handleGroupClick(group.node) : handleTileClick(group.node))}
              >
                <rect
                  x={group.x}
                  y={group.y}
                  width={group.width}
                  height={group.height}
                  rx={hasChildren ? 5 : 4}
                  ry={hasChildren ? 5 : 4}
                  fill={hasChildren ? groupBgFill : color}
                  stroke={selected ? selectedStroke : hasChildren ? groupStroke : "rgba(255,255,255,0.18)"}
                  strokeWidth={selected ? 2 : 1}
                  opacity={dimmed ? 0.28 : 1}
                  style={{ transition: "opacity 0.12s, stroke 0.12s" }}
                  onMouseEnter={(e) => handleTileMove(e, group.node)}
                  onMouseMove={(e) => handleTileMove(e, group.node)}
                  onMouseLeave={() => setHovered(null)}
                />

                {hasChildren ? (
                  <text
                    className="group-label pointer-events-none"
                    x={group.x + 6}
                    y={group.y + GROUP_HEADER_HEIGHT / 2 + 1}
                    dominantBaseline="middle"
                    fill={groupLabelFill}
                    fontSize={11}
                    fontWeight={700}
                    opacity={dimmed ? 0.45 : 1}
                  >
                    {truncateLabel(`${name} · ${formatCompactBytes(value)}`, group.width, 6.2, 6)}
                  </text>
                ) : (
                  <>
                    {showTileLabel(group.width, group.height) && (
                      <text
                        className="tile-label pointer-events-none"
                        x={group.x + group.width / 2}
                        y={group.y + group.height / 2 - (showTileSize(group.width, group.height) ? 7 : 0)}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="#ffffff"
                        fontSize={12}
                        fontWeight={700}
                        style={{
                          paintOrder: "stroke",
                          stroke: "rgba(0,0,0,0.28)",
                          strokeWidth: "2px",
                          strokeLinejoin: "round"
                        }}
                      >
                        {truncateLabel(name, group.width)}
                      </text>
                    )}
                    {showTileSize(group.width, group.height) && (
                      <text
                        className="tile-size pointer-events-none"
                        x={group.x + group.width / 2}
                        y={group.y + group.height / 2 + 10}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="rgba(255,255,255,0.85)"
                        fontSize={10}
                        fontWeight={500}
                      >
                        {formatCompactBytes(value)}
                      </text>
                    )}
                  </>
                )}
              </g>
            );
          })}

          {/* Level 2 Tiles */}
          {layout.tiles.map((tile) => {
            const selected = selectedNodeId === tile.node.id;
            const dimmed = isDimmed(tile.node);
            const color = CATEGORY_COLORS[tile.node.category ?? "other"] ?? CATEGORY_COLORS.other;
            const value = nodeMetricValue(tile.node, metric);
            const name = displayTreeNodeName(tile.node, isZh);

            return (
              <g
                key={tile.node.id}
                className="tile cursor-pointer"
                onClick={() => handleTileClick(tile.node)}
              >
                <rect
                  x={tile.x}
                  y={tile.y}
                  width={tile.width}
                  height={tile.height}
                  rx={4}
                  ry={4}
                  fill={color}
                  stroke={selected ? selectedStroke : "rgba(255,255,255,0.18)"}
                  strokeWidth={selected ? 2 : 1}
                  opacity={dimmed ? 0.25 : 1}
                  style={{ transition: "opacity 0.12s, stroke 0.12s" }}
                  onMouseEnter={(e) => handleTileMove(e, tile.node)}
                  onMouseMove={(e) => handleTileMove(e, tile.node)}
                  onMouseLeave={() => setHovered(null)}
                />
                {showTileLabel(tile.width, tile.height) && (
                  <text
                    className="tile-label pointer-events-none"
                    x={tile.x + tile.width / 2}
                    y={tile.y + tile.height / 2 - (showTileSize(tile.width, tile.height) ? 7 : 0)}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="#ffffff"
                    fontSize={12}
                    fontWeight={700}
                    style={{
                      paintOrder: "stroke",
                      stroke: "rgba(0,0,0,0.28)",
                      strokeWidth: "2px",
                      strokeLinejoin: "round"
                    }}
                  >
                    {truncateLabel(name, tile.width)}
                  </text>
                )}
                {showTileSize(tile.width, tile.height) && (
                  <text
                    className="tile-size pointer-events-none"
                    x={tile.x + tile.width / 2}
                    y={tile.y + tile.height / 2 + 10}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="rgba(255,255,255,0.85)"
                    fontSize={10}
                    fontWeight={500}
                  >
                    {formatCompactBytes(value)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      ) : (
        <div className="flex h-full min-h-[260px] items-center justify-center text-xs text-[var(--text-muted)]">
          {isZh ? "当前指标下暂无可展示的内存数据" : "No memory allocations for the selected metric"}
        </div>
      )}

      {/* Floating Tooltip */}
      {hovered && (
        <div
          className="pointer-events-none absolute z-20 max-w-[320px] rounded-md border border-[var(--border-default)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-secondary)] shadow-[var(--shadow-md)]"
          style={tooltipStyle}
        >
          <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <span
              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ background: CATEGORY_COLORS[hovered.node.category ?? "other"] }}
            />
            <span className="truncate">{displayTreeNodeName(hovered.node, isZh)}</span>
          </div>
          <div className="font-mono-tabular mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
            <span>{CATEGORY_LABELS[hovered.node.category ?? "other"]}</span>
            <span>·</span>
            <span className="font-semibold text-[var(--text-primary)]">
              {formatCompactBytes(nodeMetricValue(hovered.node, metric))}
            </span>
            {totalMetricBytes > 0 && (
              <span className="text-[var(--text-link)]">
                ({((nodeMetricValue(hovered.node, metric) / totalMetricBytes) * 100).toFixed(2)}%{" "}
                {isZh ? "总占比" : "of total"})
              </span>
            )}
          </div>
          {root && root.kind !== "root" && viewTotalBytes > 0 && (
            <div className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
              {isZh ? "当前视图占比" : "Of current view"}:{" "}
              {((nodeMetricValue(hovered.node, metric) / viewTotalBytes) * 100).toFixed(2)}%
            </div>
          )}
          <div className="font-mono-tabular mt-0.5 text-[10px] text-[var(--text-muted)]">
            Flash {formatCompactBytes(hovered.node.totals.flashBytes)} · RAM{" "}
            {formatCompactBytes(hovered.node.totals.ramBytes)}
          </div>
          <div className="mt-1 text-[10px] text-[var(--text-muted)]">
            {hovered.node.children.length > 0
              ? isZh
                ? "点击下钻查看内部组成"
                : "Click to drill down"
              : isZh
                ? "点击查看符号详情"
                : "Click to inspect details"}
          </div>
        </div>
      )}
    </div>
  );
};
