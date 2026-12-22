import { PostingError, PostingRules } from '@/features/accounting/postingRules';
import type { PaymentMethod } from '@/features/accounting/ledger';
import type { LedgerRepository } from '@/repositories/ledgerRepository';
import { AppError, MAIN_BRANCH_ID, type Result, type Session, fail, invalid, ok, sessionRole } from '@/types/models';
import { can } from '@/types/roles';
import type { EpochDay } from '@/utils/dates';
import type { Paise } from '@/utils/money';

/**
 * Records opening Cash / Bank / UPI balances. `operationId` is created once per form (not per tap),
 * so a double tap or retry re-posts the same entry id, which the ledger ignores.
 */
export async function postOpeningBalances(
  repo: LedgerRepository, session: Session | null, operationId: string, date: EpochDay, today: EpochDay,
  balances: Partial<Record<PaymentMethod, Paise>>, now = Date.now(),
): Promise<Result<void>> {
  const role = sessionRole(session);
  if (!session?.business || !role) return fail(new AppError('no_business'));
  if (!can(role, 'manage_opening_balances')) return fail(new AppError('permission_denied'));
  if (date > today) return invalid('date', 'invalid_format');
  let entry;
  try {
    entry = PostingRules.openingBalances(
      // Opening cash/bank/UPI is the shop's pooled money (SHARED), not one division's.
      { id: operationId, businessId: session.business.id, branchId: MAIN_BRANCH_ID, division: 'SHARED', date, createdBy: session.user.uid, createdAtMillis: now, narration: 'Opening balance' },
      balances,
    );
  } catch (e) {
    if (e instanceof PostingError) return invalid('amount', 'required');
    throw e;
  }
  await repo.post(entry, 'opening_balance.create');
  return ok(undefined);
}
