import { localName, scriptOf, searchNames, suggest, translateText } from '../dynamic';

describe('dynamic content translation (offline dictionary)', () => {
  it('translates known furniture names both ways, phrases first', () => {
    expect(translateText('Wooden Dining Table', 'hi')).toBe('लकड़ी डाइनिंग टेबल');
    expect(translateText('sofa set', 'hi')).toBe('सोफ़ा सेट');
    expect(translateText('अलमारी', 'en')).toBe('Almirah');
    expect(translateText('काउंटर', 'en')).toBe('Counter');
  });
  it('keeps sizes / numbers and never returns a half-translated mix', () => {
    expect(translateText('6*4 almirah', 'hi')).toBe('6*4 अलमारी');
    expect(translateText('Godrej almirah', 'hi')).toBeNull();
  });
  it('prefers the record\'s own translation, else dictionary, else the original', () => {
    expect(localName('Sofa', { hi: 'आरामदायक सोफ़ा' }, 'hi')).toBe('आरामदायक सोफ़ा');
    expect(localName('Sofa', undefined, 'hi')).toBe('सोफ़ा');
    expect(localName('Godrej Interio', undefined, 'hi')).toBe('Godrej Interio');
    expect(localName('6*4 अलमारी', undefined, 'en')).toBe('6*4 Almirah');
    expect(localName('6*4 अलमारी', undefined, 'hi')).toBe('6*4 अलमारी');
    expect(localName('', undefined, 'hi')).toBe('');
  });
  it('detects script, suggests the other language and searches both', () => {
    expect(scriptOf('बेड')).toBe('hi');
    expect(scriptOf('Bed')).toBe('en');
    expect(scriptOf('123')).toBeNull();
    expect(suggest('Double Bed', 'hi')).toBe('डबल बेड');
    expect(suggest('डबल बेड', 'hi')).toBe('');
    expect(searchNames('Sofa').toLowerCase()).toContain('सोफ़ा');
  });
});
