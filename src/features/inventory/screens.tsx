import React, { useMemo, useState } from 'react';
import { FlatList, Image, ScrollView, View } from 'react-native';
import { Button, Icon, IconButton, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  ActionBar, Banner, Card, ChipTabs, DateField, DivisionChip, DivisionPicker, Fab, HeaderButton, KV, SearchField, SummaryStrip, TimelineRow, ListCard, ListRow, NoAccess, PickerDialog, QtyStepper, Screen, SelectField, StatusChip,
  money0, toInput, useFmt, useSnack,
} from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, Field, LoadingView, MoneyField, PrimaryButton, useErrorText } from '@/components/ui';
import { useBiz, useOperationId, useTxDivision } from '@/hooks/useBiz';
import { DivisionBar } from '@/components/DivisionBar';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { type AdjustmentReason, type Condition, type ProductData, ADJUSTMENT_REASONS, CONDITIONS, ITEM_STATUSES } from '@/features/documents/types';
import { setItemStatus } from '@/features/workflows/purchases';
import { adjustStock, emptyProduct, saveCategory, saveProduct, setRecordActive } from '@/features/workflows/catalog';
import { TAX_RATES_BPS } from '@/features/sales/pricing';
import { pickPhoto, deleteLocalFile } from '@/services/files';
import { AppError } from '@/types/models';
import { formatCompact, mul } from '@/utils/money';
import { FadeInItem } from '@/components/motion';
import { Meter } from '@/components/charts';
import type { Division } from '@/features/accounting/ledger';
import { todayEpochDay } from '@/utils/dates';
import { radius, space, useAppTheme } from '@/theme/theme';

type Filter = 'all' | 'new' | 'second_hand' | 'consignment' | 'low' | 'inactive';
export const taxLabel = (bps: number) => `${bps / 100}%`;

