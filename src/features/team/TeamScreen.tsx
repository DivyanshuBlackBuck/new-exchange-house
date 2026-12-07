import React, { useEffect, useState } from 'react';
import { FlatList, Share, StyleSheet, View } from 'react-native';
import { Button, Dialog, FAB, IconButton, Portal, RadioButton, Surface, Switch, Text } from 'react-native-paper';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ConfirmDialog, EmptyState, ErrorBanner, LoadingView, SectionHeader, useErrorText } from '@/components/ui';
import { businessService } from '@/firebase/businessService';
import { useRole, useSession } from '@/stores/sessionStore';
import { can, INVITABLE_ROLES, invitableBy, type Role } from '@/types/roles';
import { AppError, type Invite, type Member } from '@/types/models';
import { formatDay, todayEpochDay } from '@/utils/dates';
import { radius, space, useAppTheme } from '@/theme/theme';
import { createInvite } from '@/features/business/actions';
import type { TranslationKey } from '@/localization/i18n';

const roleKey = (r: Role) => `role_${r}` as TranslationKey;
const expiryDay = (ms: number) => todayEpochDay(new Date(ms));

export function TeamScreen() {
  const { t, i18n } = useTranslation();
  const theme = useAppTheme();
  const et = useErrorText();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ invite?: string }>();
  const session = useSession((s) => s.session)!;
  const role = useRole();
  const bid = session.business!.id;
  const myUid = session.user.uid;
  const canInvite = can(role, 'manage_members');
  const canEdit = role === 'owner'; // also enforced by firestore.rules
  const [members, setMembers] = useState<Member[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  const [choosing, setChoosing] = useState(params.invite === '1' && canInvite);
  const [created, setCreated] = useState<Invite | null>(null);
  const [revoke, setRevoke] = useState<string | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);

  useEffect(() => businessService.observeMembers(bid, (m) => setMembers(m ?? [])), [bid]);
  useEffect(() => (canInvite ? businessService.observeInvites(bid, setInvites) : undefined), [bid, canInvite]);

  const act = async (fn: () => Promise<{ ok: boolean; error?: AppError }>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await fn();
    if (!r.ok) setError(r.error ?? new AppError('unknown'));
    setBusy(false);
  };
  const lang = i18n.language;
  const shareInvite = (inv: Invite) =>
    Share.share({ message: t('invite_share_text', { arg1: session.business!.name, arg2: inv.code, arg3: t(roleKey(inv.role)), arg4: formatDay(expiryDay(inv.expiresAtMillis), lang) }) });

  if (!members) return <LoadingView />;
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <FlatList
        data={members}
        keyExtractor={(m) => m.uid}
        contentContainerStyle={{ padding: space.lg, paddingTop: insets.top + space.lg, paddingBottom: 110, alignSelf: 'center', width: '100%', maxWidth: 720 }}
        ListHeaderComponent={
          <>
            <Text variant="headlineMedium">{t('team_title')}</Text>
            <ErrorBanner message={et(error)} />
            <SectionHeader title={t('team_members')} />
          </>
        }
        ItemSeparatorComponent={() => <View style={{ height: space.sm }} />}
        renderItem={({ item: m }) => {
          const editable = canEdit && m.role !== 'owner' && m.uid !== myUid;
          return (
            <Surface style={[styles.row, { backgroundColor: theme.colors.surface }]} elevation={1}>
              <View style={[styles.avatar, { backgroundColor: theme.colors.secondaryContainer }]}>
                <Text variant="titleMedium">{(m.displayName || '?').slice(0, 1).toUpperCase()}</Text>
              </View>
              <View style={{ flex: 1, marginHorizontal: space.md }}>
                <Text variant="titleSmall" numberOfLines={1}>{m.displayName}{m.uid === myUid ? ` (${t('member_you')})` : ''}</Text>
                <Text variant="bodySmall" numberOfLines={1} style={{ color: theme.colors.onSurfaceVariant }}>{m.email}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text variant="labelLarge" style={{ color: theme.colors.primary }}>{t(roleKey(m.role))}</Text>
                {!m.active ? <Text variant="labelSmall" style={{ color: theme.colors.error }}>{t('member_inactive')}</Text> : null}
              </View>
              {can(role, 'view_audit_log') ? (
                <IconButton icon="history" onPress={() => router.push({ pathname: '/audit', params: { userId: m.uid, name: m.displayName } })}
                  accessibilityLabel={t('activity_of', { arg1: m.displayName })} />
              ) : null}
              {editable ? <IconButton icon="pencil-outline" onPress={() => setEditing(m)} accessibilityLabel={t('member_edit_title')} /> : null}
            </Surface>
          );
        }}
        ListFooterComponent={
          canInvite ? (
            <>
              <SectionHeader title={t('team_invites')} />
              {invites.length === 0 ? <EmptyState title={t('team_no_invites')} body={t('join_help')} icon="account-plus-outline" /> : null}
              {invites.map((inv) => (
                <Surface key={inv.code} style={[styles.row, { backgroundColor: theme.colors.surface, marginBottom: space.sm }]} elevation={1}>
                  <View style={{ flex: 1 }}>
                    <Text variant="titleMedium" style={{ fontFamily: 'monospace' }}>{inv.code}</Text>
                    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
                      {t(roleKey(inv.role))} • {t('invite_expires', { arg1: formatDay(expiryDay(inv.expiresAtMillis), lang) })}
                    </Text>
                  </View>
                  <IconButton icon="share-variant-outline" onPress={() => shareInvite(inv)} accessibilityLabel={t('action_share')} />
                  <Button textColor={theme.colors.error} onPress={() => setRevoke(inv.code)}>{t('action_revoke')}</Button>
                </Surface>
              ))}
            </>
          ) : undefined
        }
      />
      {canInvite ? (
        <FAB icon="account-plus-outline" label={t('action_invite')} style={[styles.fab, { backgroundColor: theme.colors.primary }]} color={theme.colors.onPrimary}
          onPress={() => setChoosing(true)} loading={busy} />
      ) : null}

      <RolePicker visible={choosing} roles={invitableBy(role)} title={t('action_invite')} subtitle={t('invite_choose_role')}
        onDismiss={() => setChoosing(false)}
        onPick={(r) => { setChoosing(false); act(async () => { const res = await createInvite(session, r); if (res.ok) setCreated(res.value); return res; }); }} />

      <Portal>
        <Dialog visible={!!created} onDismiss={() => setCreated(null)}>
          <Dialog.Title>{t('invite_created_title')}</Dialog.Title>
          <Dialog.Content>
            <Surface style={{ padding: space.md, borderRadius: radius.sm, backgroundColor: theme.colors.secondaryContainer, marginBottom: space.md }} elevation={0}>
              <Text variant="headlineMedium" style={{ fontFamily: 'monospace', textAlign: 'center' }} selectable>{created?.code}</Text>
            </Surface>
            <Text variant="bodyMedium">{created ? t('invite_created_body', { arg1: formatDay(expiryDay(created.expiresAtMillis), lang) }) : ''}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button icon="content-copy" onPress={() => created && Clipboard.setStringAsync(created.code)}>{t('action_copy')}</Button>
            <Button icon="share-variant-outline" onPress={() => created && shareInvite(created)}>{t('action_share')}</Button>
            <Button onPress={() => setCreated(null)}>{t('action_close')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>

      <ConfirmDialog visible={!!revoke} title={t('revoke_confirm_title')} body={t('revoke_confirm_body', { arg1: revoke ?? '' })}
        confirmText={t('action_revoke')} destructive onDismiss={() => setRevoke(null)}
        onConfirm={() => { const c = revoke!; setRevoke(null); act(() => businessService.revokeInvite(c)); }} />

      {editing ? (
        <EditMember member={editing} onDismiss={() => setEditing(null)}
          onSave={(r, active) => { const m = editing; setEditing(null); act(() => businessService.updateMember(bid, m.uid, r, active)); }} />
      ) : null}
    </View>
  );
}

