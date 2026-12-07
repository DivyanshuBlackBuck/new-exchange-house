// Verifies every English UI string has a Hindi translation with the same {{placeholders}}.
import { readFileSync } from 'node:fs';
const load = (f) => JSON.parse(readFileSync(`src/localization/${f}`, 'utf8'));
const en = { ...load('en.json'), ...load('en.modules.json') };
const hi = { ...load('hi.json'), ...load('hi.modules.json') };
const untranslatable = new Set(['app_name', 'language_english', 'language_hindi']);
const ph = (s) => (s.match(/\{\{\w+\}\}/g) ?? []).sort().join(',');
const problems = [];
for (const [k, v] of Object.entries(en)) {
  if (untranslatable.has(k)) continue;
  if (!(k in hi)) problems.push(`missing hi: ${k}`);
  else if (ph(v) !== ph(hi[k])) problems.push(`placeholder mismatch: ${k}`);
  else if (typeof hi[k] !== 'string' || !hi[k].trim()) problems.push(`empty hi: ${k}`);
}
for (const k of Object.keys(hi)) if (!(k in en)) problems.push(`extra hi key: ${k}`);
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(`i18n OK: ${Object.keys(en).length - untranslatable.size} strings translated`);
