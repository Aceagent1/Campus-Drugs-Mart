"use client";

import { useEffect } from "react";

const KEY = "cdm.referral.v1";

/** Stores a shared `?ref=CODE` landing link before the customer reaches checkout. */
export function ReferralCapture() {
  useEffect(() => {
    try {
      const ref = new URLSearchParams(window.location.search).get("ref");
      if (ref && ref.trim().length > 0) {
        window.localStorage.setItem(KEY, ref.trim().toUpperCase().slice(0, 20));
      }
    } catch {
      /* storage unavailable */
    }
  }, []);
  return null;
}

export function savedReferralCode(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearSavedReferralCode(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}