function RolePicker({ visible, roles, title, subtitle, onPick, onDismiss }: {
  visible: boolean; roles: Role[]; title: string; subtitle: string; onPick: (r: Role) => void; onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Role | undefined>(roles[0]);
  return (
    <Portal>
      <Dialog visible={visible} onDismiss={onDismiss}>
        <Dialog.Title>{title}</Dialog.Title>
        <Dialog.Content>
          <Text variant="bodyMedium">{subtitle}</Text>
          <RadioButton.Group value={selected ?? ''} onValueChange={(v) => setSelected(v as Role)}>
            {roles.map((r) => <RadioButton.Item key={r} value={r} label={t(roleKey(r))} position="leading" labelStyle={{ textAlign: 'left' }} />)}
          </RadioButton.Group>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>{t('action_cancel')}</Button>
          <Button mode="contained" disabled={!selected} onPress={() => selected && onPick(selected)}>{t('action_continue')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

function EditMember({ member, onSave, onDismiss }: { member: Member; onSave: (r: Role, active: boolean) => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  const [role, setRole] = useState<Role>(member.role);
  const [active, setActive] = useState(member.active);
  return (
    <Portal>
      <Dialog visible onDismiss={onDismiss}>
        <Dialog.Title>{t('member_edit_title')}</Dialog.Title>
        <Dialog.Content>
          <Text variant="titleMedium">{member.displayName}</Text>
          <Text variant="bodySmall">{member.email}</Text>
          <RadioButton.Group value={role} onValueChange={(v) => setRole(v as Role)}>
            {INVITABLE_ROLES.map((r) => <RadioButton.Item key={r} value={r} label={t(roleKey(r))} position="leading" labelStyle={{ textAlign: 'left' }} />)}
          </RadioButton.Group>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.sm }}>
            <Text style={{ flex: 1 }}>{t('member_active_switch')}</Text>
            <Switch value={active} onValueChange={setActive} />
          </View>
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss}>{t('action_cancel')}</Button>
          <Button mode="contained" onPress={() => onSave(role, active)}>{t('action_save')}</Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', padding: space.md, borderRadius: radius.md },
  avatar: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  fab: { position: 'absolute', right: space.lg, bottom: space.lg },
});
