import type { TFunction } from 'i18next';
import type { Business } from '@/types/models';
import type {
  BusinessDocument, ConsignmentBody, DocItem, PurchaseBody, PurchaseReturnBody, SaleBody, SaleReturnBody, SecondHandBody,
} from '@/features/documents/types';
import type { Payment } from '@/features/accounting/postingRules';
import { formatDay } from '@/utils/dates';
import { formatINR, type Paise } from '@/utils/money';

/** Every value from the business or its customers is escaped before going into HTML. */
export const esc = (v: unknown) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const money = (p: Paise) => esc(formatINR(p));
const pct = (bps: number) => `${(bps / 100).toFixed(bps % 100 ? 2 : 0)}%`;

const CSS = `
  * { box-sizing: border-box; }
  body { font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif; color: #30231F; margin: 24px; font-size: 12px; }
  .head { display: flex; justify-content: space-between; border-bottom: 3px solid #8B5E3C; padding-bottom: 10px; margin-bottom: 14px; }
  .brand { font-family: serif; font-size: 22px; font-weight: 700; color: #8B5E3C; }
  .muted { color: #795548; }
  .title { font-size: 16px; font-weight: 700; text-align: right; color: #8B5E3C; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { background: #F6F1E7; text-align: left; padding: 6px; border-bottom: 1px solid #D7C7B4; font-size: 11px; }
  td { padding: 6px; border-bottom: 1px solid #EDE4D6; vertical-align: top; }
  .r { text-align: right; white-space: nowrap; }
  .totals { width: 55%; margin-left: auto; }
  .totals td { border: none; padding: 3px 6px; }
  .grand td { font-size: 14px; font-weight: 700; border-top: 2px solid #8B5E3C; }
  .gold { color: #B8941F; }
  .foot { margin-top: 24px; font-size: 11px; color: #795548; border-top: 1px solid #EDE4D6; padding-top: 8px; }
  .sig { margin-top: 48px; display: flex; justify-content: space-between; }
  .sig div { border-top: 1px solid #795548; padding-top: 4px; width: 40%; text-align: center; }
`;

function shell(b: Business, title: string, meta: string[], body: string, t: TFunction, logoUri?: string | null) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${CSS}</style></head><body>
  <div class="head">
    <div style="display:flex;gap:10px;align-items:center">
      ${logoUri ? `<img src="${esc(logoUri)}" style="width:56px;height:56px;object-fit:contain;border-radius:8px"/>` : ''}
      <div>
        <div class="brand">${esc(b.name)}</div>
        <div class="muted">${esc(b.address)}</div>
        <div class="muted">${[b.phone, b.email].filter(Boolean).map(esc).join(' · ')}</div>
        ${b.gstin ? `<div class="muted">${esc(t('field_gstin'))}: ${esc(b.gstin)}</div>` : ''}
      </div>
    </div>
    <div><div class="title">${esc(title)}</div>${meta.map((m) => `<div class="r muted">${m}</div>`).join('')}</div>
  </div>
  ${body}
  <div class="foot">${esc(t('print_footer'))}</div>
  </body></html>`;
}

function itemsTable(items: DocItem[], t: TFunction, opts: { tax: boolean; discount: boolean; costLabel?: boolean }) {
  return `<table><thead><tr><th>#</th><th>${esc(t('field_item'))}</th><th class="r">${esc(t('field_qty'))}</th>
    <th class="r">${esc(opts.costLabel ? t('field_unit_cost') : t('field_rate'))}</th>
    ${opts.discount ? `<th class="r">${esc(t('field_discount'))}</th>` : ''}
    ${opts.tax ? `<th class="r">${esc(t('field_gst'))}</th>` : ''}<th class="r">${esc(t('field_amount'))}</th></tr></thead><tbody>
    ${items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.name)}</td><td class="r">${i.qty}</td><td class="r">${money(i.unitPaise)}</td>
      ${opts.discount ? `<td class="r">${i.discountPaise ? money(i.discountPaise) : '—'}</td>` : ''}
      ${opts.tax ? `<td class="r">${i.taxBps ? `${pct(i.taxBps)}<br/>${money(i.taxPaise)}` : '—'}</td>` : ''}
      <td class="r">${money(i.netPaise + (opts.tax ? i.taxPaise : 0))}</td></tr>`).join('')}
  </tbody></table>`;
}
const row = (label: string, v: string, cls = '') => `<tr class="${cls}"><td>${esc(label)}</td><td class="r">${v}</td></tr>`;
const paymentsRows = (ps: Payment[], t: TFunction) => ps.map((p) => row(t(`method_${p.method}`), money(p.amount))).join('');

