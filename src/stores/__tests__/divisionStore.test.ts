import { filterOf, scopeOf, txDivisionOf, viewOf } from '../divisionStore';

describe('app-wide furniture mode', () => {
  it('follows the business setting for staff in both divisions; missing = Combined', () => {
    expect(viewOf('NEW', ['NEW', 'OLD'])).toBe('NEW');
    expect(viewOf('OLD', ['NEW', 'OLD'])).toBe('OLD');
    expect(viewOf('ALL', ['NEW', 'OLD'])).toBe('ALL');
    expect(viewOf(undefined, ['NEW', 'OLD'])).toBe('ALL');
  });
  it('staff limited to one division always stay in it', () => {
    expect(viewOf('ALL', ['OLD'])).toBe('OLD');
    expect(viewOf('NEW', ['OLD'])).toBe('OLD');
  });
  it('drives query filters, transaction division and allowed divisions', () => {
    expect(filterOf('NEW')).toBe('NEW');
    expect(filterOf('ALL')).toBeNull();
    expect(txDivisionOf('OLD')).toBe('OLD');
    expect(txDivisionOf('ALL')).toBeNull();
    expect(scopeOf('NEW', ['NEW', 'OLD'])).toEqual(['NEW']);
    expect(scopeOf('ALL', ['NEW', 'OLD'])).toEqual(['NEW', 'OLD']);
  });
});
