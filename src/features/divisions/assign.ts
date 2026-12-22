import { type DivisionScope, isDivision, isDivisionScope } from '@/features/accounting/ledger';
import type { DivisionAssignmentData } from '@/features/documents/types';
import { canEditRecord } from '@/types/roles';
import { nextRecord } from '@/features/workflows/catalog';
import { type Ctx, Invalid, assertBothDivisions, checkText, deny, run } from '@/features/workflows/context';

export interface AssignInput {
  opId: string;
  targetType: DivisionAssignmentData['targetType'];
  targetId: string;
  /** NEW or OLD; journal entries of pooled money may also be SHARED. */
  division: DivisionScope;
  reason: string;
}

/**
 * The owner's decision for a record made before divisions existed and that could not be classified
 * automatically. It only fills a MISSING division — never moves a classified record — and the
 * assignment record itself (synced to every device) is the permanent audit trail.
 */
export function assignDivision(ctx: Ctx, a: AssignInput) {
  return run(async () => {
    if (ctx.role !== 'owner' || !canEditRecord(ctx.role, 'division_assignment')) throw deny();
    assertBothDivisions(ctx);
    checkText('reason', a.reason, 200);
    const okDivision = a.targetType === 'entry' ? isDivisionScope(a.division) : isDivision(a.division);
    if (!okDivision) throw new Invalid('division', 'required');
    const db = ctx.repo;
    const records = [];
    let name = '';
    if (a.targetType === 'product') {
      const p = await db.getRecord<'product'>(a.targetId);
      if (!p || p.kind !== 'product') throw new Invalid('target', 'required');
      if (p.division) throw new Invalid('target', 'duplicate');
      name = p.data.name;
      // The product itself carries its division from now on (permanent: rules forbid changing it).
      records.push(nextRecord(ctx, 'product', p.id, { ...p.data, division: a.division as 'NEW' | 'OLD', ownership: p.data.ownership }, p.active, p));
    } else if (a.targetType === 'document') {
      const d = await db.getDocument(a.targetId);
      if (!d) throw new Invalid('target', 'required');
      if (d.division) throw new Invalid('target', 'duplicate');
      name = `${d.docType} ${d.number ?? d.id.slice(0, 8)}`;
    } else {
      const e = await db.getEntry(a.targetId);
      if (!e) throw new Invalid('target', 'required');
      name = `${e.type} ${e.id.slice(0, 8)}`;
    }
    const data: DivisionAssignmentData = { name: name.slice(0, 120), targetType: a.targetType, targetId: a.targetId, division: a.division, reason: a.reason.trim() };
    records.push(nextRecord(ctx, 'division_assignment', `div-${a.targetType}-${a.targetId}`, data, true, null));
    await db.commit({
      opId: a.opId, businessId: ctx.businessId, userId: ctx.uid, action: 'division.assign', records,
      audit: { recordType: a.targetType, recordId: a.targetId, before: { division: null }, after: { division: a.division, reason: a.reason.trim() } },
    });
  });
}
