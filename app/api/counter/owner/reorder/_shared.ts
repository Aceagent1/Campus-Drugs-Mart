/**
 * Shared plumbing for the owner reorder routes: every route is hidden unless
 * AUTOMATION_ENABLED is on (suggestions-only automation, default OFF).
 */

import type { NextResponse } from "next/server";
import { flags } from "@/lib/inventory/flags";
import { counterJson } from "../../_shared";

/** Returns a 404 response when automation is off, otherwise null. */
export function automationGate(): NextResponse | null {
  if (!flags.automationEnabled) {
    return counterJson({ error: "Not found.", code: "NOT_FOUND" }, 404);
  }
  return null;
}
