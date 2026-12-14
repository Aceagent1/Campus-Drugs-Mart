"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { VIA_HUB_STORAGE_KEY } from "@/components/hub/ViewWebsiteLink";
import { ArrowLeftIcon } from "@/components/ui/icons";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True when a hub-preview marker is present: the sessionStorage flag written
 * from the hub (value "1"), or `?via=hub` in the URL. Pure helper for tests.
 */
export function hasPreviewMarker(storageValue: string | null, search: string): boolean {
  if ((storageValue ?? "").trim().length > 0) return true;
  const raw = typeof search === "string" ? search : "";
  const queryIndex = raw.indexOf("?");
  const query = queryIndex > 0 ? raw.slice(queryIndex + 1) : raw;
  const hashIndex = query.indexOf("#");
  const clean = hashIndex >= 0 ? query.slice(0, hashIndex) : query;
  return new URLSearchParams(clean).get("via") === "hub";
}

/** Hub probe ok: flat `{authenticated:true}`, nested under `data`, or `data.hub`. */
function hubProbeOk(body: unknown): boolean {
  if (!isRecord(body)) return false;
  const data = isRecord(body.data) ? body.data : null;
  const nestedHub =
    (data && isRecord(data.hub) ? data.hub : null) ??
    (isRecord(body.hub) ? body.hub : null);
  const candidates: Record<string, unknown>[] = [];
  if (nestedHub) candidates.push(nestedHub);
  if (data) candidates.push(data);
  candidates.push(body);

  for (const candidate of candidates) {
    if (candidate.authenticated === true || candidate.adminVerified === true) return true;
  }
  // Mirrors useHubSession: an `ok:true` body with no explicit false counts.
  const hasExplicitFalse = candidates.some((candidate) => candidate.authenticated === false);
  if (!hasExplicitFalse) {
    for (const candidate of candidates) {
      if (candidate.authenticated === undefined && candidate.ok === true) return true;
    }
  }
  return false;
}

/** Admin probe ok: `{ok:true,data:{role:"admin"}}` or an authenticated admin shape. */
function adminProbeOk(body: unknown): boolean {
  if (!isRecord(body)) return false;
  const data = isRecord(body.data) ? body.data : null;
  const session =
    (data && isRecord(data.session) ? data.session : null) ??
    (isRecord(body.session) ? body.session : null);
  const effective = session ?? data ?? body;
  const role = effective.role;
  const roleOk = role === undefined || role === "admin" || role === "owner";

  if (effective.adminVerified === true || body.adminVerified === true) return true;
  if (effective.authenticated === true && roleOk) return true;
  if (body.authenticated === true && roleOk) return true;
  if (effective.verified === true && roleOk) return true;
  if (body.verified === true && roleOk) return true;
  if (body.ok === true && (role === "admin" || role === "owner")) return true;
  if (effective.ok === true && (role === "admin" || role === "owner")) return true;
  return false;
}

/**
 * True iff either session probe proves staff access. Handles flat and
 * `{data:{...}}` shapes defensively; errors/unknown bodies count as false.
 */
export function previewProbeOk(hubBody: unknown, adminBody: unknown): boolean {
  return hubProbeOk(hubBody) || adminProbeOk(adminBody);
}

async function fetchJson(path: string): Promise<unknown> {
  try {
    const res = await fetch(path);
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
}

/**
 * Slim "back to hub" strip shown only to signed-in staff previewing the shop
 * from the hub (D-024). Renders null on the server, on first paint, and for
 * every customer: no marker, no probe, no bar, no layout shift.
 */
export function HubPreviewBar() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    let cancelled = false;

    let storageValue: string | null = null;
    try {
      storageValue = window.sessionStorage.getItem(VIA_HUB_STORAGE_KEY);
    } catch {
      storageValue = null;
    }
    if (!hasPreviewMarker(storageValue, window.location.search)) return;

    void (async () => {
      const [hubBody, adminBody] = await Promise.all([
        fetchJson("/api/hub/session"),
        fetchJson("/api/admin/session"),
      ]);
      if (cancelled) return;

      if (!previewProbeOk(hubBody, adminBody)) {
        try {
          window.sessionStorage.removeItem(VIA_HUB_STORAGE_KEY);
        } catch {
          // Storage unavailable; bar simply stays hidden.
        }
        setShow(false);
        return;
      }

      try {
        window.sessionStorage.setItem(VIA_HUB_STORAGE_KEY, "1");
      } catch {
        // Bar still shows for this load via the marker we already read.
      }
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get("via") === "hub") {
          params.delete("via");
          const query = params.toString();
          const cleaned = query ? `?${query}` : "";
          window.history.replaceState(
            window.history.state,
            "",
            `${window.location.pathname}${cleaned}${window.location.hash}`,
          );
        }
      } catch {
        // URL cleanup is best-effort; the sessionStorage marker carries on.
      }
      setShow(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  if (!show) return null;

  return (
    <div className="border-b border-line bg-accent/10">
      <div className="mx-auto flex min-h-9 max-w-6xl items-center gap-3 px-3 sm:px-5">
        <Link
          href="/hub"
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 text-[11px] font-semibold text-accent transition hover:text-text active:scale-95"
        >
          <ArrowLeftIcon size={13} />
          Back to hub
        </Link>
        <p className="ml-auto text-right text-[11px] text-muted">
          You are previewing your shop — customers don&apos;t see this bar.
        </p>
      </div>
    </div>
  );
}

export default HubPreviewBar;
