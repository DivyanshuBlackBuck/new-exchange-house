import { useCallback, useEffect, useState } from 'react';
import { getBusinessRepository } from '@/repositories';
import { useRole, useSession } from '@/stores/sessionStore';
import { filterOf, txDivisionOf, useDivision, viewsFor } from '@/stores/divisionStore';
import { can, type Permission } from '@/types/roles';
import { todayEpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import type { Division } from '@/features/accounting/ledger';
import type { Ctx } from '@/features/workflows/context';

/**
 * The signed-in user's business, role, divisions and a workflow-context factory. The division
 * switcher's choice flows into every new transaction; `ctx(division)` overrides it when a form in
 * the Combined view made the user pick the division explicitly.
 */
export function useBiz() {
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const business = session.business!;
  const allowed: Division[] = session.member?.divisions ?? ['NEW', 'OLD'];
  const view = useDivision((s) => s.view);
  const setView = useDivision((s) => s.set);
  const loadDivision = useDivision((s) => s.load);
  const allowedKey = allowed.join(',');
  useEffect(() => { loadDivision(session.user.uid, allowedKey.split(',') as Division[]); }, [session.user.uid, allowedKey, loadDivision]);
  const ctx = useCallback(async (division?: Division | null): Promise<Ctx> => ({
    repo: await getBusinessRepository(), businessId: business.id, uid: session.user.uid, role, today: todayEpochDay(),
    invoicePrefix: business.invoicePrefix || 'NEH', lowStockThreshold: business.lowStockThreshold,
    division: division === undefined ? txDivisionOf(view) : division, divisions: allowedKey.split(',') as Division[],
  }), [business.id, business.invoicePrefix, business.lowStockThreshold, session.user.uid, role, view, allowedKey]);
  return {
    session, business, role, bid: business.id, uid: session.user.uid,
    can: (p: Permission) => can(role, p),
    ctx,
    /** Division switcher state. */
    view, setView, views: viewsFor(allowed), allowed,
    /** Query filter for the current view (null = combined). */
    division: filterOf(view),
    /** True when the user works in both divisions (Combined view, shared expenses, transfers…). */
    both: allowed.includes('NEW') && allowed.includes('OLD'),
  };
}

/**
 * An operation id created once per form instance: retries and double taps re-use it, so the same
 * sale/payment can never be saved twice. `renew()` after a successful save starts a new one.
 */
export function useOperationId() {
  const [id, setId] = useState(newId);
  return { id, renew: () => setId(newId()) };
}

/**
 * Division for a new transaction form: preset from the switcher (NEW/OLD view, or the only
 * division the user works in); in the Combined view it starts empty and the form must ask.
 */
export function useTxDivision(initial: Division | null = null) {
  const view = useDivision((s) => s.view);
  const session = useSession((s) => s.session)!;
  const allowed: Division[] = session.member?.divisions ?? ['NEW', 'OLD'];
  const preset = initial ?? txDivisionOf(view) ?? (allowed.length === 1 ? allowed[0] : null);
  const [picked, setPicked] = useState<Division | null>(null);
  const division = picked ?? preset;
  return { division, setDivision: setPicked, allowed, picker: { value: division, onChange: setPicked, allowed } };
}
