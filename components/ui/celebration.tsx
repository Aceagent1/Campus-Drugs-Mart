"use client";

import { useEffect, useState } from "react";

const COLORS = ["#ff5a36", "#7cf2b4", "#ffd166", "#8ecae6", "#f7aef8"];
const PIECES = Array.from({ length: 26 }, (_, index) => ({
  left: (index * 37) % 100,
  delay: (index % 9) * 60,
  duration: 1500 + (index % 7) * 180,
  color: COLORS[index % COLORS.length],
  rotate: (index * 47) % 360,
}));

/** One-shot confetti burst after placing an order. Pure CSS, no canvas. */
export function Celebration({ active }: { active: boolean }) {
  const [show, setShow] = useState(active);

  useEffect(() => {
    if (!active) return;
    setShow(true);
    const timer = window.setTimeout(() => setShow(false), 3200);
    return () => window.clearTimeout(timer);
  }, [active]);

  if (!show) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[80] overflow-hidden" aria-hidden="true">
      {PIECES.map((piece, index) => (
        <span
          key={index}
          className="confetti-piece"
          style={{
            left: `${piece.left}%`,
            backgroundColor: piece.color,
            animationDelay: `${piece.delay}ms`,
            animationDuration: `${piece.duration}ms`,
            transform: `rotate(${piece.rotate}deg)`,
          }}
        />
      ))}
    </div>
  );
}
