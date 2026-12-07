import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Switch, Text } from 'react-native-paper';
import { router, useLocalSearchParams } from 'expo-router';
import Constants from 'expo-constants';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Banner, Card, KV, ListCard, ListRow, NoAccess, Screen, StatusChip, useFmt, useSnack } from '@/components/kit';
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingView } from '@/components/ui';
import { useBiz } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import { getDb } from '@/database/expoDb';
import { computeAlerts, type Alert } from '@/features/alerts/alerts';
import { applyRestore, createBackup, parseBackup, previewRestore, type BackupFile, type RestorePreview } from '@/features/backup/backup';
import { REPORTS } from '@/features/reports/screens';
import { pickTextFile, shareCsv, shareJson, writeText } from '@/services/files';
import { remindersEnabled, setReminders } from '@/services/notifications';
import { useSyncStatus } from '@/services/sync/syncService';
import { todayEpochDay } from '@/utils/dates';
import { canPostEntry } from '@/types/roles';
import { space, useAppTheme } from '@/theme/theme';

const alertIcon: Record<Alert['kind'], string> = {
  low_stock: 'package-down', out_of_stock: 'package-variant-remove', customer_overdue: 'account-clock-outline', supplier_due: 'truck-alert-outline',
  delivery_due: 'truck-fast-outline', delivery_overdue: 'truck-alert', owner_payout: 'handshake-outline',
};

/** Translated one-line text for an alert (business names shown as entered). */
export function alertText(a: Alert, t: TFunction, money: (p: number) => string, day: (d: number) => string) {
  switch (a.kind) {
    case 'low_stock': return t('alert_low_stock', { arg1: a.name, arg2: a.qty ?? 0 });
    case 'out_of_stock': return t('alert_out_of_stock', { arg1: a.name });
    case 'customer_overdue': return t('alert_customer_overdue', { arg1: a.name, arg2: money(a.amount ?? 0), arg3: a.days ?? 0 });
    case 'supplier_due': return t('alert_supplier_due', { arg1: a.name, arg2: money(a.amount ?? 0) });
    case 'delivery_due': return t('alert_delivery_due', { arg1: a.name, arg2: day(a.day ?? 0) });
    case 'delivery_overdue': return t('alert_delivery_overdue', { arg1: a.name, arg2: day(a.day ?? 0) });
    case 'owner_payout': return t('alert_owner_payout', { arg1: a.name, arg2: money(a.amount ?? 0) });
  }
}
export const alertTarget = (a: Alert) =>
  a.kind === 'low_stock' || a.kind === 'out_of_stock' ? { pathname: '/product/[id]' as const, params: { id: a.targetId } }
    : a.kind === 'delivery_due' || a.kind === 'delivery_overdue' ? { pathname: '/order-edit' as const, params: { id: a.targetId } }
      : { pathname: '/party/[id]' as const, params: { id: a.targetId } };

export function useAlerts() {
  const biz = useBiz();
  return useLive(async () => computeAlerts(await getBusinessRepository(), biz.bid, todayEpochDay(), {
    lowStockThreshold: biz.business.lowStockThreshold, financial: biz.can('view_financial_summary'), orders: biz.can('manage_orders'),
  }), [biz.bid, biz.role, biz.business.lowStockThreshold]);
}

export function AlertsScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const { data } = useAlerts();
  const [on, setOn] = useState<boolean | null>(null);
  const [snack, show] = useSnack();
  useEffect(() => { remindersEnabled(biz.uid).then(setOn); }, [biz.uid]);
  return (
    <Screen title={t('alerts_title')}>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <View style={{ flex: 1 }}>
            <Text variant="titleSmall">{t('reminders_title')}</Text>
            <Text variant="bodySmall">{t('reminders_body')}</Text>
          </View>
          <Switch value={!!on} onValueChange={async (v) => { const r = await setReminders(biz.uid, v); setOn(r); if (v && !r) show(t('reminders_denied')); }}
            accessibilityLabel={t('reminders_title')} />
        </View>
      </Card>
      {!data ? <LoadingView /> : (
        <ListCard items={data} keyOf={(a) => `${a.kind}-${a.targetId}`} empty={<EmptyState title={t('alerts_empty')} body={t('alerts_empty_body')} icon="bell-check-outline" />}
          render={(a) => (
            <ListRow icon={alertIcon[a.kind]} title={alertText(a, t, f.money, f.day)} subtitle={t(`alert_kind_${a.kind}`)}
              tone={a.severity === 'critical' ? 'negative' : a.severity === 'warning' ? 'warning' : undefined} right=""
              onPress={() => router.push(alertTarget(a))} />
          )} />
      )}
      {snack}
    </Screen>
  );
}

