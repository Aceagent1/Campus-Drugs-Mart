"use client";

import { PinIcon } from "@/components/ui/icons";
import type { LiveLocation } from "@/types";

const NODES: { id: string; x: number; y: number }[] = [
  { id: "B1", x: 92, y: 58 },
  { id: "B2", x: 142, y: 44 },
  { id: "B3", x: 198, y: 54 },
  { id: "B4", x: 252, y: 78 },
  { id: "G1", x: 104, y: 132 },
  { id: "G2", x: 164, y: 142 },
  { id: "G3", x: 232, y: 122 },
];

const SHOP = { x: 40, y: 150 };

export function CampusMap({
  hostelId,
  active,
  live,
}: {
  hostelId: string;
  active: boolean;
  live?: LiveLocation | null;
}) {
  const target = NODES.find((node) => node.id === hostelId) ?? NODES[0]!;
  const path = `M ${SHOP.x} ${SHOP.y} Q ${(SHOP.x + target.x) / 2} ${Math.min(SHOP.y, target.y) - 34} ${target.x} ${target.y}`;

  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <span className="text-xs font-medium">Campus route</span>
        <span className="flex items-center gap-1.5 text-[11px] text-muted">
          <span className={`live-dot h-2 w-2 rounded-full ${active ? "bg-mint" : "bg-muted"}`} />
          {active ? "On the way" : "Waiting"}
        </span>
      </div>
      <svg viewBox="0 0 300 190" className="h-auto w-full" role="img" aria-label="Illustrative campus delivery map">
        <defs>
          <pattern id="cdm-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="currentColor" strokeWidth="0.5" opacity="0.12" />
          </pattern>
        </defs>
        <rect width="300" height="190" fill="url(#cdm-grid)" className="text-text" />

        <path d={path} fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" className="text-muted" opacity="0.5" />
        <path d={path} fill="none" stroke="var(--mint)" strokeWidth="2.5" strokeLinecap="round" opacity="0.9" />

        {NODES.map((node) => {
          const selected = node.id === hostelId;
          return (
            <g key={node.id}>
              <circle
                cx={node.x}
                cy={node.y}
                r={selected ? 9 : 6}
                fill={selected ? "var(--accent)" : "var(--surface-2)"}
                stroke={selected ? "var(--accent)" : "var(--line)"}
                strokeWidth="1.5"
              />
              <text
                x={node.x}
                y={node.y + (selected ? 20 : 17)}
                textAnchor="middle"
                className="fill-current text-text"
                style={{ fontSize: 8, fontFamily: "var(--font-jetbrains)", opacity: selected ? 1 : 0.65 }}
              >
                {node.id}
              </text>
            </g>
          );
        })}

        <g>
          <rect x={SHOP.x - 14} y={SHOP.y - 10} width="28" height="20" rx="5" fill="var(--pine)" />
          <text x={SHOP.x} y={SHOP.y + 3} textAnchor="middle" style={{ fontSize: 7, fill: "var(--mint)", fontFamily: "var(--font-jetbrains)" }}>
            SHOP
          </text>
        </g>

        {active ? (
          <circle r="4" fill="var(--accent)">
            <animateMotion dur="5s" repeatCount="indefinite" path={path} />
          </circle>
        ) : null}

        {live ? (
          <g>
            <circle cx={target.x + 16} cy={target.y - 12} r="5" fill="var(--accent)" stroke="#ffffff" strokeWidth="1.5" />
            <text
              x={target.x + 16}
              y={target.y - 20}
              textAnchor="middle"
              style={{ fontSize: 7, fill: "var(--accent)", fontFamily: "var(--font-jetbrains)" }}
            >
              GPS
            </text>
          </g>
        ) : null}
      </svg>
      <p className="flex items-center gap-1.5 border-t border-line px-3 py-2 text-[11px] text-muted">
        <PinIcon size={12} />
        {live
          ? `Live GPS from delivery employee · ${live.lat.toFixed(4)}, ${live.lng.toFixed(4)} · ${live.at.slice(11, 19)}`
          : "Illustrative campus map — not GPS tracking."}
      </p>
    </div>
  );
}
