import React from 'react';
import { useWindowDimensions } from 'react-native';
import { Tabs } from 'expo-router';
import { Icon } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useRole } from '@/stores/sessionStore';
import { can } from '@/types/roles';
import { useAppTheme } from '@/theme/theme';

/** Bottom tabs on phones; a side rail on tablets / landscape (≥ 600 dp). Tabs follow the user's role. */
export default function TabsLayout() {
  const { t } = useTranslation();
  const theme = useAppTheme();
  const role = useRole();
  const wide = useWindowDimensions().width >= 600;
  const icon = (name: string) => function TabIcon({ color, size }: { color: unknown; size: number }) {
    return <Icon source={name} color={String(color)} size={size} />;
  };
  const parties = can(role, 'manage_customers') || can(role, 'manage_purchases') || can(role, 'view_financial_summary');
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        tabBarStyle: { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant },
        sceneStyle: { backgroundColor: theme.colors.background },
      }}
    >
      <Tabs.Screen name="dashboard" options={{ title: t('nav_dashboard'), tabBarIcon: icon('view-dashboard-outline') }} />
      <Tabs.Protected guard={can(role, 'manage_sales')}>
        <Tabs.Screen name="pos" options={{ title: t('nav_sell'), tabBarIcon: icon('point-of-sale') }} />
      </Tabs.Protected>
      <Tabs.Protected guard={can(role, 'view_inventory')}>
        <Tabs.Screen name="inventory" options={{ title: t('nav_stock'), tabBarIcon: icon('sofa-outline') }} />
      </Tabs.Protected>
      <Tabs.Protected guard={parties}>
        <Tabs.Screen name="parties" options={{ title: t('nav_parties'), tabBarIcon: icon('account-multiple-outline') }} />
      </Tabs.Protected>
      <Tabs.Screen name="more" options={{ title: t('nav_more'), tabBarIcon: icon('dots-grid') }} />
      {/* Reached from "More" (kept as tab routes so existing links like /team keep working). */}
      <Tabs.Protected guard={can(role, 'view_members')}>
        <Tabs.Screen name="team" options={{ title: t('nav_team'), href: null }} />
      </Tabs.Protected>
      <Tabs.Screen name="settings" options={{ title: t('nav_settings'), href: null }} />
    </Tabs>
  );
}
