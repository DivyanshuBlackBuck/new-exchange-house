import { useCallback, useState } from 'react';
import { getBusinessRepository } from '@/repositories';
import { useRole, useSession } from '@/stores/sessionStore';
import { can, type Permission } from '@/types/roles';
import { todayEpochDay } from '@/utils/dates';
import { newId } from '@/utils/ids';
import type { Ctx } from '@/features/workflows/context';

/** The signed-in user's business, role and a workflow context factory. Only used inside (main). */
export function useBiz() {
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const business = session.business!;
  const ctx = useCallback(async (): Promise<Ctx> => ({
    repo: await getBusinessRepository(), businessId: business.id, uid: session.user.uid, role, today: todayEpochDay(),
    invoicePrefix: business.invoicePrefix || 'NEH', lowStockThreshold: business.lowStockThreshold,
  }), [business.id, business.invoicePrefix, business.lowStockThreshold, session.user.uid, role]);
  return {
    session, business, role, bid: business.id, uid: session.user.uid,
    can: (p: Permission) => can(role, p),
    ctx,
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
