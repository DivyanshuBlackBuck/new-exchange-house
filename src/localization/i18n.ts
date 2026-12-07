import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import enCore from './en.json';
import enModules from './en.modules.json';
import hiCore from './hi.json';
import hiModules from './hi.modules.json';

/**
 * UI text only. Business data (names, addresses, invoice numbers…) is never translated.
 * Default language: English. Each signed-in user's choice is applied by the preferences store.
 * Strings are split into the Phase-1 core file and the business-modules file.
 */
const en = { ...enCore, ...enModules };
const hi = { ...hiCore, ...hiModules };
const i18n = createInstance();
i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, hi: { translation: hi } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
export type TranslationKey = keyof typeof en;