export function AuditScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const params = useLocalSearchParams<{ userId?: string; name?: string }>();
  const { data } = useLive(async () => (await getBusinessRepository()).auditLogs(biz.bid, { userId: params.userId ?? null, limit: 500 }), [biz.bid, params.userId]);
  if (!biz.can('view_audit_log') && params.userId !== biz.uid) return <NoAccess />;
  const fmt = new Intl.DateTimeFormat(f.lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  const exportCsv = () => shareCsv('Audit-log', [[t('label_time'), t('label_user'), t('label_action'), t('label_record'), t('field_reason')],
    ...(data ?? []).map((a) => [fmt.format(new Date(a.timestampMillis)), a.userId, a.action, `${a.recordType}:${a.recordId}`, a.reason ?? ''])]);
  return (
    <Screen title={params.name ? t('activity_of', { arg1: params.name }) : t('audit_title')}
      actions={<Button icon="file-delimited-outline" onPress={exportCsv}>{t('action_export_csv')}</Button>}>
      <Banner icon="shield-check-outline" text={t('audit_note')} />
      {!data ? <LoadingView /> : (
        <ListCard items={data} keyOf={(a) => a.id} empty={<EmptyState title={t('audit_empty')} body="" icon="history" />}
          render={(a) => (
            <ListRow icon="history" title={t(`audit_${a.action.replace('.', '_')}`, { defaultValue: a.action })}
              subtitle={`${fmt.format(new Date(a.timestampMillis))}${a.userId === biz.uid ? ` · ${t('member_you')}` : ''}${a.reason ? ` · ${a.reason}` : ''}`}
              onPress={a.recordType === 'journal_entries' ? () => router.push({ pathname: '/entry/[id]', params: { id: a.recordId } })
                : ['sale', 'purchase', 'second_hand_purchase', 'consignment', 'consignment_intake'].includes(a.recordType) ? () => router.push({ pathname: '/document/[id]', params: { id: a.recordId } })
                  : undefined} />
          )} />
      )}
    </Screen>
  );
}

export function BackupScreen() {
  const { t } = useTranslation();
  const biz = useBiz();
  const sync = useSyncStatus();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<{ backup: BackupFile; preview: RestorePreview } | null>(null);
  const [snack, show] = useSnack();
  if (!biz.can('manage_backup')) return <NoAccess />;
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-');
  const meta = { businessId: biz.bid, businessName: biz.business.name, exportedBy: biz.uid, appVersion: Constants.expoConfig?.version ?? '' };
  const exportNow = async () => {
    setBusy(true);
    try {
      const b = await createBackup(await getDb(), meta);
      await shareJson(`NEH-backup-${stamp()}`, JSON.stringify(b));
    } finally { setBusy(false); }
  };
  const exportCsvs = async () => {
    const repo = await getBusinessRepository();
    const [products, stock, parties] = await Promise.all([repo.listRecords(biz.bid, 'product'), repo.stockMap(biz.bid), repo.listRecords(biz.bid, 'party')]);
    await shareCsv(`Products-${stamp()}`, [['id', t('field_product_name'), t('field_sku'), t('field_barcode'), t('ownership'), t('field_qty'), t('field_selling_price'), t('field_purchase_price'), t('label_status')],
      ...products.map((p) => [p.id, p.data.name, p.data.sku, p.data.barcode, p.data.ownership, stock.get(p.id) ?? 0, (p.data.pricePaise / 100).toFixed(2), (p.data.costPaise / 100).toFixed(2), p.active ? 'active' : 'inactive'])]);
    await shareCsv(`Contacts-${stamp()}`, [['id', t('field_name'), t('label_type'), t('field_phone'), t('field_email'), t('field_address'), t('field_gstin')],
      ...parties.map((p) => [p.id, p.data.name, p.data.kind, p.data.phone, p.data.email, p.data.address, p.data.gstin])]);
  };
  const choose = async () => {
    setProblem(null);
    try {
      const file = await pickTextFile();
      if (!file) return;
      const parsed = parseBackup(file.text, biz.bid);
      if (!parsed.ok) { setProblem(t(`backup_problem_${parsed.problem}`)); return; }
      setPending({ backup: parsed.backup, preview: await previewRestore(await getDb(), parsed.backup) });
    } catch {
      setProblem(t('backup_problem_not_json'));
    }
  };
  const restore = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const db = await getDb();
      // Safety copy of the current data before anything is added.
      await writeText(`NEH-safety-before-restore-${stamp()}.json`, JSON.stringify(await createBackup(db, meta)));
      const r = await applyRestore(db, pending.backup);
      show(t('backup_restored', { arg1: r.added }));
      setPending(null);
    } catch {
      setProblem(t('backup_problem_failed'));
    } finally { setBusy(false); }
  };
  const p = pending?.preview;
  return (
    <Screen title={t('backup_title')}>
      <Banner icon="shield-lock-outline" text={t('backup_note')} />
      {sync.pending ? <Banner icon="cloud-upload-outline" tone="warning" text={t('backup_unsynced', { arg1: sync.pending })} /> : null}
      <Card title={t('backup_export_title')}>
        <Text variant="bodySmall">{t('backup_export_body')}</Text>
        <Button mode="contained" icon="content-save-outline" loading={busy} style={{ marginTop: space.sm }} onPress={exportNow}>{t('action_export_backup')}</Button>
        <Button icon="file-delimited-outline" onPress={exportCsvs}>{t('action_export_master_csv')}</Button>
      </Card>
      <Card title={t('backup_restore_title')}>
        <Text variant="bodySmall">{t('backup_restore_body')}</Text>
        <Button mode="outlined" icon="file-upload-outline" style={{ marginTop: space.sm }} onPress={choose} disabled={busy}>{t('action_choose_backup')}</Button>
        <ErrorBanner message={problem} />
      </Card>
      {p ? (
        <Card title={t('backup_preview')}>
          <KV label={t('field_business_name')} value={p.businessName} />
          <KV label={t('backup_made_on')} value={new Date(p.exportedAt).toLocaleString()} />
          <KV label={t('backup_entries')} value={t('backup_new_of', { arg1: p.journal_entries.new, arg2: p.journal_entries.total })} />
          <KV label={t('backup_documents')} value={t('backup_new_of', { arg1: p.documents.new, arg2: p.documents.total })} />
          <KV label={t('backup_records')} value={t('backup_new_newer', { arg1: p.records.new, arg2: p.records.newer, arg3: p.records.total })} />
          <KV label={t('backup_audit')} value={t('backup_new_of', { arg1: p.audit_logs.new, arg2: p.audit_logs.total })} />
          <Text variant="bodySmall" style={{ marginTop: space.sm }}>{t('backup_restore_rules')}</Text>
        </Card>
      ) : null}
      <ConfirmDialog visible={!!pending} title={t('backup_confirm_title')} body={t('backup_confirm_body')} confirmText={t('action_restore')} onConfirm={restore} onDismiss={() => setPending(null)} />
      {snack}
    </Screen>
  );
}

