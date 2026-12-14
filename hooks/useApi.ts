"use client";

import { useCallback, useEffect, useState } from "react";

/** Minimal data loader for the admin console. `url` must be stable per mount. */
export function useApi<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(url));

  const load = useCallback(async () => {
    if (!url) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(url, { cache: "no-store" });
      const payload = (await response.json()) as
        | { ok: true; data: T }
        | { ok: false; error: { message: string } };
      if (!response.ok || !payload.ok) {
        throw new Error(payload.ok ? "Request failed." : payload.error.message);
      }
      setData(payload.data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load data.");
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load]);

  return { data, error, loading, reload: load, setData };
}

export async function apiRequest<T>(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const response = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await response.json()) as
      | { ok: true; data: T }
      | { ok: false; error: { message: string } };
    if (!response.ok || !payload.ok) {
      return { ok: false, message: payload.ok ? "Request failed." : payload.error.message };
    }
    return payload;
  } catch (caught) {
    return { ok: false, message: caught instanceof Error ? caught.message : "Network problem." };
  }
}
