import React, { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Field } from '@/components/ui';
import { type LocalNames, scriptOf, suggest, translateText } from '@/localization/dynamic';
import { space } from '@/theme/theme';

export interface Bilingual { en: string; hi: string }

/** Form values for a record's text: its own per-language values, else the original / dictionary. */
export function toBilingual(original: string, names?: LocalNames): Bilingual {
  const s = scriptOf(original);
  return {
    en: names?.en ?? (s === 'hi' ? translateText(original, 'en') ?? '' : original),
    hi: names?.hi ?? (s === 'hi' ? original : original ? translateText(original, 'hi') ?? '' : ''),
  };
}

/**
 * What to save: `names` per language, and the original single value (`name`) kept in the language
 * it was first written in — so old screens, search, exports and invoices keep working unchanged.
 */
export function fromBilingual(original: string, v: Bilingual): { value: string; names: LocalNames } {
  const en = v.en.trim(), hi = v.hi.trim();
  const value = (scriptOf(original) === 'hi' ? hi || en : en || hi) || original.trim();
  return { value, names: { en, hi } };
}

/**
 * English + Hindi inputs for a name or description. Typing in one fills the other from the offline
 * furniture dictionary until the user edits that one by hand (then it is left alone).
 */
export function BilingualField({ label, value, onChange, errorText, multiline, autoFocus, maxLength }: {
  label: string; value: Bilingual; onChange: (v: Bilingual) => void; errorText?: string; multiline?: boolean; autoFocus?: boolean; maxLength?: number;
}) {
  const { t } = useTranslation();
  // A field is "auto" (dictionary-filled) until typed in; an empty field starts as auto.
  const [auto, setAuto] = useState({ en: !value.en, hi: !value.hi });
  const change = (lang: 'en' | 'hi', text: string) => {
    const other = lang === 'en' ? 'hi' : 'en';
    const next = { ...value, [lang]: text };
    if (auto[other]) next[other] = suggest(text, other);
    setAuto((a) => ({ ...a, [lang]: false }));
    onChange(next);
  };
  return (
    <View style={{ gap: space.xs }}>
      <Field label={`${label} · ${t('language_english')}`} value={value.en} onChangeText={(v) => change('en', v)} errorText={errorText}
        multiline={multiline} autoFocus={autoFocus} maxLength={maxLength} />
      <Field label={`${label} · ${t('language_hindi')}`} value={value.hi} onChangeText={(v) => change('hi', v)} multiline={multiline} maxLength={maxLength} />
    </View>
  );
}
