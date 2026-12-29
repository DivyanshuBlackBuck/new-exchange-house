import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Icon, IconButton, Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { Fab, NoAccess, Screen, SearchField, SummaryStrip, useSnack } from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingView, PrimaryButton, useErrorText } from '@/components/ui';
import { BottomSheet, FadeInItem } from '@/components/motion';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import type { BusinessRecord } from '@/features/documents/types';
import { deleteCategory, saveCategory } from '@/features/workflows/catalog';
import { AppError } from '@/types/models';
import { type Bilingual, BilingualField, fromBilingual, toBilingual } from '@/components/BilingualField';
import { searchNames, useLocalName } from '@/localization/dynamic';
import { elevation, radius, space, useAppTheme } from '@/theme/theme';

type Cat = BusinessRecord<'category'>;

/**
 * Product categories: live list (shared by New and Old furniture — the product counts follow the
 * app-wide furniture mode), "+ Add category", and one bottom sheet for adding and editing. Delete
 * retires a category (history kept) and is refused while products still use it.
 */
export function CategoriesScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  const et = useErrorText();
  const [snack, show] = useSnack();
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState<Cat | 'new' | null>(null);
  const ln = useLocalName();
  const [confirm, setConfirm] = useState<Cat | null>(null);
  const [err, setErr] = useState<AppError | null>(null);
  const delOp = useOperationId();
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [cats, products] = await Promise.all([repo.listRecords(biz.bid, 'category'), repo.listRecords(biz.bid, 'product')]);
    // Shown: products of the current furniture mode. Delete check: every product, of either division.
    const shown = new Map<string, number>(), all = new Map<string, number>();
    for (const p of products) {
      const c = p.data.categoryId;
      if (!c) continue;
      all.set(c, (all.get(c) ?? 0) + 1);
      if (p.active && (!biz.division || p.division === biz.division)) shown.set(c, (shown.get(c) ?? 0) + 1);
    }
    return { cats: cats.filter((c) => c.active), shown, all };
  }, [biz.bid, biz.division]);
  if (!biz.can('manage_inventory')) return <NoAccess />;
  const date = (ms: number) => new Intl.DateTimeFormat(i18n.language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium' }).format(new Date(ms));
  const s = q.trim().toLowerCase();
  const rows = (data?.cats ?? []).filter((c) => !s || `${searchNames(c.data.name, c.data.names)} ${c.data.description ?? ''}`.toLowerCase().includes(s));
  const remove = async () => {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    const r = await deleteCategory(await biz.ctx(), delOp.id, c.id);
    delOp.renew();
    if (r.ok) show(t('category_deleted', { arg1: ln(c.data.name, c.data.names) })); else setErr(r.error);
  };
  const inUse = confirm ? data?.all.get(confirm.id) ?? 0 : 0;
  return (
    <>
      <Screen title={t('categories_title')}
        fab={<Fab icon="plus" label={t('action_add_category')} onPress={() => { setErr(null); setSheet('new'); }} />}>
        <ErrorBanner message={et(err)} />
        {!data ? <LoadingView /> : (
          <>
            <SummaryStrip items={[
              { label: t('categories_title'), value: String(data.cats.length), icon: 'shape-outline' },
              { label: t('label_products'), value: String([...data.shown.values()].reduce((a, b) => a + b, 0)), icon: 'sofa-outline' },
            ]} />
            {data.cats.length > 5 ? <SearchField value={q} onChangeText={setQ} placeholder={t('search_categories')} /> : null}
            {rows.length === 0 ? (
              <EmptyState title={s ? t('empty_search') : t('categories_empty')} body={s ? '' : t('categories_hint')} icon="shape-outline" />
            ) : rows.map((c, i) => (
              <FadeInItem key={c.id} index={i}>
                <View style={[styles.card, { backgroundColor: theme.colors.surface, shadowColor: theme.ext.shadow, borderColor: theme.colors.outlineVariant, borderWidth: theme.dark ? StyleSheet.hairlineWidth : 0 }, elevation[1]]}>
                  <View style={[styles.tile, { backgroundColor: theme.ext.chart[i % theme.ext.chart.length] + '1C' }]}>
                    <Icon source="shape-outline" size={22} color={theme.ext.chart[i % theme.ext.chart.length]} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, marginLeft: space.md }}>
                    <Text variant="titleMedium" numberOfLines={1} style={{ fontWeight: '800' }}>{ln(c.data.name, c.data.names)}</Text>
                    {c.data.description ? <Text variant="bodySmall" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant, marginTop: 2 }}>{ln(c.data.description, c.data.descriptions)}</Text> : null}
                    <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 4 }}>
                      {[t('label_products_count', { arg1: data.shown.get(c.id) ?? 0 }), c.createdAtMillis ? t('label_added_on', { arg1: date(c.createdAtMillis) }) : null].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <IconButton icon="pencil-outline" size={20} accessibilityLabel={t('action_edit')}
                    onPress={() => { setErr(null); setSheet(c); }} />
                  <IconButton icon="trash-can-outline" size={20} iconColor={theme.colors.error} accessibilityLabel={t('action_delete')} onPress={() => setConfirm(c)} />
                </View>
              </FadeInItem>
            ))}
          </>
        )}
      </Screen>
      <CategorySheet value={sheet} onClose={() => setSheet(null)} onSaved={(name, edited) => { setSheet(null); show(t(edited ? 'category_updated' : 'category_added', { arg1: name })); }} />
      <ConfirmDialog visible={!!confirm} destructive
        title={inUse ? t('category_in_use_title') : t('category_delete_title')}
        body={inUse ? t('category_in_use_body', { arg1: confirm ? ln(confirm.data.name, confirm.data.names) : '', arg2: inUse }) : t('category_delete_body', { arg1: confirm ? ln(confirm.data.name, confirm.data.names) : '' })}
        confirmText={inUse ? t('action_ok') : t('action_delete')}
        onConfirm={inUse ? () => setConfirm(null) : remove} onDismiss={() => setConfirm(null)} />
      {snack}
    </>
  );
}

