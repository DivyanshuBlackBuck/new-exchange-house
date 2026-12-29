import type { Division } from '@/features/accounting/ledger';
import type { FurnitureMode } from '@/types/models';

/**
 * The app-wide furniture mode: Combined (whole business), New furniture or Old furniture. It is ONE
 * setting for the whole business, chosen by the owner in Settings and stored on the business
 * document in Firestore (live for every member) — no screen keeps its own. Staff limited to one
 * division always work in that division only.
 */
export type DivisionView = FurnitureMode;

/** The view a member actually gets: the business mode, narrowed to the divisions they work in. */
export function viewOf(mode: FurnitureMode | undefined, allowed: Division[]): DivisionView {
  if (allowed.length === 1) return allowed[0];
  const m = mode ?? 'ALL';
  return m === 'ALL' || allowed.includes(m) ? m : 'ALL';
}
/** Divisions in scope for the view: what lists show and what new records may be saved to. */
export const scopeOf = (view: DivisionView, allowed: Division[]): Division[] => (view === 'ALL' ? allowed : [view]);
/** Division for transactions from the current view: null in Combined (the form asks). */
export const txDivisionOf = (view: DivisionView): Division | null => (view === 'ALL' ? null : view);
/** Division filter for queries: null = combined. */
export const filterOf = (view: DivisionView): Division | null => (view === 'ALL' ? null : view);
