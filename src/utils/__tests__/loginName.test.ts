import { createHash } from 'node:crypto';
import { sha256Hex, normalizeName } from '@/utils/loginName';
it('matches node', () => {
  for (const s of ['', 'abc', 'ramesh kumar', 'राम कुमार', 'x'.repeat(1000), '😀 emoji']) expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
  expect(normalizeName('  Ramesh   KUMAR ')).toBe('ramesh kumar');
});
