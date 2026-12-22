import React from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatedSplash } from '@/components/motion';

/** Shown while the session (sign-in, membership, role) is verified — never the dashboard. */
export default function Splash() {
  const { t } = useTranslation();
  return <AnimatedSplash title={t('app_name')} subtitle={t('app_tagline')} />;
}
