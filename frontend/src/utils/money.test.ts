import { describe, expect, it } from 'vitest';
import {
  addMoney,
  compareMoney,
  daysUntil,
  describeApiError,
  formatDate,
  formatINR,
  fromMinor,
  monthGrid,
  mulMoney,
  percent,
  subMoney,
  sumMoney,
  toMinor,
} from './money';

describe('decimal-safe money utilities', () => {
  it('parses decimal strings into integer paise without float drift', () => {
    expect(toMinor('8000.00')).toBe(800000n);
    expect(toMinor('1234.5')).toBe(123450n);
    expect(toMinor('-0.99')).toBe(-99n);
    expect(toMinor('0.005')).toBe(1n); // half away from zero
    expect(toMinor(null)).toBe(0n);
    expect(fromMinor(800000n)).toBe('8000.00');
    expect(fromMinor(-99n)).toBe('-0.99');
  });

  it('adds and subtracts decimal strings exactly', () => {
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(addMoney('100.00', '250.75', '0.25')).toBe('351.00');
    expect(subMoney('100.00', '33.33')).toBe('66.67');
    expect(subMoney('10.00', '20.50')).toBe('-10.50');
    expect(sumMoney(['1.11', '2.22', '3.33'])).toBe('6.66');
    expect(compareMoney('100.00', '99.99')).toBe(1);
    expect(compareMoney('5.00', '5.00')).toBe(0);
  });

  it('multiplies money using fixed-point arithmetic', () => {
    expect(mulMoney('100.00', 0.15)).toBe('15.00');
    expect(mulMoney('999.99', 0.1)).toBe('100.00');
  });

  it('formats INR with Indian digit grouping', () => {
    expect(formatINR('1234567.89')).toBe('₹12,34,567.89');
    expect(formatINR('8000')).toBe('₹8,000.00');
    expect(formatINR('-8000.5')).toBe('-₹8,000.50');
    expect(formatINR('0')).toBe('₹0.00');
    expect(formatINR('1000.00', { sign: true })).toBe('+₹1,000.00');
    expect(formatINR(250000.25)).toBe('₹2,50,000.25');
  });

  it('formats percentages and dates', () => {
    expect(percent(30)).toBe('30.0%');
    expect(percent(12.345, 2)).toBe('12.35%');
    expect(percent(null)).toBe('0.0%');
    expect(formatDate('2026-12-26')).toMatch(/26/);
    expect(daysUntil('2026-12-30', '2026-12-26')).toBe(4);
    expect(monthGrid(2026, 11)).toHaveLength(33); // December 2026 begins Tuesday, 31 days
  });

  it('renders structured Sarvam fallback errors as safe strings', () => {
    expect(describeApiError(null)).toBeNull();
    expect(describeApiError(undefined)).toBeNull();
    expect(describeApiError('plain error')).toBe('plain error');
    expect(describeApiError({ code: 'invalid_api_key', message: 'Invalid API key' }))
      .toBe('Invalid API key (invalid_api_key)');
    expect(describeApiError({ code: 'network_error', message: '' })).toBe('network_error');
    expect(describeApiError({ unexpected: true })).toBe('AI service unavailable; showing a labelled fallback.');
  });
});