/** Stock tab: searchable product list with stock and filters. */
export function ProductsScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const { data, error, reload } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [products, stock, cats] = await Promise.all([repo.listRecords(biz.bid, 'product', { division: biz.division }), repo.stockMap(biz.bid), repo.listRecords(biz.bid, 'category')]);
    return { products, stock, cats: new Map(cats.map((c) => [c.id, c.data.name])) };
  }, [biz.bid, biz.division]);
  const rows = useMemo(() => {
    if (!data) return [];
    const s = q.trim().toLowerCase();
    return data.products.filter((p) => {
      const qty = data.stock.get(p.id) ?? 0;
      const low = p.data.ownership === 'new' && qty <= (p.data.lowStock ?? biz.business.lowStockThreshold);
      if (filter === 'inactive') { if (p.active) return false; } else if (!p.active) return false;
      if (filter === 'low' && !low) return false;
      if ((filter === 'new' || filter === 'second_hand' || filter === 'consignment') && p.data.ownership !== filter) return false;
      return !s || `${p.data.name} ${p.data.sku} ${p.data.barcode} ${data.cats.get(p.data.categoryId ?? '') ?? ''}`.toLowerCase().includes(s);
    });
  }, [data, q, filter, biz.business.lowStockThreshold]);
  if (!biz.can('view_inventory')) return <NoAccess />;
  const canEdit = biz.can('manage_inventory');
  const costs = biz.can('view_costs');
  const active = (data?.products ?? []).filter((p) => p.active);
  const units = active.reduce((n, p) => n + Math.max(0, data?.stock.get(p.id) ?? 0), 0);
  const value = active.reduce((n, p) => n + (p.data.ownership === 'consignment' ? 0 : Math.max(0, data?.stock.get(p.id) ?? 0) * p.data.costPaise), 0);
  const lowCount = active.filter((p) => p.data.ownership === 'new' && (data?.stock.get(p.id) ?? 0) <= (p.data.lowStock ?? biz.business.lowStockThreshold)).length;
  return (
    <Screen title={t('nav_stock')} back={false} scroll={false}
      actions={<>
        {canEdit ? <HeaderButton icon="shape-outline" onPress={() => router.push('/categories')} label={t('categories_title')} /> : null}
        {biz.can('view_reports') ? <View style={{ marginLeft: space.sm }}><HeaderButton icon="chart-box-outline" onPress={() => router.push({ pathname: '/report', params: { type: 'stock' } })} label={t('report_stock')} /></View> : null}
      </>}
      fab={canEdit ? <Fab icon="plus" label={t('action_add_product')} onPress={() => router.push('/product-edit')} /> : null}>
      {error ? <ErrorBanner message={t('error_unknown')} onRetry={reload} /> : null}
      {!data ? <LoadingView /> : (
        <FlatList
          data={rows}
          keyExtractor={(p) => p.id}
          contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 120, gap: space.sm }}
          ListHeaderComponent={
            <View style={{ gap: space.md, marginBottom: space.sm }}>
              <DivisionBar />
              <SummaryStrip items={[
                { label: t('metric_items_in_stock'), value: String(active.filter((p) => (data.stock.get(p.id) ?? 0) > 0).length) },
                { label: t('metric_units_in_stock'), value: String(units) },
                costs ? { label: t('label_stock_value'), value: formatCompact(value) } : { label: t('filter_low_stock'), value: String(lowCount), tone: lowCount ? 'warning' as const : undefined },
              ]} />
              <SearchField value={q} onChangeText={setQ} placeholder={t('search_products')} />
              <ChipTabs value={filter} onChange={setFilter} options={[
                { value: 'all', label: t('filter_all') }, { value: 'new', label: t('ownership_new') }, { value: 'second_hand', label: t('ownership_second_hand') },
                { value: 'consignment', label: t('ownership_consignment') }, { value: 'low', label: lowCount ? `${t('filter_low_stock')} · ${lowCount}` : t('filter_low_stock'), icon: 'alert-outline' },
                { value: 'inactive', label: t('filter_inactive') },
              ]} />
            </View>
          }
          ListEmptyComponent={<EmptyState title={t('empty_products_title')} body={canEdit ? t('empty_products_body') : t('no_results')} icon="sofa-outline" />}
          renderItem={({ item: p, index }) => {
            const qty = data.stock.get(p.id) ?? 0;
            const lowAt = p.data.lowStock ?? biz.business.lowStockThreshold;
            const low = p.data.ownership === 'new' && qty <= lowAt;
            return (
              <FadeInItem index={index}>
                <ProductCard name={p.data.name} division={p.division ?? null} showDivision={!biz.division}
                  meta={[p.data.sku, data.cats.get(p.data.categoryId ?? ''), t(`ownership_${p.data.ownership}`)].filter(Boolean).join(' · ')}
                  icon={p.data.ownership === 'consignment' ? 'handshake-outline' : p.data.ownership === 'second_hand' ? 'recycle' : 'sofa-outline'}
                  price={f.money(p.data.pricePaise)} qty={qty} lowAt={p.data.ownership === 'new' ? lowAt : 0}
                  status={!p.active ? { label: t('filter_inactive'), tone: 'neutral' }
                    : p.division === 'OLD' && p.data.ownership === 'second_hand' ? { label: t(`istatus_${qty <= 0 ? 'sold' : p.data.itemStatus ?? 'purchased'}`), tone: qty <= 0 ? 'positive' : 'info' }
                      : qty <= 0 ? { label: t('status_out_of_stock'), tone: 'negative' } : low ? { label: t('filter_low_stock'), tone: 'warning' } : { label: t('label_in_stock', { arg1: qty }), tone: 'positive' }}
                  onPress={() => router.push({ pathname: '/product/[id]', params: { id: p.id } })} />
              </FadeInItem>
            );
          }}
        />
      )}
    </Screen>
  );
}