export function documentHtml(b: Business, doc: BusinessDocument, t: TFunction, lang: string, logoUri?: string | null): string {
  const date = esc(formatDay(doc.date, lang));
  const num = esc(doc.number ?? '');
  const voided = 'voided' in doc && (doc as { voided?: boolean }).voided ? `<h2 style="color:#EF4444">${esc(t('status_voided'))}</h2>` : '';
  switch (doc.docType) {
    case 'sale': {
      const s = doc.body as SaleBody;
      const hasTax = s.items.some((i) => i.taxPaise > 0);
      const body = `${voided}
        <div><b>${esc(t('label_bill_to'))}:</b> ${esc(s.customerName || t('walk_in_customer'))} ${s.customerPhone ? `· ${esc(s.customerPhone)}` : ''}</div>
        ${itemsTable(s.items, t, { tax: hasTax, discount: s.discountPaise > 0 })}
        <table class="totals">
          ${row(t('label_subtotal'), money(s.grossPaise))}
          ${s.discountPaise ? row(t('field_discount'), `- ${money(s.discountPaise)}`) : ''}
          ${hasTax ? row(t('label_taxable'), money(s.netPaise)) + row(t('field_gst'), money(s.taxPaise)) : ''}
          ${s.deliveryPaise ? row(t('field_delivery_charge'), money(s.deliveryPaise)) : ''}
          ${row(t('label_total'), money(s.totalPaise), 'grand')}
          ${paymentsRows(s.payments, t)}
          ${s.advanceAppliedPaise ? row(t('label_advance_applied'), money(s.advanceAppliedPaise)) : ''}
          ${row(t('label_balance_due'), money(s.duePaise), s.duePaise ? 'gold' : '')}
        </table>
        ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
        ${b.invoiceNote ? `<p class="muted">${esc(b.invoiceNote)}</p>` : ''}
        ${b.upiId ? `<p><b>UPI:</b> ${esc(b.upiId)}</p>` : ''}
        <div class="sig"><div>${esc(t('label_customer_signature'))}</div><div>${esc(t('label_authorised_signatory'))}</div></div>`;
      return shell(b, hasTax ? t('doc_tax_invoice') : t('doc_invoice'), [`${esc(t('label_number'))}: ${num}`, date], body, t, logoUri);
    }
    case 'sale_return': {
      const r = doc.body as SaleReturnBody;
      return shell(b, t('doc_credit_note'), [num, date, `${esc(t('label_against'))} ${esc(r.saleNumber)}`], `${voided}
        ${itemsTable(r.items, t, { tax: r.taxPaise > 0, discount: false })}
        <table class="totals">${row(t('label_total'), money(r.totalPaise), 'grand')}${paymentsRows(r.refunds, t)}
        ${r.creditPaise ? row(t('label_credited'), money(r.creditPaise)) : ''}</table>${r.reason ? `<p>${esc(r.reason)}</p>` : ''}`, t, logoUri);
    }
    case 'purchase': {
      const p = doc.body as PurchaseBody;
      return shell(b, t('doc_purchase'), [`${esc(t('field_bill_number'))}: ${num}`, date], `${voided}
        <div><b>${esc(t('party_supplier'))}:</b> ${esc(p.supplierName)}</div>
        ${itemsTable(p.items, t, { tax: p.taxPaise > 0, discount: false, costLabel: true })}
        <table class="totals">${row(t('label_goods'), money(p.goodsPaise))}${p.extraCostPaise ? row(t('field_extra_costs'), money(p.extraCostPaise)) : ''}
        ${p.taxPaise ? row(t('field_gst'), money(p.taxPaise)) : ''}${row(t('label_total'), money(p.totalPaise), 'grand')}
        ${paymentsRows(p.payments, t)}${row(t('label_balance_due'), money(p.duePaise))}</table>`, t, logoUri);
    }
    case 'purchase_return': {
      const p = doc.body as PurchaseReturnBody;
      return shell(b, t('doc_debit_note'), [num, date], `${voided}${itemsTable(p.items, t, { tax: p.taxPaise > 0, discount: false, costLabel: true })}
        <table class="totals">${row(t('label_total'), money(p.totalPaise), 'grand')}${paymentsRows(p.refunds, t)}</table>`, t, logoUri);
    }
    case 'second_hand_purchase': {
      const s = doc.body as SecondHandBody;
      return shell(b, t('doc_second_hand'), [num, date], `${voided}
        <table><tbody>
          ${row(t('field_seller'), `${esc(s.sellerName)} ${s.sellerPhone ? `· ${esc(s.sellerPhone)}` : ''}`)}
          ${s.sellerAddress ? row(t('field_address'), esc(s.sellerAddress)) : ''}
          ${s.sellerIdRef ? row(t('field_id_ref'), esc(s.sellerIdRef)) : ''}
          ${row(t('field_item'), esc(s.productName))}${row(t('field_condition'), esc(t(`condition_${s.condition}`)))}
        </tbody></table>
        <table class="totals">${row(t('field_purchase_price'), money(s.purchasePaise))}
          ${s.repairPaise ? row(t('field_repair_cost'), money(s.repairPaise)) : ''}${s.transportPaise ? row(t('field_transport_cost'), money(s.transportPaise)) : ''}
          ${s.loadingPaise ? row(t('field_loading_cost'), money(s.loadingPaise)) : ''}${s.otherPaise ? row(t('field_other_cost'), money(s.otherPaise)) : ''}
          ${row(t('label_total_cost'), money(s.totalCostPaise), 'grand')}${paymentsRows(s.payments, t)}${row(t('label_balance_due'), money(s.duePaise))}</table>
        <div class="sig"><div>${esc(t('label_seller_signature'))}</div><div>${esc(t('label_authorised_signatory'))}</div></div>`, t, logoUri);
    }
    case 'consignment_intake': {
      const c = doc.body as ConsignmentBody;
      return shell(b, t('doc_consignment'), [num, date], `${voided}
        <table><tbody>
          ${row(t('party_owner'), `${esc(c.ownerName)} ${c.ownerPhone ? `· ${esc(c.ownerPhone)}` : ''}`)}
          ${row(t('field_item'), esc(c.productName))}${row(t('field_qty'), String(c.qty))}${row(t('field_condition'), esc(t(`condition_${c.condition}`)))}
          ${row(t('field_owner_amount'), money(c.ownerAmountPerUnitPaise))}${row(t('field_expected_price'), money(c.expectedPricePaise))}
        </tbody></table>
        <p>${esc(t('consignment_terms_print'))}</p>${c.terms ? `<p>${esc(c.terms)}</p>` : ''}
        <div class="sig"><div>${esc(t('label_owner_signature'))}</div><div>${esc(t('label_authorised_signatory'))}</div></div>`, t, logoUri);
    }
    default:
      return shell(b, t(`doc_${doc.docType}`), [num, date], `${voided}<pre>${esc(JSON.stringify(doc.body, null, 2))}</pre>`, t, logoUri);
  }
}

