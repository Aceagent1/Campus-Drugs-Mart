"use client";

import { useEffect } from "react";
import { FLIGHT_EVENT, type FlightDetail } from "@/lib/cart-flight";

/**
 * Add-to-cart chip animation using the Web Animations API.
 * No animation library, so it adds zero JS to the initial bundle.
 */
export function FlightLayer() {
  useEffect(() => {
    const onFlight = (event: Event) => {
      const detail = (event as CustomEvent<FlightDetail>).detail;
      if (!detail) return;
      const chip = document.createElement("span");
      chip.setAttribute("aria-hidden", "true");
      chip.style.cssText = [
        "position:fixed",
        "left:0",
        "top:0",
        "z-index:70",
        "width:2rem",
        "height:2rem",
        "border-radius:0.5rem",
        "border:2px solid var(--mint)",
        "background:var(--accent)",
        "box-shadow:0 8px 20px -6px rgba(255,107,74,0.8)",
        "pointer-events:none",
        "will-change:transform,opacity",
      ].join(";");
      document.body.appendChild(chip);

      const fromX = detail.fromX - 16;
      const fromY = detail.fromY - 16;
      const toX = detail.toX - 16;
      const toY = detail.toY - 16;

      const animation = chip.animate(
        [
          { transform: `translate(${fromX}px, ${fromY}px) scale(1) rotate(0deg)`, opacity: 1 },
          { transform: `translate(${toX}px, ${toY}px) scale(0.3) rotate(160deg)`, opacity: 0.2 },
        ],
        { duration: 580, easing: "cubic-bezier(0.32, 0, 0.2, 1)", fill: "forwards" },
      );
      animation.onfinish = () => chip.remove();
      animation.oncancel = () => chip.remove();
    };

    window.addEventListener(FLIGHT_EVENT, onFlight);
    return () => window.removeEventListener(FLIGHT_EVENT, onFlight);
  }, []);

  return null;
}