/** Product card for the stock list: division-tinted tile, name, meta, status pill, price and a stock meter. */
function ProductCard({ name, meta, icon, price, qty, lowAt, status, division, showDivision, onPress }: {
  name: string; meta: string; icon: string; price: string; qty: number; lowAt: number; division: Division | null; showDivision: boolean;
  status: { label: string; tone: 'neutral' | 'positive' | 'warning' | 'negative' | 'info' }; onPress: () => void;
}) {
  const theme = useAppTheme();
  const tint = division ? theme.ext.division[division] : theme.colors.secondary;
  const meterColor = qty <= 0 ? theme.colors.error : lowAt && qty <= lowAt ? theme.ext.warning : theme.ext.success;
  return (
    <Card onPress={onPress} style={{ marginBottom: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: tint + '18', alignItems: 'center', justifyContent: 'center' }}>
          <Icon source={icon} size={26} color={tint} />
        </View>
        <View style={{ flex: 1, marginLeft: space.md }}>
          <Text variant="titleSmall" numberOfLines={1} style={{ fontWeight: '700', fontSize: 15.5 }}>{name}</Text>
          <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant, marginTop: 1 }}>{meta}</Text>
          <View style={{ flexDirection: 'row', gap: space.xs, marginTop: 6, flexWrap: 'wrap' }}>
            <StatusChip label={status.label} tone={status.tone} />
            {showDivision ? <DivisionChip division={division} /> : null}
          </View>
        </View>
        <View style={{ alignItems: 'flex-end', marginLeft: space.sm }}>
          <Text variant="titleMedium" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{price}</Text>
          <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 2 }}>× {qty}</Text>
        </View>
      </View>
      {lowAt ? <Meter style={{ marginTop: space.md }} height={4} value={Math.max(0, qty)} max={Math.max(lowAt * 3, qty, 1)} color={meterColor} /> : null}
    </Card>
  );
}

