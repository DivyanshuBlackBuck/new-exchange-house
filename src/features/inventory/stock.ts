import { type BusinessDocument, type DocBodies, type DocType, secondHandItems } from '@/features/documents/types';

export interface Movement { productId: string; qty: number }

/**
 * Quantity effect of a document. Stock is never stored as an editable number: on-hand quantity is
 * the sum of these movements, so two phones selling offline can never overwrite each other's count.
 * A `void` document negates the voided document's movements (handled by the repository).
 */
export function movementsOf(doc: Pick<BusinessDocument, 'docType' | 'body'>): Movement[] {
  const b = doc.body as DocBodies[DocType];
  switch (doc.docType) {
    case 'sale':
    case 'purchase_return':
      return (b as DocBodies['sale']).items.map((i) => ({ productId: i.productId, qty: -i.qty }));
    case 'sale_return':
    case 'purchase':
      return (b as DocBodies['purchase']).items.map((i) => ({ productId: i.productId, qty: i.qty }));
    case 'second_hand_purchase':
      return secondHandItems(b as DocBodies['second_hand_purchase']).map((i) => ({ productId: i.productId, qty: 1 }));
    case 'refurbishment':
      return [];
    case 'consignment_intake': {
      const c = b as DocBodies['consignment_intake'];
      return [{ productId: c.productId, qty: c.qty }];
    }
    case 'consignment_return': {
      const c = b as DocBodies['consignment_return'];
      return [{ productId: c.productId, qty: -c.qty }];
    }
    case 'stock_adjustment': {
      const a = b as DocBodies['stock_adjustment'];
      return [{ productId: a.productId, qty: a.qtyDelta }];
    }
    case 'void':
      return [];
  }
}

export class StockError extends Error {
  constructor(public productId: string, public available: number, public requested: number) {
    super(`Insufficient stock for ${productId}: ${available} < ${requested}`);
  }
}
