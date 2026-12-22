import React, { useEffect } from 'react';
import { View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { DivisionChip, DivisionSwitcher, useHeroDivision } from '@/components/kit';
import { useBiz } from '@/hooks/useBiz';
import { space, useAppTheme } from '@/theme/theme';

/**
 * The division switcher for list, book and report screens (Combined / New / Old). It changes the
 * app-wide view, which is remembered. Staff limited to one division just see which one it is.
 * `note` adds the reminder that pooled money (capital, transfers, shared bills) is in Combined only.
 */
export function DivisionBar({ note }: { note?: boolean }) {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const biz = useBiz();
  // Inside a Screen the switcher is shown in the navy hero (as on the dashboard), not in the content.
  const toHero = useHeroDivision();
  useEffect(() => {
    if (!toHero) return undefined;
    toHero({ note: !!note });
    return () => toHero(null);
  }, [toHero, note]);
  if (toHero) return null;
  return (
    <View style={{ gap: space.xs }}>
      {biz.views.length > 1
        ? <DivisionSwitcher value={biz.view} views={biz.views} onChange={biz.setView} compact />
        : <DivisionChip division={biz.allowed[0] ?? null} />}
      {note && biz.division ? <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{t('division_money_note')}</Text> : null}
    </View>
  );
}