export function ProductDetailScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const op = useOperationId();
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState<AppError | null>(null);
  const [snack, show] = useSnack();
  const [statusBusy, setStatusBusy] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const p = await repo.getRecord<'product'>(id);
    if (!p) return { p: null };
    const [qty, moves, files, cat, source] = await Promise.all([
      repo.stockOf(biz.bid, id), repo.productMovements(biz.bid, id), repo.filesFor('product', id),
      p.data.categoryId ? repo.getRecord<'category'>(p.data.categoryId) : null,
      p.data.sourcePartyId ? repo.getRecord<'party'>(p.data.sourcePartyId) : null,
    ]);
    return { p, qty, moves, files, cat, source };
  }, [id, biz.bid]);
  if (!biz.can('view_inventory')) return <NoAccess />;
  if (!data) return <LoadingView />;
  if (!data.p) return <Screen title={t('product_title')}><EmptyState title={t('not_found')} body="" /></Screen>;
  const { p, qty } = data;
  const canEdit = biz.can('manage_inventory');
  const costs = biz.can('view_costs');
  const addPhoto = async (src: 'library' | 'camera') => {
    const uri = await pickPhoto(src);
    if (uri) await (await getBusinessRepository()).addFile(biz.bid, 'product', id, uri);
  };
  const toggle = async () => {
    setConfirm(false);
    const r = await setRecordActive(await biz.ctx(), op.id, id, !p.active);
    op.renew();
    if (r.ok) show(p.active ? t('product_deactivated') : t('product_activated')); else setErr(r.error);
  };
  const usedItem = p.division === 'OLD' && p.data.ownership === 'second_hand';
  const canItem = (biz.can('manage_inventory') || biz.can('manage_purchases')) && biz.allowed.includes('OLD');
  const changeStatus = async (st: (typeof ITEM_STATUSES)[number]) => {
    if (statusBusy || st === p.data.itemStatus) return;
    setStatusBusy(true);
    const r = await setItemStatus(await biz.ctx('OLD'), `${op.id}-${st}`, id, st);
    setStatusBusy(false);
    op.renew();
    if (r.ok) show(t('saved')); else setErr(r.error);
  };
  const tint = p.division ? theme.ext.division[p.division] : theme.colors.secondary;
  const lowAt = p.data.ownership === 'new' ? (p.data.lowStock ?? biz.business.lowStockThreshold) : 0;
  const stockColor = qty <= 0 ? theme.colors.error : lowAt && qty <= lowAt ? theme.ext.warning : theme.ext.success;
  const actions = [
    biz.can('manage_sales') && p.active && qty > 0 ? { key: 'sell', icon: 'point-of-sale', label: t('action_sell'), primary: true, onPress: () => router.push({ pathname: '/pos', params: { add: id } }) } : null,
    canEdit && p.data.ownership !== 'consignment' ? { key: 'adj', icon: 'tune-vertical', label: t('action_adjust_stock'), onPress: () => router.push({ pathname: '/stock-adjust', params: { productId: id } }) } : null,
    usedItem && canItem && qty > 0 && biz.can('manage_purchases') ? { key: 'rep', icon: 'hammer-wrench', label: t('action_refurbish'), onPress: () => router.push({ pathname: '/refurbish', params: { productId: id } }) } : null,
    p.data.consignmentId ? { key: 'con', icon: 'handshake-outline', label: t('consignment_title'), onPress: () => router.push({ pathname: '/consignment/[id]', params: { id: p.data.consignmentId! } }) } : null,
  ].filter((a): a is NonNullable<typeof a> => !!a);
  return (
    <Screen title={p.data.name} subtitle={[t(`ownership_${p.data.ownership}`), data.cat?.data.name].filter(Boolean).join(' · ')}
      actions={canEdit ? <HeaderButton icon="pencil-outline" onPress={() => router.push({ pathname: '/product-edit', params: { id } })} label={t('action_edit')} /> : null}>
      <ErrorBanner message={et(err)} />
      {!p.active ? <Banner icon="archive-outline" text={t('product_inactive_note')} tone="warning" /> : null}
      {p.division ? null : <Banner icon="help-circle-outline" tone="warning" text={t('division_unclassified_note')} />}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {data.files[0]
            ? <Image source={{ uri: data.files[0].uri }} style={{ width: 76, height: 76, borderRadius: 22, backgroundColor: theme.colors.surfaceVariant }} accessibilityLabel={p.data.name} />
            : (
              <View style={{ width: 76, height: 76, borderRadius: 22, backgroundColor: tint + '18', alignItems: 'center', justifyContent: 'center' }}>
                <Icon source={p.data.ownership === 'consignment' ? 'handshake-outline' : p.data.ownership === 'second_hand' ? 'recycle' : 'sofa-outline'} size={38} color={tint} />
              </View>
            )}
          <View style={{ flex: 1, marginLeft: space.lg }}>
            <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>{t('field_selling_price')}</Text>
            <Text variant="headlineMedium" style={{ fontWeight: '800', fontVariant: ['tabular-nums'] }}>{f.money(p.data.pricePaise)}</Text>
            <View style={{ flexDirection: 'row', gap: space.xs, marginTop: space.xs, flexWrap: 'wrap' }}>
              <DivisionChip division={p.division ?? null} />
              <StatusChip label={t(`condition_${p.data.condition}`)} tone="info" />
            </View>
          </View>
        </View>
        <View style={{ marginTop: space.lg, padding: space.md, borderRadius: radius.sm + 2, backgroundColor: stockColor + '12' }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
            <Text variant="displaySmall" style={{ fontWeight: '800', color: stockColor, fontVariant: ['tabular-nums'] }}>{qty}</Text>
            <Text variant="titleSmall" style={{ color: theme.colors.onSurfaceVariant, marginLeft: space.sm, marginBottom: 6, flex: 1 }}>{p.data.unit || t('label_units')}</Text>
            <StatusChip label={qty <= 0 ? (usedItem ? t('istatus_sold') : t('status_out_of_stock')) : lowAt && qty <= lowAt ? t('filter_low_stock') : t('label_available')}
              tone={qty <= 0 ? (usedItem ? 'positive' : 'negative') : lowAt && qty <= lowAt ? 'warning' : 'positive'} />
          </View>
          {lowAt ? <Meter style={{ marginTop: space.sm }} height={6} value={Math.max(0, qty)} max={Math.max(lowAt * 3, qty, 1)} color={stockColor} /> : null}
        </View>
      </Card>

      <ActionBar actions={actions} />

      {usedItem ? (
        <Card title={t('label_item_status')} subtitle={t('item_status_caption')}>
          {qty <= 0 ? <StatusChip label={t('istatus_sold')} tone="positive" /> : (
            <ChipTabs value={p.data.itemStatus ?? 'purchased'} onChange={canItem ? changeStatus : () => undefined}
              options={ITEM_STATUSES.map((st) => ({ value: st, label: t(`istatus_${st}`) }))} />
          )}
        </Card>
      ) : null}

      <Card title={t('label_details')}>
        {costs && p.data.ownership !== 'consignment' ? <KV label={t('field_purchase_price')} value={f.money(p.data.costPaise)} /> : null}
        {costs && p.data.ownership !== 'consignment' ? <KV label={t('label_stock_value')} value={f.money(qty > 0 ? mul(p.data.costPaise, qty) : 0)} bold /> : null}
        {costs && p.data.ownership !== 'consignment' && p.data.pricePaise > 0 ? (
          <KV label={t('label_margin')} value={`${Math.round(((p.data.pricePaise - p.data.costPaise) / p.data.pricePaise) * 100)}%`} tone={p.data.pricePaise >= p.data.costPaise ? 'positive' : 'negative'} />
        ) : null}
        <KV label={t('field_gst')} value={taxLabel(p.data.taxBps)} />
        {p.data.sku ? <KV label={t('field_sku')} value={p.data.sku} /> : null}
        {p.data.barcode ? <KV label={t('field_barcode')} value={p.data.barcode} /> : null}
        {data.cat ? <KV label={t('field_category')} value={data.cat.data.name} /> : null}
        {data.source ? <KV label={p.data.ownership === 'consignment' ? t('party_owner') : t('field_seller')} value={data.source.data.name} /> : null}
        {p.data.description ? <Text variant="bodyMedium" style={{ marginTop: space.sm, color: theme.colors.onSurfaceVariant }}>{p.data.description}</Text> : null}
      </Card>

      <Card title={t('product_photos')} right={canEdit ? (
        <View style={{ flexDirection: 'row', gap: space.xs }}>
          <HeaderButton icon="camera-outline" onPress={() => addPhoto('camera')} label={t('action_take_photo')} />
          <HeaderButton icon="image-plus" onPress={() => addPhoto('library')} label={t('action_add_photo')} />
        </View>) : null}>
        {data.files.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm }}>
            {data.files.map((file) => (
              <View key={file.id}>
                <Image source={{ uri: file.uri }} style={{ width: 128, height: 128, borderRadius: radius.md, backgroundColor: theme.colors.surfaceVariant }} accessibilityLabel={p.data.name} />
                {canEdit ? <IconButton icon="delete-outline" size={16} mode="contained" containerColor={theme.colors.surface} style={{ position: 'absolute', top: 2, right: 2 }}
                  onPress={async () => { await (await getBusinessRepository()).removeFile(file.id); deleteLocalFile(file.uri); }} accessibilityLabel={t('action_remove')} /> : null}
              </View>
            ))}
          </ScrollView>
        ) : <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('photos_local_note')}</Text>}
      </Card>

      <Card title={t('stock_history')} flush>
        {data.moves.length === 0 ? <EmptyState title={t('stock_history_empty')} body="" icon="history" /> : (
          <View style={{ paddingBottom: space.sm }}>
            {data.moves.map((m, i) => (
              <TimelineRow key={m.id} title={t(`doc_${m.docType}`)} subtitle={`${f.day(m.entryEpochDay)}${m.number ? ` · ${m.number}` : ''}`}
                right={m.qty > 0 ? `+${m.qty}` : String(m.qty)} tone={m.qty > 0 ? 'positive' : 'negative'} last={i === data.moves.length - 1}
                onPress={() => router.push({ pathname: '/document/[id]', params: { id: m.documentId } })} />
            ))}
          </View>
        )}
      </Card>

      {canEdit ? (
        <Button mode="text" icon={p.active ? 'archive-outline' : 'archive-arrow-up-outline'} textColor={p.active ? theme.colors.error : theme.colors.primary}
          onPress={() => setConfirm(true)}>{p.active ? t('action_deactivate') : t('action_activate')}</Button>
      ) : null}
      <ConfirmDialog visible={confirm} title={p.active ? t('action_deactivate') : t('action_activate')} body={p.active ? t('deactivate_product_body') : t('activate_product_body')}
        onConfirm={toggle} onDismiss={() => setConfirm(false)} destructive={p.active} />
      {snack}
    </Screen>
  );
}