/** Payment receipt (customer payment, supplier payment, owner payout, expense voucher…). */
export function receiptHtml(b: Business, r: { title: string; number: string; day: number; party: string; amount: Paise; lines: { label: string; amount: Paise }[]; note: string }, t: TFunction, lang: string) {
  return shell(b, r.title, [esc(r.number), esc(formatDay(r.day, lang))], `
    <table><tbody>${r.party ? row(t('label_party'), esc(r.party)) : ''}${r.lines.map((l) => row(l.label, money(l.amount))).join('')}
    ${row(t('label_total'), money(r.amount), 'grand')}</tbody></table>${r.note ? `<p>${esc(r.note)}</p>` : ''}
    <div class="sig"><div>${esc(t('label_receiver_signature'))}</div><div>${esc(t('label_authorised_signatory'))}</div></div>`, t);
}

/** Generic report table. Cells are pre-formatted strings; numeric columns right-aligned. */
export function reportHtml(b: Business, title: string, subtitle: string, columns: { label: string; right?: boolean }[], rows: string[][], totals: string[] | null, t: TFunction) {
  return shell(b, title, [esc(subtitle)], `<table><thead><tr>${columns.map((c) => `<th class="${c.right ? 'r' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((r) => `<tr>${r.map((v, i) => `<td class="${columns[i]?.right ? 'r' : ''}">${esc(v)}</td>`).join('')}</tr>`).join('')}
    ${totals ? `<tr class="grand">${totals.map((v, i) => `<td class="${columns[i]?.right ? 'r' : ''}"><b>${esc(v)}</b></td>`).join('')}</tr>` : ''}
  </tbody></table>`, t);
}
