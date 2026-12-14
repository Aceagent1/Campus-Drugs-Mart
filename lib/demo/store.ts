/**
 * Tour progress helpers for demo mode (owner: B9 DEMO).
 *
 * Pure and client-safe: these functions only convert between the progress
 * shape and its JSON string form. Persistence itself (localStorage) is done
 * by the DemoShell component, which reads/writes `DEMO_TOUR_STORAGE_KEY`.
 * Loading is tolerant: corrupt or shape-mismatched stored data yields an
 * empty progress instead of throwing, so a stale browser entry can never
 * break the demo page.
 */

import {
  DEMO_TOUR_STEPS,
  evaluateDemoCheck,
  type DemoTourState,
  type DemoTourStep,
} from "./tour";

export const DEMO_TOUR_STORAGE_KEY = "cdm-demo-tour-v1";

export interface DemoTourProgress {
  /** Step ids the visitor has completed (task passed, or step confirmed). */
  completedStepIds: string[];
  /** Step the visitor is currently on, if any. */
  currentStepId: string | null;
  /** True when the visitor pressed Skip (the panel hides; Resume clears it). */
  dismissed: boolean;
  /** ISO timestamp of the last change, or null before the first change. */
  updatedAt: string | null;
}

export function emptyTourProgress(): DemoTourProgress {
  return { completedStepIds: [], currentStepId: null, dismissed: false, updatedAt: null };
}

/** Parse a stored JSON string into progress. Invalid input → empty progress. */
export function loadTourProgress(raw: string | null | undefined): DemoTourProgress {
  if (!raw) return emptyTourProgress();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return emptyTourProgress();
    }
    const value = parsed as Record<string, unknown>;
    const completed = Array.isArray(value.completedStepIds)
      ? value.completedStepIds.filter((id): id is string => typeof id === "string")
      : [];
    return {
      completedStepIds: [...new Set(completed)],
      currentStepId: typeof value.currentStepId === "string" ? value.currentStepId : null,
      dismissed: value.dismissed === true,
      updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    };
  } catch {
    return emptyTourProgress();
  }
}

/** Serialise progress for storage. The component owns the actual write. */
export function saveTourProgress(progress: DemoTourProgress): string {
  return JSON.stringify(progress);
}

/** Mark a step complete (idempotent) and point `currentStepId` at the next step. */
export function markStepComplete(
  progress: DemoTourProgress,
  stepId: string,
  nowIso: string,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): DemoTourProgress {
  const completedStepIds = progress.completedStepIds.includes(stepId)
    ? progress.completedStepIds
    : [...progress.completedStepIds, stepId];
  const next = { ...progress, completedStepIds, updatedAt: nowIso };
  return { ...next, currentStepId: nextStep(next, steps)?.id ?? null };
}

/** Hide the tour panel (Skip). Completion state is preserved for Resume. */
export function dismissTour(progress: DemoTourProgress, nowIso: string): DemoTourProgress {
  return { ...progress, dismissed: true, updatedAt: nowIso };
}

/** Show the tour panel again (Resume) at the first incomplete step. */
export function resumeTour(
  progress: DemoTourProgress,
  nowIso: string,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): DemoTourProgress {
  const resumed = { ...progress, dismissed: false, updatedAt: nowIso };
  return { ...resumed, currentStepId: nextStep(resumed, steps)?.id ?? null };
}

/** First step not yet completed, or null when every step is complete. */
export function nextStep(
  progress: DemoTourProgress,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): DemoTourStep | null {
  return steps.find((step) => !progress.completedStepIds.includes(step.id)) ?? null;
}

/** The step the visitor is on: the stored current step if still valid, else the next incomplete one. */
export function currentStep(
  progress: DemoTourProgress,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): DemoTourStep | null {
  if (progress.currentStepId) {
    const found = steps.find((step) => step.id === progress.currentStepId);
    if (found) return found;
  }
  return nextStep(progress, steps);
}

/** True when every step is completed. */
export function isComplete(
  progress: DemoTourProgress,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): boolean {
  return steps.every((step) => progress.completedStepIds.includes(step.id));
}

/**
 * Sync progress from demo state: any step whose task predicate now passes is
 * marked complete. Returns the original object when nothing changed.
 */
export function completeStepsForState(
  progress: DemoTourProgress,
  state: DemoTourState,
  nowIso: string,
  steps: readonly DemoTourStep[] = DEMO_TOUR_STEPS
): DemoTourProgress {
  let next = progress;
  for (const step of steps) {
    if (step.task && evaluateDemoCheck(step.task.check, state)) {
      next = markStepComplete(next, step.id, nowIso, steps);
    }
  }
  // markStepComplete stamps updatedAt even for an already-complete step;
  // restore the original stamp when completion didn't actually change.
  if (next.completedStepIds.length === progress.completedStepIds.length) {
    return progress;
  }
  return next;
}