/** Add or edit a (new-goods) product. Second-hand and consignment items are created by their own forms. */
export function ProductEditScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const op = useOperationId();
  const tx = useTxDivision();
  const [form, setForm] = useState<{ data: ProductData; price: string; cost: string; low: string; qty: number } | null>(null);
  const [date, setDate] = useState(todayEpochDay());
  const [pickCat, setPickCat] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    return { p: id ? await repo.getRecord<'product'>(id) : null, cats: await repo.listRecords(biz.bid, 'category', { activeOnly: true }) };
  }, [id, biz.bid]);
  if (data && !form) {
    const d = data.p?.data ?? emptyProduct({ taxBps: biz.business.defaultTaxBps });
    setForm({ data: d, price: toInput(d.pricePaise), cost: toInput(d.costPaise), low: d.lowStock === null ? '' : String(d.lowStock), qty: 0 });
  }
  if (!biz.can('manage_inventory') && !(id && biz.can('manage_purchases'))) return <NoAccess />;
  if (!form || !data) return <LoadingView />;
  const set = (patch: Partial<ProductData>) => setForm({ ...form, data: { ...form.data, ...patch } });
  const catName = data.cats.find((c) => c.id === form.data.categoryId)?.data.name ?? t('none');
  const isNew = !id;
  const showCost = biz.can('view_costs');

  const save = async () => {
    const e: Record<string, string> = {};
    const price = money0(form.price), cost = money0(form.cost);
    if (!form.data.name.trim()) e.name = t('error_required');
    if (price === null) e.price = t('error_invalid_amount');
    if (cost === null) e.cost = t('error_invalid_amount');
    if (form.low.trim() && !/^\d{1,4}$/.test(form.low.trim())) e.low = t('error_invalid_format');
    setErrors(e);
    if (Object.keys(e).length || saving) return;
    setSaving(true);
    setErr(null);
    if (isNew && !tx.division) return;
    const r = await saveProduct(await biz.ctx(isNew ? tx.division : (data.p?.division ?? null)), {
      opId: op.id, id: id ?? null, openingQty: isNew ? form.qty : 0, date,
      data: { ...form.data, pricePaise: price!, costPaise: cost!, lowStock: form.low.trim() ? Number(form.low) : null },
    });
    setSaving(false);
    if (r.ok) router.replace({ pathname: '/product/[id]', params: { id: r.value } });
    else {
      op.renew();
      if (r.error.code === 'validation' && r.error.field) setErrors({ [r.error.field]: et(r.error) ?? '' });
      else setErr(r.error);
    }
  };
  return (
    <Screen title={isNew ? t('action_add_product') : t('product_edit')} footer={<PrimaryButton onPress={save} loading={saving} disabled={isNew && !tx.division}>{t('action_save')}</PrimaryButton>}>
      {isNew ? <DivisionPicker {...tx.picker} /> : <DivisionPicker value={data.p?.division ?? null} onChange={() => undefined} allowed={tx.allowed} locked />}
      <ErrorBanner message={et(err)} />
      <Field label={t('field_product_name')} value={form.data.name} onChangeText={(v) => set({ name: v })} errorText={errors.name} autoFocus={isNew} />
      <SelectField label={t('field_category')} value={catName} onPress={() => setPickCat(true)} />
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <Field style={{ flex: 1 }} label={t('field_sku')} value={form.data.sku} onChangeText={(v) => set({ sku: v })} autoCapitalize="characters" errorText={errors.sku} />
        <Field style={{ flex: 1 }} label={t('field_barcode')} value={form.data.barcode} onChangeText={(v) => set({ barcode: v.replace(/\s/g, '') })} keyboardType="number-pad" errorText={errors.barcode} />
      </View>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        <MoneyField style={{ flex: 1 }} label={t('field_selling_price')} value={form.price} onChangeText={(v) => setForm({ ...form, price: v })} errorText={errors.price} />
        {showCost && form.data.ownership !== 'consignment' ? <MoneyField style={{ flex: 1 }} label={t('field_purchase_price')} value={form.cost} onChangeText={(v) => setForm({ ...form, cost: v })} errorText={errors.cost} /> : null}
      </View>
      <Text variant="labelLarge">{t('field_gst')}</Text>
      <ChipTabs value={String(form.data.taxBps)} onChange={(v) => set({ taxBps: Number(v) })} options={TAX_RATES_BPS.map((b) => ({ value: String(b), label: taxLabel(b) }))} />
      <Text variant="labelLarge" style={{ marginTop: space.sm }}>{t('field_condition')}</Text>
      <ChipTabs value={form.data.condition} onChange={(v: Condition) => set({ condition: v })} options={CONDITIONS.map((c) => ({ value: c, label: t(`condition_${c}`) }))} />
      <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
        <Field style={{ flex: 1 }} label={t('field_unit')} value={form.data.unit} onChangeText={(v) => set({ unit: v.slice(0, 16) })} />
        <Field style={{ flex: 1 }} label={t('field_low_stock_item')} value={form.low} onChangeText={(v) => setForm({ ...form, low: v.replace(/\D/g, '').slice(0, 4) })}
          keyboardType="number-pad" helper={t('field_low_stock_help', { arg1: biz.business.lowStockThreshold })} errorText={errors.low} />
      </View>
      <Field label={t('field_description')} value={form.data.description} onChangeText={(v) => set({ description: v })} multiline errorText={errors.description} />
      {isNew && biz.can('manage_inventory') ? (
        <Card title={t('opening_stock')}>
          <Text variant="bodySmall">{t('opening_stock_help')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text variant="bodyLarge">{t('field_qty')}</Text>
            <QtyStepper value={form.qty} min={0} onChange={(n) => setForm({ ...form, qty: n })} />
          </View>
          {form.qty > 0 ? <DateField label={t('field_date')} value={date} onChange={setDate} /> : null}
        </Card>
      ) : null}
      <PickerDialog visible={pickCat} title={t('field_category')} onDismiss={() => setPickCat(false)}
        items={[{ key: '', title: t('none') }, ...data.cats.map((c) => ({ key: c.id, title: c.data.name }))]}
        onPick={(k) => { set({ categoryId: k || null }); setPickCat(false); }}
        onCreate={async (q) => {
          setPickCat(false);
          if (!q.trim()) { router.push('/categories'); return; }
          const r = await saveCategory(await biz.ctx(), `cat-${op.id}-${q}`, null, { name: q.trim(), parentId: null });
          if (r.ok) set({ categoryId: r.value });
        }} createLabel={t('action_add_category')} />
    </Screen>
  );
}

