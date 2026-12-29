/**
 * @jest-environment node
 *
 * Categories: unique names, optional description, delete = retire (never erased), refused while
 * products still use the category.
 */
import { must, setup } from './helpers';
import { deleteCategory, saveCategory } from '../catalog';

describe('categories', () => {
  it('saves name + description, refuses duplicates (any case) and empty names', async () => {
    const t = await setup();
    const id = must(await saveCategory(t.ctx, 'c1', null, { name: ' Sofa ', parentId: null, description: ' Living room ' }));
    const c = await t.repo.getRecord<'category'>(id);
    expect(c?.data).toEqual({ name: 'Sofa', parentId: null, description: 'Living room' });
    const dup = await saveCategory(t.ctx, 'c2', null, { name: 'sofa', parentId: null });
    expect(dup.ok ? null : dup.error.reason).toBe('duplicate');
    const empty = await saveCategory(t.ctx, 'c3', null, { name: '  ', parentId: null });
    expect(empty.ok).toBe(false);
    // Editing keeps its own name.
    must(await saveCategory(t.ctx, 'c4', id, { name: 'Sofa', parentId: null, description: 'Sofas & sets' }));
  });

  it('delete is refused while a product uses it; otherwise the category is retired, not erased', async () => {
    const t = await setup();
    const id = must(await saveCategory(t.ctx, 'c1', null, { name: 'Beds', parentId: null }));
    await t.product('King bed', 20_000, 12_000, 1, { categoryId: id });
    const r = await deleteCategory(t.ctx, 'd1', id);
    expect(r.ok ? null : r.error.reason).toBe('in_use');
    const free = must(await saveCategory(t.ctx, 'c2', null, { name: 'Tables', parentId: null }));
    must(await deleteCategory(t.ctx, 'd2', free));
    const gone = await t.repo.getRecord<'category'>(free);
    expect(gone?.active).toBe(false);
    // Its name can be used again.
    must(await saveCategory(t.ctx, 'c3', null, { name: 'Tables', parentId: null }));
  });

  it('stores English / Hindi names only when given; old single-name records keep their shape', async () => {
    const t = await setup();
    const a = must(await saveCategory(t.ctx, 'n1', null, { name: 'Sofa', parentId: null, names: { en: ' Sofa ', hi: ' सोफ़ा ' } }));
    expect((await t.repo.getRecord<'category'>(a))?.data.names).toEqual({ en: 'Sofa', hi: 'सोफ़ा' });
    const b = must(await saveCategory(t.ctx, 'n2', null, { name: 'Bed', parentId: null, names: { en: '', hi: '' } }));
    expect('names' in ((await t.repo.getRecord<'category'>(b))?.data ?? {})).toBe(false);
  });

  it('sales staff cannot change categories', async () => {
    const t = await setup();
    const r = await saveCategory(t.ctxFor('sales'), 'c1', null, { name: 'X', parentId: null });
    expect(r.ok).toBe(false);
  });
});
