import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Checkbox, Dialog, Portal, RadioButton, Switch, Text } from 'react-native-paper';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ErrorBanner, InfoCard, LoadingView, useErrorText } from '@/components/ui';
import { Avatar, GroupedItem, HeaderButton, NoAccess, Screen, StatusChip, SummaryStrip } from '@/components/kit';
import { businessService } from '@/firebase/businessService';
import { useRole, useSession } from '@/stores/sessionStore';
import { can, ASSIGNABLE_ROLES, type Role } from '@/types/roles';
import { AppError, type Member } from '@/types/models';
import { space, useAppTheme } from '@/theme/theme';
import { DIVISIONS, type Division } from '@/features/accounting/ledger';
import type { TranslationKey } from '@/localization/i18n';

const roleKey = (r: Role) => `role_${r}` as TranslationKey;

export function TeamScreen() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const et = useErrorText();
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const bid = session.business!.id;
  const myUid = session.user.uid;
  const isOwner = role === 'owner'; // also enforced by firestore.rules
  const [members, setMembers] = useState<Member[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);

  useEffect(() => businessService.observeMembers(bid, (m) => setMembers(m ?? [])), [bid]);

  const act = async (fn: () => Promise<{ ok: boolean; error?: AppError }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await fn();
    if (!r.ok) setError(r.error ?? new AppError('unknown'));
    setBusy(false);
  };

  if (!can(role, 'view_members')) return <NoAccess />;
  if (!members) return <LoadingView />;
  const active = members.filter((m) => m.active).length;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <Screen title={t('team_title')} subtitle={t('team_subtitle', { arg1: active })}>
        <ErrorBanner message={et(error)} />
        <SummaryStrip items={[
          { label: t('team_members'), value: String(members.length) },
          { label: t('label_active'), value: String(active), tone: 'positive' },
          { label: t('member_inactive'), value: String(members.length - active), tone: members.length - active ? 'warning' : undefined },
        ]} />
        {isOwner ? <InfoCard tone="muted" title={t('team_signup_title')} body={t('team_signup_help')} icon="account-plus-outline" /> : null}
        <View>
          {members.map((m, i) => {
            const editable = isOwner && m.role !== 'owner' && m.uid !== myUid;
            return (
              <GroupedItem key={m.uid} index={i} count={members.length}>
                <View style={styles.row}>
                  <Avatar name={m.displayName || m.email} size={44} />
                  <View style={{ flex: 1, marginHorizontal: space.md }}>
                    <Text variant="titleSmall" numberOfLines={1} style={{ fontWeight: '700' }}>{m.displayName}{m.uid === myUid ? ` (${t('member_you')})` : ''}</Text>
                    <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{m.email}</Text>
                    <View style={{ flexDirection: 'row', gap: space.xs, marginTop: 6, flexWrap: 'wrap' }}>
                      <StatusChip label={t(roleKey(m.role))} tone={m.role === 'owner' ? 'info' : 'neutral'} />
                      <StatusChip label={divisionsLabel(m.divisions, t)} tone="neutral" />
                      {!m.active ? <StatusChip label={t('member_inactive')} tone="negative" /> : null}
                    </View>
                  </View>
                  {can(role, 'view_audit_log') ? (
                    <HeaderButton icon="history" onPress={() => router.push({ pathname: '/audit', params: { userId: m.uid, name: m.displayName } })} label={t('activity_of', { arg1: m.displayName })} />
                  ) : null}
                  {editable ? <View style={{ marginLeft: space.sm }}><HeaderButton icon="pencil-outline" onPress={() => setEditing(m)} label={t('member_edit_title')} /></View> : null}
                </View>
              </GroupedItem>
            );
          })}
        </View>
      </Screen>

      {editing ? (
        <EditMember member={editing} onDismiss={() => setEditing(null)}
          onSave={(r, active, divs) => { const m = editing; setEditing(null); act(() => businessService.updateMember(bid, m.uid, r, active, divs)); }} />
      ) : null}
    </View>
  );
}

const divisionsLabel = (d: Division[], t: (k: string) => string) => (d.length >= 2 ? t('division_both') : d.map((x) => t(`division_${x}`)).join(', '));

/** Which divisions a staff member works in. At least one; NEW + OLD = both (and the Combined view). */
function DivisionAccess({ value, onChange }: { value: Division[]; onChange: (d: Division[]) => void }) {
  const { t } = useTranslation();
  return (
    <View style={{ marginTop: space.sm }}>
      <Text variant="labelLarge">{t('field_division_access')}</Text>
      {DIVISIONS.map((d) => (
        <Checkbox.Item key={d} label={t(`division_${d}`)} position="leading" labelStyle={{ textAlign: 'left' }}
          status={value.includes(d) ? 'checked' : 'unchecked'}
          onPress={() => onChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d])} />
      ))}
      {value.length === 0 ? <Text variant="bodySmall">{t('division_access_required')}</Text> : null}
    </View>
  );
}

function EditMember({ member, onSave, onDismiss }: { member: Member; onSave: (r: Role, active: boolean, divisions: Division[]) => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  const [role, setRole] = useState<Role>(member.role);
  const [divs, setDivs] = useState<Division[]>(member.divisions);
  const [active, setActive] = useState(member.active);
  return (
    <Portal>
      <Dialog visible onDismiss={onDismiss}>
        <Dialog.Title>{t('member_edit_title')}</Dialog.Title>
        <Dialog.Content>
          <Text variant="titleMedium">{member.displayName}</Text>
          <Text variant="bodySmall">{member.email}</Text>
          <RadioButton.Group value={role} onValueChange={(v) => setRole(v as Role)}>
            {ASSIGNABLE_ROLES.map((r) => <RadioButton.Item key={r} value={r} label={t(roleKey(r))} position="leading" labelStyle={{ textAlign: 'left' }} />)}
          </RadioButton.Group>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
            <Text style={{ flex: 1 }}>{t('member_active_switch')}</Text>
            <Switch value={active} onValueChange={setActive} />
          </View>
          <DivisionAccess value={divs} onChange={setDivs} />
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>{t('action_cancel')}</Button>
          <Button mode="contained" disabled={divs.length === 0} onPress={() => onSave(role, active, divs)}>{t('action_save')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', padding: space.md, paddingHorizontal: space.lg },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