/** "More" tab: every module the user's role can open. */
export function MoreScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  const { data: alerts } = useAlerts();
  const item = (show: boolean, icon: string, title: string, path: string, sub?: string, params?: Record<string, string>) =>
    show ? <ListRow key={path + (params ? JSON.stringify(params) : '')} icon={icon} title={title} subtitle={sub} onPress={() => router.push({ pathname: path as never, params })} /> : null;
  const sections: [string, (React.ReactNode | null)[]][] = [
    [t('more_daily'), [
      item(true, 'bell-outline', t('alerts_title'), '/alerts', alerts?.length ? t('alerts_count', { arg1: alerts.length }) : t('alerts_none')),
      item(biz.can('manage_sales') || biz.can('view_financial_summary'), 'receipt-text-outline', t('sales_history'), '/sales'),
      item(biz.can('manage_orders'), 'truck-delivery-outline', t('orders_title'), '/orders'),
      item(canPostEntry(biz.role, 'customer_receipt'), 'cash-plus', t('payment_title_receive'), '/payment', undefined, { mode: 'receive' }),
    ]],
    [t('more_buying'), [
      item(biz.can('manage_purchases'), 'cart-outline', t('purchases_title'), '/purchases'),
      item(biz.can('manage_purchases'), 'recycle', t('action_buy_used'), '/second-hand-new'),
      item(biz.can('manage_consignment') || biz.can('view_financial_summary'), 'handshake-outline', t('consignments_title'), '/consignments'),
      item(canPostEntry(biz.role, 'supplier_payment'), 'cash-minus', t('payment_title_pay'), '/payment', undefined, { mode: 'pay' }),
    ]],
    [t('more_money'), [
      item(biz.can('manage_expenses'), 'cash-minus', t('expenses_title'), '/expenses'),
      item(biz.can('manage_accounting') || biz.can('view_financial_summary'), 'book-open-variant', t('accounting_title'), '/accounting'),
      item(biz.can('view_reports'), 'chart-box-outline', t('reports_title'), '/reports', t('reports_count', { arg1: REPORTS.length })),
    ]],
    [t('more_admin'), [
      item(biz.can('view_members'), 'account-group-outline', t('nav_team'), '/team'),
      item(biz.can('view_audit_log'), 'shield-check-outline', t('audit_title'), '/audit'),
      item(biz.can('manage_backup'), 'database-export-outline', t('backup_title'), '/backup'),
      item(biz.can('manage_inventory'), 'shape-outline', t('categories_title'), '/categories'),
      item(true, 'cog-outline', t('nav_settings'), '/settings'),
    ]],
  ];
  return (
    <Screen title={t('nav_more')} back={false}>
      <Card>
        <Text variant="titleMedium">{biz.business.name}</Text>
        <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.xs }}>
          <StatusChip label={t(`role_${biz.role}`)} />
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{biz.session.user.email}</Text>
        </View>
      </Card>
      {sections.map(([title, items]) => items.some(Boolean) ? (
        <View key={title}>
          <Text variant="titleSmall" style={{ marginTop: space.md, marginBottom: space.xs }}>{title}</Text>
          <Card flush>{items}</Card>
        </View>
      ) : null)}
    </Screen>
  );
}