export function CategoriesScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [err, setErr] = useState<AppError | null>(null);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    const [cats, products] = await Promise.all([repo.listRecords(biz.bid, 'category'), repo.listRecords(biz.bid, 'product', { activeOnly: true })]);
    const count = new Map<string, number>();
    for (const p of products) if (p.data.categoryId) count.set(p.data.categoryId, (count.get(p.data.categoryId) ?? 0) + 1);
    return { cats, count };
  }, [biz.bid]);
  if (!biz.can('manage_inventory')) return <NoAccess />;
  const save = async () => {
    const r = await saveCategory(await biz.ctx(), op.id, editing, { name, parentId: null });
    op.renew();
    if (r.ok) { setName(''); setEditing(null); setErr(null); } else setErr(r.error);
  };
  return (
    <Screen title={t('categories_title')}>
      <ErrorBanner message={et(err)} />
      <Card>
        <Field label={editing ? t('category_rename') : t('action_add_category')} value={name} onChangeText={setName} />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <PrimaryButton style={{ flex: 1 }} onPress={save} disabled={!name.trim()}>{t('action_save')}</PrimaryButton>
          {editing ? <Button onPress={() => { setEditing(null); setName(''); }}>{t('action_cancel')}</Button> : null}
        </View>
      </Card>
      <ListCard items={data?.cats ?? []} keyOf={(c) => c.id} empty={<EmptyState title={t('categories_empty')} body={t('categories_hint')} icon="shape-outline" />}
        render={(c) => (
          <ListRow title={c.data.name} subtitle={c.active ? t('label_products_count', { arg1: data?.count.get(c.id) ?? 0 }) : t('filter_inactive')} strike={!c.active}
            onPress={() => { setEditing(c.id); setName(c.data.name); }} />
        )} />
    </Screen>
  );
}

