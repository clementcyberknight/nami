import { describe, expect, it } from 'vitest';
import {
  allocateMinor,
  calculateTaxMinor,
  divideAndRoundBigInt,
  formatBpsPercent,
  minorToDecimalString,
  minorUnitsSchema,
  multiplyMinor,
  parseMajorToMinor,
  parsePercentToBps,
  sumMinor,
} from '@pos/shared/money';

describe('exact money precision (@pos/shared/money)', () => {
  it('avoids IEEE 754 float traps when parsing and summing minor units', () => {
    const a = parseMajorToMinor('0.10');
    const b = parseMajorToMinor('0.20');
    const tricky = parseMajorToMinor('19.99');
    const withCommas = parseMajorToMinor('1,250.5');

    expect(a).toBe(10);
    expect(b).toBe(20);
    expect(sumMinor([a ?? 0, b ?? 0])).toBe(30);
    expect(tricky).toBe(1_999);
    expect(withCommas).toBe(125_050);
  });

  it('supports 0-decimal (JPY), 2-decimal (USD/NGN), and 3-decimal (KWD) currencies', () => {
    expect(parseMajorToMinor('1500', 0)).toBe(1_500);
    expect(parseMajorToMinor('15.5', 0)).toBeNull();
    expect(parseMajorToMinor('14.999', 2)).toBeNull();
    expect(parseMajorToMinor('1.505', 3)).toBe(1_505);
    expect(minorToDecimalString(1_505, 3)).toBe('1.505');
    expect(minorToDecimalString(1_500, 0)).toBe('1500');
    expect(minorToDecimalString(-205, 2)).toBe('-2.05');
  });

  it('calculates sales tax with exact BigInt half_up and half_even rounding, including negative refunds', () => {
    // 1005 cents * 100 bps (1%) = 10.05 cents -> 10
    expect(calculateTaxMinor(1_005, 100, 'half_up')).toBe(10);
    // Exact half: 15 cents * 1000 bps (10%) = 1.5 cents
    expect(calculateTaxMinor(15, 1_000, 'half_up')).toBe(2);
    expect(calculateTaxMinor(15, 1_000, 'half_even')).toBe(2);
    // Exact half on even quotient: 25 cents * 1000 bps (10%) = 2.5 cents
    expect(calculateTaxMinor(25, 1_000, 'half_up')).toBe(3);
    expect(calculateTaxMinor(25, 1_000, 'half_even')).toBe(2);
    // Negative refund symmetry (unlike JS Math.round(-1.5) === -1)
    expect(calculateTaxMinor(-15, 1_000, 'half_up')).toBe(-2);
    expect(calculateTaxMinor(-25, 1_000, 'half_up')).toBe(-3);
    expect(calculateTaxMinor(-25, 1_000, 'half_even')).toBe(-2);
  });

  it('handles exact BigInt division edge cases', () => {
    expect(divideAndRoundBigInt(5n, 2n, 'half_up')).toBe(3n);
    expect(divideAndRoundBigInt(5n, 2n, 'half_even')).toBe(2n);
    expect(divideAndRoundBigInt(7n, 2n, 'half_even')).toBe(4n);
    expect(divideAndRoundBigInt(-5n, 2n, 'half_up')).toBe(-3n);
  });

  it('allocates splits without ever losing or inventing a single cent (Fowler allocate)', () => {
    // $10.00 split 3 equal ways -> $3.34, $3.33, $3.33
    const threeWay = allocateMinor(1_000, [1, 1, 1]);
    expect(threeWay).toEqual([334, 333, 333]);
    expect(sumMinor(threeWay)).toBe(1_000);

    // Proportional discount of $5.00 across items priced $14.50, $13.50, $5.25
    const discountParts = allocateMinor(500, [1_450, 1_350, 525]);
    expect(sumMinor(discountParts)).toBe(500);
    expect(discountParts).toEqual([218, 203, 79]);
  });

  it('parses and formats basis-point tax rates accurately', () => {
    expect(parsePercentToBps('8')).toBe(800);
    expect(parsePercentToBps('7.5')).toBe(750);
    expect(parsePercentToBps('8.25')).toBe(825);
    expect(parsePercentToBps('0')).toBe(0);
    expect(parsePercentToBps('55')).toBeNull();
    expect(parsePercentToBps('-5')).toBeNull();
    expect(formatBpsPercent(800)).toBe('8%');
    expect(formatBpsPercent(750)).toBe('7.5%');
    expect(formatBpsPercent(825)).toBe('8.25%');
  });

  it('guards against non-integers and overflows', () => {
    expect(minorUnitsSchema.safeParse(1_999).success).toBe(true);
    expect(minorUnitsSchema.safeParse(19.99).success).toBe(false);
    expect(multiplyMinor(1_450, 3)).toBe(4_350);
    expect(() => multiplyMinor(19.99, 2)).toThrow(RangeError);
  });
});
