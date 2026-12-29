import type { BusinessRepository } from '@/repositories/businessRepository';
import type { OrderData, SaleBody, PurchaseBody, SecondHandBody } from '@/features/documents/types';
import { type EpochDay } from '@/utils/dates';
import type { Paise } from '@/utils/money';
import { balances, documentDues } from '@/features/workflows/balances';
import { stockReport } from '@/features/reports/reports';
import type { Division } from '@/features/accounting/ledger';

export type AlertKind = 'low_stock' | 'out_of_stock' | 'customer_overdue' | 'supplier_due' | 'delivery_due' | 'delivery_overdue' | 'owner_payout';
export interface Alert {
  kind: AlertKind;
  /** Record the alert is about (product, party, order, consignment owner). */
  targetId: string;
  /** Business data shown as-is (never translated). */
  name: string;
  amount?: Paise;
  qty?: number;
  day?: EpochDay;
  days?: number;
  severity: 'info' | 'warning' | 'critical';
}

export const OVERDUE_DAYS = 30;

/**
 * Everything that needs attention, computed from local data (works offline, no server). Financial
 * alerts are only produced for roles that may see financial data (`financial`).
 */
export async function computeAlerts(repo: BusinessRepository, bid: string, today: EpochDay, opts: { lowStockThreshold: number; financial: boolean; orders: boolean; division?: Division | null }): Promise<Alert[]> {
  const out: Alert[] = [];
  const div = opts.division ?? null;
  const stock = await stockReport(repo, bid, opts.lowStockThreshold, div);
  for (const r of stock.rows) {
    if (!r.low) continue;
    out.push({ kind: r.qty <= 0 ? 'out_of_stock' : 'low_stock', targetId: r.id, name: r.name, qty: r.qty, severity: r.qty <= 0 ? 'critical' : 'warning' });
  }

  if (opts.orders) {
    for (const o of await repo.listRecords(bid, 'order', { activeOnly: true, division: div })) {
      const d = o.data as OrderData;
      if (d.status === 'delivered' || d.status === 'cancelled' || d.deliveryDay === null) continue;
      if (d.deliveryDay < today) out.push({ kind: 'delivery_overdue', targetId: o.id, name: `${d.number} · ${d.name}`, day: d.deliveryDay, severity: 'critical' });
      else if (d.deliveryDay <= today + 1) out.push({ kind: 'delivery_due', targetId: o.id, name: `${d.number} · ${d.name}`, day: d.deliveryDay, severity: 'warning' });
    }
  }

  if (opts.financial) {
    const parties = new Map((await repo.listRecords(bid, 'party')).map((p) => [p.id, p.data.name]));
    // Customers whose oldest unpaid invoice is older than OVERDUE_DAYS.
    const receivable = await balances.allParties(repo, bid, 'RECEIVABLES', div);
    for (const [partyId, due] of receivable) {
      if (due <= 0) continue;
      const invoices = (await repo.listDocuments(bid, { types: ['sale'], partyId, division: div })).filter((d) => !d.voided && (d.body as SaleBody).duePaise > 0);
      const dues = await documentDues(repo, bid, partyId, 'RECEIVABLES', invoices.map((d) => ({ id: d.id, day: d.date, createdAtMillis: d.createdAtMillis, amount: (d.body as SaleBody).totalPaise })));
      const open = invoices.filter((d) => (dues.find((x) => x.id === d.id)?.due ?? 0) > 0);
      const oldest = open.reduce<number | null>((m, d) => (m === null || d.date < m ? d.date : m), null);
      if (oldest !== null && today - oldest > OVERDUE_DAYS) {
        out.push({ kind: 'customer_overdue', targetId: partyId, name: parties.get(partyId) ?? '—', amount: due, days: today - oldest, severity: 'critical' });
      }
    }
    // Suppliers / sellers with bills unpaid for more than OVERDUE_DAYS.
    const payable = await balances.allParties(repo, bid, 'PAYABLES', div);
    for (const [partyId, due] of payable) {
      if (due <= 0) continue;
      const bills = (await repo.listDocuments(bid, { types: ['purchase', 'second_hand_purchase'], partyId, division: div })).filter((d) => !d.voided);
      const dues = await documentDues(repo, bid, partyId, 'PAYABLES', bills.map((d) => ({
        id: d.id, day: d.date, createdAtMillis: d.createdAtMillis,
        amount: d.docType === 'purchase' ? (d.body as PurchaseBody).totalPaise : (d.body as SecondHandBody).totalCostPaise,
      })));
      const open = bills.filter((d) => (dues.find((x) => x.id === d.id)?.due ?? 0) > 0);
      const oldest = open.reduce<number | null>((m, d) => (m === null || d.date < m ? d.date : m), null);
      out.push({ kind: 'supplier_due', targetId: partyId, name: parties.get(partyId) ?? '—', amount: due, days: oldest === null ? 0 : today - oldest,
        severity: oldest !== null && today - oldest > OVERDUE_DAYS ? 'critical' : 'info' });
    }
    const owners = await balances.allParties(repo, bid, 'OWNER_PAYABLE', div);
    for (const [partyId, due] of owners) {
      if (due > 0) out.push({ kind: 'owner_payout', targetId: partyId, name: parties.get(partyId) ?? '—', amount: due, severity: 'warning' });
    }
  }
  const rank = { critical: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
