import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Dialog, Portal, Text } from 'react-native-paper';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Banner, Card, ChipTabs, ListCard, ListRow, NoAccess, Screen, useFmt, useSnack } from '@/components/kit';
import { EmptyState, ErrorBanner, Field, LoadingView, useErrorText } from '@/components/ui';
import { useBiz, useOperationId } from '@/hooks/useBiz';
import { useLive } from '@/hooks/useLive';
import { getBusinessRepository } from '@/repositories';
import type { DivisionScope } from '@/features/accounting/ledger';
import { assignDivision, type AssignInput } from './assign';
import { AppError } from '@/types/models';
import { space } from '@/theme/theme';

type Target = { type: AssignInput['targetType']; id: string; title: string };

/**
 * Owner only: records made before the business had divisions that could NOT be classified
 * automatically (e.g. a sale with both kinds of items, or products with no ownership). Nothing is
 * guessed — the owner opens each one, decides, and the decision is kept as an audit record.
 */
export function ClassifyScreen() {
  const { t } = useTranslation();
  const f = useFmt();
  const biz = useBiz();
  const et = useErrorText();
  const op = useOperationId();
  const [target, setTarget] = useState<Target | null>(null);
  const [division, setDivision] = useState<DivisionScope | ''>('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<AppError | null>(null);
  const [snack, show] = useSnack();
  const { data } = useLive(async () => (await getBusinessRepository()).unclassified(biz.bid), [biz.bid]);
  if (biz.role !== 'owner' || !biz.both) return <NoAccess />;
  if (!data) return <LoadingView />;
  const count = data.products.length + data.documents.length + data.entries.length;
  const open = (x: Target) => { setTarget(x); setDivision(''); setReason(''); };
  const save = async () => {
    if (!target || !division) return;
    const r = await assignDivision(await biz.ctx(null), { opId: op.id, targetType: target.type, targetId: target.id, division, reason });
    op.renew();
    setTarget(null);
    if (r.ok) show(t('saved')); else setErr(r.error);
  };
  const view = (x: Target) => () => router.push(x.type === 'product' ? { pathname: '/product/[id]', params: { id: x.id } }
    : x.type === 'document' ? { pathname: '/document/[id]', params: { id: x.id } } : { pathname: '/entry/[id]', params: { id: x.id } });
  return (
    <Screen title={t('classify_title')}>
      <Banner icon="information-outline" text={t('classify_note')} />
      <ErrorBanner message={et(err)} />
      {count === 0 ? <EmptyState title={t('classify_done_title')} body={t('classify_done_body')} icon="check-circle-outline" /> : null}
      {data.products.length ? (
        <>
          <Text variant="titleSmall">{t('classify_products', { arg1: data.products.length })}</Text>
          <ListCard items={data.products} keyOf={(p) => p.id}
            render={(p) => <ListRow icon="sofa-outline" title={p.name} subtitle={t('classify_tap')} onPress={() => open({ type: 'product', id: p.id, title: p.name })} />} />
        </>
      ) : null}
      {data.documents.length ? (
        <>
          <Text variant="titleSmall">{t('classify_documents', { arg1: data.documents.length })}</Text>
          <ListCard items={data.documents} keyOf={(d) => d.id}
            render={(d) => <ListRow icon="file-document-outline" title={`${t(`doc_${d.docType}`)} ${d.number ?? ''}`} subtitle={f.day(d.entryEpochDay)}
              onPress={() => open({ type: 'document', id: d.id, title: `${t(`doc_${d.docType}`)} ${d.number ?? ''}` })} />} />
        </>
      ) : null}
      {data.entries.length ? (
        <>
          <Text variant="titleSmall">{t('classify_entries', { arg1: data.entries.length })}</Text>
          <ListCard items={data.entries} keyOf={(e) => e.id}
            render={(e) => <ListRow icon="book-outline" title={t(`entry_${e.type}`)} subtitle={`${f.day(e.entryEpochDay)}${e.narration ? ` · ${e.narration}` : ''}`}
              right={f.money(e.amountPaise)} onPress={() => open({ type: 'entry', id: e.id, title: t(`entry_${e.type}`) })} />} />
        </>
      ) : null}
      <Portal>
        <Dialog visible={!!target} onDismiss={() => setTarget(null)}>
          <Dialog.Title>{target?.title}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{ marginBottom: space.sm }}>{t('classify_dialog_body')}</Text>
            <ChipTabs value={division} onChange={(v) => setDivision(v as DivisionScope)} options={[
              { value: 'NEW', label: t('division_NEW') }, { value: 'OLD', label: t('division_OLD') },
              ...(target?.type === 'entry' ? [{ value: 'SHARED', label: t('division_SHARED') }] : []),
            ]} />
            <Field label={t('field_reason')} value={reason} onChangeText={setReason} />
            <Card style={{ marginTop: space.sm }}><Text variant="bodySmall">{t('classify_permanent')}</Text></Card>
          </Dialog.Content>
          <Dialog.Actions>
            {target ? <Button onPress={view(target)}>{t('action_view')}</Button> : null}
            <View style={{ flex: 1 }} />
            <Button onPress={() => setTarget(null)}>{t('action_cancel')}</Button>
            <Button mode="contained" disabled={!division} onPress={save}>{t('action_save')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      {snack}
    </Screen>
  );
}
