import { useCallback, useState } from 'react';
import { getBusinessRepository } from '@/repositories';
import { useRole, useSession } from '@/stores/sessionStore';
import { filterOf, scopeOf, txDivisionOf, viewOf } from '@/stores/divisionStore';
import { can, type Permission } from '@/types/roles';
import { todayEpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import type { Division } from '@/features/accounting/ledger';
import type { Ctx } from '@/features/workflows/context';

/**
 * The signed-in user's business, role, divisions and a workflow-context factory. The furniture mode
 * (Combined / New / Old) is the owner's app-wide setting on the business document: it filters every
 * query (`division`) and limits which division new records may go to (`ctx(...).divisions`).
 */
export function useBiz() {
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const business = session.business!;
  const allowed: Division[] = session.member?.divisions ?? ['NEW', 'OLD'];
  const view = viewOf(business.furnitureMode, allowed);
  const scopeKey = scopeOf(view, allowed).join(',');
  const ctx = useCallback(async (division?: Division | null): Promise<Ctx> => ({
    repo: await getBusinessRepository(), businessId: business.id, uid: session.user.uid, role, today: todayEpochDay(),
    invoicePrefix: business.invoicePrefix || 'NEH', lowStockThreshold: business.lowStockThreshold,
    division: division === undefined ? txDivisionOf(view) : division, divisions: scopeKey.split(',') as Division[],
  }), [business.id, business.invoicePrefix, business.lowStockThreshold, session.user.uid, role, view, scopeKey]);
  return {
    session, business, role, bid: business.id, uid: session.user.uid,
    can: (p: Permission) => can(role, p),
    ctx,
    /** The app-wide furniture mode as it applies to this user. */
    view, allowed,
    /** Query filter for the current mode (null = combined). */
    division: filterOf(view),
    /** True in Combined mode for staff in both divisions (pooled money, shared expenses, transfers…). */
    both: view === 'ALL' && allowed.includes('NEW') && allowed.includes('OLD'),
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
 * Division for a new transaction form: fixed by the furniture mode (New / Old, or the only division
 * the user works in); in Combined mode it starts empty and the form must ask which one the record is.
 */
export function useTxDivision(initial: Division | null = null) {
  const session = useSession((s) => s.session)!;
  const member: Division[] = session.member?.divisions ?? ['NEW', 'OLD'];
  const view = viewOf(session.business?.furnitureMode, member);
  const allowed = scopeOf(view, member);
  const preset = initial ?? txDivisionOf(view) ?? (allowed.length === 1 ? allowed[0] : null);
  const [picked, setPicked] = useState<Division | null>(null);
  const division = (picked && allowed.includes(picked) ? picked : null) ?? preset;
  return { division, setDivision: setPicked, allowed, picker: { value: division, onChange: setPicked, allowed } };
}