export function StockAdjustScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const et = useErrorText();
  const f = useFmt();
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const op = useOperationId();
  const [dir, setDir] = useState<'add' | 'remove'>('remove');
  const [qty, setQty] = useState(1);
  const [reason, setReason] = useState<AdjustmentReason>('damage');
  const [notes, setNotes] = useState('');
  const [date, setDate] = useState(todayEpochDay());
  const [err, setErr] = useState<AppError | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { data } = useLive(async () => {
    const repo = await getBusinessRepository();
    return { p: await repo.getRecord<'product'>(productId), qty: await repo.stockOf(biz.bid, productId) };
  }, [productId, biz.bid]);
  if (!biz.can('manage_inventory')) return <NoAccess />;
  if (!data?.p) return <LoadingView />;
  const reasons = ADJUSTMENT_REASONS.filter((r) => (dir === 'add' ? ['opening', 'count', 'found'] : ['count', 'damage', 'loss']).includes(r));
  const delta = dir === 'add' ? qty : -qty;
  const value = data.p.data.ownership === 'consignment' ? 0 : mul(data.p.data.costPaise, qty);
  const save = async () => {
    setConfirm(false);
    setSaving(true);
    const r = await adjustStock(await biz.ctx(), { opId: op.id, productId, qtyDelta: delta, reason, notes, date });
    setSaving(false);
    if (r.ok) router.back(); else { op.renew(); setErr(r.error); }
  };
  return (
    <Screen title={t('action_adjust_stock')} subtitle={data.p.data.name} footer={<PrimaryButton onPress={() => setConfirm(true)} loading={saving}>{t('action_save')}</PrimaryButton>}>
      <ErrorBanner message={et(err)} />
      <Card>
        <KV label={t('label_current_stock')} value={String(data.qty)} bold />
        <KV label={t('label_after_adjustment')} value={String(data.qty + delta)} tone={data.qty + delta < 0 ? 'negative' : undefined} />
        {biz.can('view_costs') && value ? <KV label={dir === 'add' ? t('label_value_added') : t('label_value_written_off')} value={f.money(value)} /> : null}
      </Card>
      <ChipTabs value={dir} onChange={(d) => { setDir(d); setReason(d === 'add' ? 'count' : 'damage'); }}
        options={[{ value: 'remove', label: t('adjust_remove'), icon: 'minus' }, { value: 'add', label: t('adjust_add'), icon: 'plus' }]} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="bodyLarge">{t('field_qty')}</Text>
        <QtyStepper value={qty} onChange={setQty} max={dir === 'remove' ? Math.max(1, data.qty) : 100_000} />
      </View>
      <Text variant="labelLarge">{t('field_reason')}</Text>
      <ChipTabs value={reason} onChange={setReason} options={reasons.map((r) => ({ value: r, label: t(`reason_${r}`) }))} />
      <DateField label={t('field_date')} value={date} onChange={setDate} />
      <Field label={t('field_notes')} value={notes} onChangeText={setNotes} multiline />
      <Banner icon="information-outline" text={dir === 'remove' ? t('adjust_loss_note') : t('adjust_gain_note')} />
      <ConfirmDialog visible={confirm} title={t('action_adjust_stock')} body={t('adjust_confirm', { arg1: delta > 0 ? `+${delta}` : String(delta), arg2: data.p.data.name })}
        onConfirm={save} onDismiss={() => setConfirm(false)} />
    </Screen>
  );
}
