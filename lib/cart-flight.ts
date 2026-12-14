/** Add-to-cart flight: a tiny event bus between the add button and the global flight layer. */

export const FLIGHT_EVENT = "cdm:fly-to-cart";

export interface FlightDetail {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export function flyToCart(source: HTMLElement | null): void {
  if (!source || typeof window === "undefined") return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const target = document.getElementById("cart-button");
  if (!target) return;

  const from = source.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const detail: FlightDetail = {
    fromX: from.left + from.width / 2,
    fromY: from.top + from.height / 2,
    toX: to.left + to.width / 2,
    toY: to.top + to.height / 2,
  };
  window.dispatchEvent(new CustomEvent<FlightDetail>(FLIGHT_EVENT, { detail }));
}
