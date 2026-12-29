import React from 'react';
import { useWindowDimensions } from 'react-native';
import { Tabs } from 'expo-router';
import { Icon } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useRole } from '@/stores/sessionStore';
import { can } from '@/types/roles';
import { useAppTheme } from '@/theme/theme';
import { AppTabBar } from '@/components/AppTabBar';

/** Dashboard is the starting tab (also for Expo Router's initial state). */
export const unstable_settings = { initialRouteName: 'dashboard' };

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
      // Phones: floating animated bar. Tablets / landscape: Material side rail.
      tabBar={wide ? undefined : (props) => <AppTabBar {...(props as unknown as Parameters<typeof AppTabBar>[0])} />}
      screenOptions={{
        headerShown: false,
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        tabBarStyle: { backgroundColor: theme.colors.surface, borderTopColor: theme.colors.outlineVariant },
        animation: 'shift',
        sceneStyle: { backgroundColor: theme.colors.background },
      }}
    >
      {/* Order: Sales · Stock · Dashboard (raised centre, the default tab) · Parties · More. */}
      <Tabs.Protected guard={can(role, 'manage_sales') || can(role, 'view_financial_summary')}>
        <Tabs.Screen name="pos" options={{ title: t('nav_sales'), tabBarIcon: icon('receipt-text-outline') }} />
      </Tabs.Protected>
      <Tabs.Protected guard={can(role, 'view_inventory')}>
        <Tabs.Screen name="inventory" options={{ title: t('nav_stock'), tabBarIcon: icon('sofa-outline') }} />
      </Tabs.Protected>
      <Tabs.Screen name="dashboard" options={{ title: t('nav_dashboard'), tabBarIcon: icon('view-dashboard') }} />
      <Tabs.Protected guard={parties}>
        <Tabs.Screen name="parties" options={{ title: t('nav_parties'), tabBarIcon: icon('account-multiple-outline') }} />
      </Tabs.Protected>
      <Tabs.Screen name="more" options={{ title: t('nav_more'), tabBarIcon: icon('dots-grid') }} />
    </Tabs>
  );
}