/** Add / edit a category (English + Hindi) in a bottom sheet. Saves once per opening (double taps do nothing). */
function CategorySheet({ value, onClose, onSaved }: { value: Cat | 'new' | null; onClose: () => void; onSaved: (name: string, edited: boolean) => void }) {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const ln = useLocalName();
  const empty: Bilingual = { en: '', hi: '' };
  const [form, setForm] = useState({ name: empty, description: empty });
  const [seen, setSeen] = useState<typeof value>(null);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [touched, setTouched] = useState(false);
  const cat = value && value !== 'new' ? value : null;
  // Each time the sheet opens, start from the category being edited (or empty for a new one).
  if (value !== seen) {
    setSeen(value);
    if (value) {
      setForm(cat ? { name: toBilingual(cat.data.name, cat.data.names), description: toBilingual(cat.data.description ?? '', cat.data.descriptions) } : { name: empty, description: empty });
      setErr(null); setTouched(false); op.renew();
    }
  }
  const hasName = !!(form.name.en.trim() || form.name.hi.trim());
  const nameErr = touched && !hasName ? t('error_required') : err?.field === 'name' ? et(err) : undefined;
  const save = async () => {
    setTouched(true);
    if (saving || !value || !hasName) return;
    setSaving(true);
    setErr(null);
    const n = fromBilingual(cat?.data.name ?? '', form.name), d = fromBilingual(cat?.data.description ?? '', form.description);
    const r = await saveCategory(await biz.ctx(), op.id, cat?.id ?? null, { name: n.value, names: n.names, description: d.value, descriptions: d.names, parentId: null });
    setSaving(false);
    if (r.ok) onSaved(ln(n.value, n.names), !!cat); else { setErr(r.error); op.renew(); }
  };
  return (
    <BottomSheet visible={!!value} onDismiss={() => { if (!saving) onClose(); }} closeLabel={t('action_close')}
      title={cat ? t('category_edit_title') : t('action_add_category')}
      footer={<PrimaryButton icon="content-save-outline" onPress={save} loading={saving} disabled={saving}>{t('action_save_category')}</PrimaryButton>}>
      {err && err.field !== 'name' ? <ErrorBanner message={et(err)} /> : null}
      <BilingualField label={`${t('field_category_name')} *`} value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} autoFocus={!cat}
        errorText={nameErr} maxLength={60} />
      <BilingualField label={t('field_description_optional')} value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} multiline maxLength={200} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.lg, paddingLeft: space.md, paddingRight: space.xs, paddingVertical: space.md },
  tile: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
