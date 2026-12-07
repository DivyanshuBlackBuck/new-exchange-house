import { add, formatCompact, formatINR, mul, MoneyError, parseRupees, rupees } from '../money';
import { validators } from '../validators';
import { epochDayOf, financialYearRange, lastNDays, monthRange, toIso, weekRange } from '../dates';
import { newInviteCode } from '../ids';
import { can, invitableBy, INVITABLE_ROLES } from '@/types/roles';

describe('money', () => {
  it('parses exactly', () => {
    expect(parseRupees('1500')).toBe(150_000);
    expect(parseRupees('1,500.5')).toBe(150_050);
    expect(parseRupees('₹ 1,23,456.75')).toBe(12_345_675);
    expect(parseRupees('0.01')).toBe(1);
    expect(parseRupees('0.1')! + parseRupees('0.2')!).toBe(30); // no 0.30000000000000004
    for (const bad of ['', 'abc', '-5', '1.234', '1.2.3', '12345678901234']) expect(parseRupees(bad)).toBeNull();
  });
  it('formats with Indian grouping', () => {
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINR(99_900)).toBe('₹999.00');
    expect(formatINR(1_00_000_00)).toBe('₹1,00,000.00');
    expect(formatINR(12_34_56_789_05)).toBe('₹12,34,56,789.05');
    expect(formatINR(-50_000)).toBe('-₹500.00');
    expect(formatCompact(rupees(1_25_000))).toBe('₹1.25L');
    expect(formatCompact(rupees(3_40_00_000))).toBe('₹3.4Cr');
  });
  it('rejects unsafe values instead of losing precision', () => {
    expect(() => add(Number.MAX_SAFE_INTEGER, 1)).toThrow(MoneyError);
    expect(() => mul(Number.MAX_SAFE_INTEGER, 2)).toThrow(MoneyError);
    expect(() => add(0.5, 1)).toThrow(MoneyError);
  });
});

describe('validators', () => {
  it('works', () => {
    expect(validators.email('owner@shop.in')).toBeNull();
    expect(validators.email('')).toBe('required');
    expect(validators.email('owner@')).toBe('invalid_format');
    expect(validators.password('abc12345')).toBeNull();
    expect(validators.password('abc1')).toBe('too_short');
    expect(validators.password('abcdefgh')).toBe('invalid_format');
    expect(validators.phone('')).toBeNull();
    expect(validators.phone('+91 9876543210')).toBeNull();
    expect(validators.phone('12345')).toBe('invalid_format');
    expect(validators.gstin('27AAPFU0939F1ZV')).toBeNull();
    expect(validators.gstin('27AAPFU0939F1Z')).toBe('invalid_format');
  });
  it('generated invite codes are valid', () => {
    for (let i = 0; i < 200; i++) expect(validators.inviteCode(newInviteCode())).toBeNull();
    expect(validators.inviteCode('ABCDEFGHI0')).toBe('invalid_format');
  });
});

describe('dates', () => {
  it('ranges', () => {
    const d = epochDayOf(2026, 12, 6); // Sunday
    expect(toIso(weekRange(d).start)).toBe('2026-11-30');
    expect(toIso(weekRange(d).end)).toBe('2026-12-06');
    expect(toIso(monthRange(d).end)).toBe('2026-12-31');
    expect(toIso(financialYearRange(d).start)).toBe('2026-04-01');
    expect(toIso(financialYearRange(epochDayOf(2027, 2, 1)).start)).toBe('2026-04-01');
    expect(toIso(lastNDays(d, 7).start)).toBe('2026-11-30');
  });
});

describe('roles', () => {
  it('permission matrix', () => {
    expect(can('owner', 'manage_business_settings')).toBe(true);
    expect(can('manager', 'manage_business_settings')).toBe(false);
    expect(can('sales', 'manage_sales')).toBe(true);
    expect(can('sales', 'view_financial_summary')).toBe(false);
    expect(can('inventory', 'view_reports')).toBe(false);
    expect(can('accountant', 'manage_members')).toBe(false);
    expect(INVITABLE_ROLES).not.toContain('owner');
    expect(invitableBy('manager')).not.toContain('manager');
    expect(invitableBy('sales')).toEqual([]);
  });
});
