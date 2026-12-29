import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Translation of business data (product / category / expense-category names, descriptions) between
 * English and Hindi — fully offline, no API, nothing leaves the phone.
 *
 * 1. A record may carry its own names per language (`names: { en, hi }`, entered by the admin).
 * 2. Otherwise a built-in furniture dictionary translates the text when EVERY word is known
 *    ("Wooden Dining Table" → "लकड़ी डाइनिंग टेबल"); numbers and sizes like 6*4 pass through.
 * 3. Otherwise the original text is shown, exactly as saved. Original values are never changed.
 *
 * Customer names, phone numbers, emails, addresses, notes, IDs and invoice numbers are never
 * passed through this — they always show as entered.
 */
export type Lang = 'en' | 'hi';
export interface LocalNames { en?: string; hi?: string }

/** [English, Hindi] — single words and common phrases (longest phrase wins). */
const DICT: [string, string][] = [
  // phrases
  ['dining table', 'डाइनिंग टेबल'], ['dining set', 'डाइनिंग सेट'], ['tea table', 'टी टेबल'], ['coffee table', 'कॉफ़ी टेबल'],
  ['centre table', 'सेंटर टेबल'], ['center table', 'सेंटर टेबल'], ['dressing table', 'ड्रेसिंग टेबल'], ['study table', 'स्टडी टेबल'],
  ['computer table', 'कंप्यूटर टेबल'], ['side table', 'साइड टेबल'], ['office table', 'ऑफ़िस टेबल'], ['office chair', 'ऑफ़िस कुर्सी'],
  ['plastic chair', 'प्लास्टिक कुर्सी'], ['shoe rack', 'जूता रैक'], ['tv unit', 'टीवी यूनिट'], ['sofa set', 'सोफ़ा सेट'], ['sofa cum bed', 'सोफ़ा कम बेड'],
  ['double bed', 'डबल बेड'], ['single bed', 'सिंगल बेड'], ['king size', 'किंग साइज़'], ['queen size', 'क्वीन साइज़'], ['bunk bed', 'बंक बेड'],
  ['book shelf', 'बुक शेल्फ़'], ['wall shelf', 'दीवार शेल्फ़'], ['steel almirah', 'स्टील अलमारी'], ['kitchen cabinet', 'किचन कैबिनेट'],
  ['rocking chair', 'रॉकिंग कुर्सी'], ['bean bag', 'बीन बैग'], ['second hand', 'पुराना'], ['old furniture', 'पुराना फ़र्नीचर'], ['new furniture', 'नया फ़र्नीचर'],
  // words
  ['furniture', 'फ़र्नीचर'], ['sofa', 'सोफ़ा'], ['bed', 'बेड'], ['cot', 'खाट'], ['table', 'टेबल'], ['chair', 'कुर्सी'], ['chairs', 'कुर्सियाँ'],
  ['almirah', 'अलमारी'], ['almari', 'अलमारी'], ['wardrobe', 'अलमारी'], ['cupboard', 'अलमारी'], ['cabinet', 'कैबिनेट'], ['drawer', 'दराज़'],
  ['drawers', 'दराज़'], ['counter', 'काउंटर'], ['shelf', 'शेल्फ़'], ['rack', 'रैक'], ['stool', 'स्टूल'], ['bench', 'बेंच'], ['diwan', 'दीवान'],
  ['divan', 'दीवान'], ['mattress', 'गद्दा'], ['pillow', 'तकिया'], ['cushion', 'कुशन'], ['mirror', 'शीशा'], ['dressing', 'ड्रेसिंग'],
  ['swing', 'झूला'], ['jhula', 'झूला'], ['cradle', 'पालना'], ['recliner', 'रिक्लाइनर'], ['showcase', 'शोकेस'], ['locker', 'लॉकर'],
  ['safe', 'तिजोरी'], ['desk', 'डेस्क'], ['dining', 'डाइनिंग'], ['kitchen', 'किचन'], ['office', 'ऑफ़िस'], ['study', 'स्टडी'], ['bedroom', 'बेडरूम'],
  ['wooden', 'लकड़ी'], ['wood', 'लकड़ी'], ['steel', 'स्टील'], ['iron', 'लोहा'], ['metal', 'धातु'], ['glass', 'कांच'], ['plastic', 'प्लास्टिक'],
  ['leather', 'लेदर'], ['fabric', 'कपड़ा'], ['teak', 'सागौन'], ['sheesham', 'शीशम'], ['plywood', 'प्लाईवुड'], ['marble', 'संगमरमर'], ['cane', 'बेंत'],
  ['double', 'डबल'], ['single', 'सिंगल'], ['king', 'किंग'], ['queen', 'क्वीन'], ['size', 'साइज़'], ['set', 'सेट'], ['seater', 'सीटर'],
  ['door', 'दरवाज़ा'], ['doors', 'दरवाज़े'], ['big', 'बड़ा'], ['small', 'छोटा'], ['large', 'बड़ा'], ['medium', 'मीडियम'], ['new', 'नया'], ['old', 'पुराना'],
  ['used', 'पुराना'], ['brown', 'भूरा'], ['black', 'काला'], ['white', 'सफ़ेद'], ['red', 'लाल'], ['blue', 'नीला'], ['green', 'हरा'], ['grey', 'स्लेटी'],
  ['gray', 'स्लेटी'], ['cream', 'क्रीम'], ['golden', 'सुनहरा'], ['with', 'के साथ'], ['and', 'और'], ['storage', 'स्टोरेज'], ['box', 'बॉक्स'],
  ['corner', 'कॉर्नर'], ['wall', 'दीवार'], ['unit', 'यूनिट'], ['tv', 'टीवी'], ['shoe', 'जूता'], ['book', 'बुक'], ['side', 'साइड'], ['centre', 'सेंटर'],
  ['center', 'सेंटर'], ['tea', 'टी'], ['coffee', 'कॉफ़ी'], ['computer', 'कंप्यूटर'], ['folding', 'फ़ोल्डिंग'], ['bunk', 'बंक'], ['rocking', 'रॉकिंग'],
  ['electronics', 'इलेक्ट्रॉनिक्स'], ['appliances', 'उपकरण'], ['fridge', 'फ़्रिज'], ['cooler', 'कूलर'], ['fan', 'पंखा'], ['decor', 'सजावट'],
  ['home', 'घर'], ['living', 'लिविंग'], ['room', 'रूम'], ['outdoor', 'आउटडोर'], ['garden', 'गार्डन'], ['kids', 'बच्चों का'], ['baby', 'बच्चे का'],
  ['rent', 'किराया'], ['salary', 'वेतन'], ['salaries', 'वेतन'], ['electricity', 'बिजली'], ['transport', 'ढुलाई'], ['repair', 'मरम्मत'],
  ['repairs', 'मरम्मत'], ['polish', 'पॉलिश'], ['labour', 'मज़दूरी'], ['labor', 'मज़दूरी'], ['tea and snacks', 'चाय-नाश्ता'], ['snacks', 'नाश्ता'],
  ['fuel', 'ईंधन'], ['petrol', 'पेट्रोल'], ['diesel', 'डीज़ल'], ['internet', 'इंटरनेट'], ['phone', 'फ़ोन'], ['advertising', 'विज्ञापन'],
  ['maintenance', 'रखरखाव'], ['cleaning', 'सफ़ाई'], ['packing', 'पैकिंग'], ['delivery', 'डिलीवरी'], ['misc', 'अन्य'], ['miscellaneous', 'अन्य'], ['other', 'अन्य'],
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const MAPS: Record<Lang, Map<string, string>> = { hi: new Map(), en: new Map() };
let LONGEST = 1;
for (const [en, hi] of DICT) {
  if (!MAPS.hi.has(norm(en))) MAPS.hi.set(norm(en), hi);
  if (!MAPS.en.has(norm(hi))) MAPS.en.set(norm(hi), en.replace(/\b\w/g, (c) => c.toUpperCase()));
  LONGEST = Math.max(LONGEST, en.split(' ').length, hi.split(' ').length);
}

const HINDI = /[\u0900-\u097F]/;
/** Which language a text is written in (Devanagari → Hindi). Empty / digits only → null. */
export function scriptOf(text: string): Lang | null {
  if (HINDI.test(text)) return 'hi';
  return /[A-Za-z]/.test(text) ? 'en' : null;
}

const cache = new Map<string, string | null>();
/** Words with no letters (6*4, 120cm, numbers, symbols) pass through unchanged. */
const passThrough = (w: string) => !/[A-Za-z\u0900-\u097F]/.test(w) || /\d/.test(w);

/**
 * Dictionary translation of a short text into `to`. Returns null when any word is unknown (then
 * the caller shows the original), so the result is never a half-translated mix.
 */
export function translateText(text: string, to: Lang): string | null {
  const key = `${to}|${text}`;
  if (cache.has(key)) return cache.get(key)!;
  const words = text.trim().split(/\s+/).filter(Boolean);
  const map = MAPS[to];
  const out: string[] = [];
  let ok = words.length > 0;
  for (let i = 0; ok && i < words.length;) {
    if (passThrough(words[i])) { out.push(words[i]); i++; continue; }
    let hit = false;
    for (let n = Math.min(LONGEST, words.length - i); n >= 1 && !hit; n--) {
      const phrase = norm(words.slice(i, i + n).join(' ').replace(/[(),.\-/]+$/g, ''));
      const v = map.get(phrase);
      if (v) { out.push(v); i += n; hit = true; }
    }
    if (!hit) ok = false;
  }
  const result = ok ? out.join(' ') : null;
  if (cache.size > 2000) cache.clear();
  cache.set(key, result);
  return result;
}

/** A name shown in `lang`: the record's own translation, else the dictionary, else the original. */
export function localName(name: string, names: LocalNames | undefined, lang: Lang): string {
  const own = names?.[lang]?.trim();
  if (own) return own;
  if (!name || scriptOf(name) === lang || scriptOf(name) === null) return name;
  return translateText(name, lang) ?? name;
}

/** Suggestion for the other-language field of a form (empty when the dictionary does not know it). */
export const suggest = (text: string, to: Lang): string => (text.trim() && scriptOf(text) !== to ? translateText(text, to) ?? '' : '');

/** Every name a record can be found by (search matches English and Hindi). */
export const searchNames = (name: string, names?: LocalNames) => [name, names?.en, names?.hi, translateText(name, 'hi'), translateText(name, 'en')].filter(Boolean).join(' ');

/** The app language as 'en' | 'hi'. Re-renders when the language changes (no restart needed). */
export function useLang(): Lang {
  const { i18n } = useTranslation();
  return i18n.language?.startsWith('hi') ? 'hi' : 'en';
}

/** `ln(name, names?)` — a business name in the current app language. */
export function useLocalName() {
  const lang = useLang();
  return useCallback((name: string, names?: LocalNames) => localName(name, names, lang), [lang]);
}
