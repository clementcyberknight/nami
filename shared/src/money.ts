import { z } from 'zod';

/**
 * Exact monetary arithmetic & storage utilities for Maya POS.
 *
 * Design principles (Martin Fowler Money pattern + SQLite INTEGER minor units):
 * - All amounts are stored & transported as safe integers in minor units (e.g. cents, kobo).
 * - Never use IEEE 754 floats for parsing, addition, subtraction, tax, discounts, or allocation.
 * - Tax & percentage math uses exact BigInt numerator/denominator arithmetic with explicit
 *   rounding modes (`half_up` for commercial sales tax, `half_even` for banker's rounding).
 * - Splits & proportional discounts use largest-remainder allocation so sum(parts) === total.
 */

export const SUPPORTED_CURRENCIES = ['USD', 'NGN', 'EUR', 'GBP', 'JPY', 'KWD'] as const;

export type CurrencyCode = (typeof SUPPORTED_CURRENCIES)[number];

export interface CurrencySpec {
  readonly code: CurrencyCode;
  readonly symbol: string;
  /** Number of decimal places per ISO 4217 (0 for JPY, 2 for USD/NGN/EUR/GBP, 3 for KWD). */
  readonly exponent: 0 | 2 | 3;
}

export const CURRENCIES: Readonly<Record<CurrencyCode, CurrencySpec>> = {
  USD: { code: 'USD', symbol: '$', exponent: 2 },
  NGN: { code: 'NGN', symbol: '₦', exponent: 2 },
  EUR: { code: 'EUR', symbol: '€', exponent: 2 },
  GBP: { code: 'GBP', symbol: '£', exponent: 2 },
  JPY: { code: 'JPY', symbol: '¥', exponent: 0 },
  KWD: { code: 'KWD', symbol: 'KD', exponent: 3 },
};

export type RoundingMode = 'half_up' | 'half_even';

export const BASIS_POINTS_SCALE = 10_000n;
export const MAX_TAX_RATE_BPS = 5_000; // 50.00%

/** Zod schema for any validated integer minor-unit amount (safe for SQLite INTEGER & JS Number). */
export const minorUnitsSchema = z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER);
export const nonNegativeMinorUnitsSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const taxRateBpsSchema = z.number().int().min(0).max(MAX_TAX_RATE_BPS);

export function assertSafeMinorUnits(value: number, label = 'amount'): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer in minor units`);
  }

  return value;
}

function toSafeNumber(value: bigint, label = 'result'): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(-Number.MAX_SAFE_INTEGER)) {
    throw new RangeError(`${label} exceeds safe integer bounds`);
  }

  return Number(value);
}

/**
 * Exact BigInt division `numerator / denominator` with explicit rounding mode.
 * Zero floating-point operations — immune to IEEE 754 representation drift and
 * symmetric around zero for negative refunds.
 */
export function divideAndRoundBigInt(
  numerator: bigint,
  denominator: bigint,
  mode: RoundingMode = 'half_up',
): bigint {
  if (denominator <= 0n) {
    throw new RangeError('denominator must be a positive integer');
  }

  if (numerator === 0n) return 0n;

  const negative = numerator < 0n;
  const absNum = negative ? -numerator : numerator;
  const quotient = absNum / denominator;
  const remainder = absNum % denominator;
  const twiceRemainder = remainder * 2n;

  let rounded = quotient;

  if (twiceRemainder > denominator) {
    rounded = quotient + 1n;
  } else if (twiceRemainder === denominator) {
    if (mode === 'half_up') {
      rounded = quotient + 1n;
    } else if (quotient % 2n !== 0n) {
      rounded = quotient + 1n;
    }
  }

  return negative ? -rounded : rounded;
}

/** Exact addition of minor-unit integers with safe-integer guard. */
export function sumMinor(values: readonly number[]): number {
  let acc = 0n;

  for (const value of values) {
    acc += BigInt(assertSafeMinorUnits(value));
  }

  return toSafeNumber(acc, 'sumMinor');
}

/** Exact subtraction `leftMinor - rightMinor` in integer minor units. */
export function subtractMinor(leftMinor: number, rightMinor: number): number {
  assertSafeMinorUnits(leftMinor, 'leftMinor');
  assertSafeMinorUnits(rightMinor, 'rightMinor');

  return toSafeNumber(BigInt(leftMinor) - BigInt(rightMinor), 'subtractMinor');
}

/** Exact line total: `unitPriceMinor * quantity` without float drift. */
export function multiplyMinor(unitPriceMinor: number, quantity: number): number {
  assertSafeMinorUnits(unitPriceMinor, 'unitPriceMinor');
  assertSafeMinorUnits(quantity, 'quantity');

  return toSafeNumber(BigInt(unitPriceMinor) * BigInt(quantity), 'multiplyMinor');
}

/**
 * Calculates tax in minor units from an integer amount and a basis-point rate
 * (1 bps = 0.01%, 800 bps = 8.00%, 825 bps = 8.25%).
 * Uses exact BigInt math — zero float division.
 */
export function calculateTaxMinor(
  amountMinor: number,
  taxRateBps: number,
  mode: RoundingMode = 'half_up',
): number {
  assertSafeMinorUnits(amountMinor, 'amountMinor');
  assertSafeMinorUnits(taxRateBps, 'taxRateBps');

  if (taxRateBps < 0) {
    throw new RangeError('taxRateBps must be non-negative');
  }

  const tax = divideAndRoundBigInt(BigInt(amountMinor) * BigInt(taxRateBps), BASIS_POINTS_SCALE, mode);

  return toSafeNumber(tax, 'calculateTaxMinor');
}

/**
 * Martin Fowler's exact penny allocation using the largest-remainder method.
 * Splits `totalMinor` across `weights` so `sum(result) === totalMinor` always
 * (never loses or invents a cent on 3-way splits or proportional discounts).
 */
export function allocateMinor(totalMinor: number, weights: readonly number[]): readonly number[] {
  assertSafeMinorUnits(totalMinor, 'totalMinor');

  if (weights.length === 0) return [];

  const bigWeights = weights.map((weight) => {
    assertSafeMinorUnits(weight, 'weight');

    if (weight < 0) throw new RangeError('weights must be non-negative');

    return BigInt(weight);
  });

  const weightSum = bigWeights.reduce((acc, w) => acc + w, 0n);

  if (weightSum === 0n) {
    throw new RangeError('sum of weights must be greater than zero');
  }

  const negative = totalMinor < 0;
  const absTotal = BigInt(Math.abs(totalMinor));

  const shares = bigWeights.map((weight, index) => {
    const product = absTotal * weight;

    return {
      index,
      base: product / weightSum,
      remainder: product % weightSum,
    };
  });

  let remainderUnits = absTotal - shares.reduce((acc, s) => acc + s.base, 0n);

  // Distribute leftover minor units to the largest fractional remainders (tie-break by original order).
  const byRemainder = [...shares].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;

    return a.index - b.index;
  });

  for (let i = 0; i < byRemainder.length && remainderUnits > 0n; i += 1) {
    const target = byRemainder[i];

    if (target !== undefined) {
      target.base += 1n;
      remainderUnits -= 1n;
    }
  }

  return shares.map((share) => toSafeNumber(negative ? -share.base : share.base, 'allocateMinor'));
}

/**
 * Parses a human-entered major-unit decimal string (e.g. "14.50", "1,250", "14.5")
 * into exact integer minor units without ever calling `parseFloat` or `* 100`.
 * Returns `null` for malformed, negative, or over-precise inputs.
 */
export function parseMajorToMinor(
  raw: string,
  exponent: 0 | 2 | 3 = 2,
  options?: { readonly allowEmptyAsZero?: boolean },
): number | null {
  const cleaned = raw.trim().replaceAll(',', '');

  if (cleaned === '') {
    return options?.allowEmptyAsZero === true ? 0 : null;
  }

  if (exponent === 0) {
    if (!/^\d+$/.test(cleaned)) return null;
    const value = BigInt(cleaned);

    if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;

    return Number(value);
  }

  const pattern = new RegExp(`^(\\d+)(?:\\.(\\d{1,${String(exponent)}}))?$`);
  const match = pattern.exec(cleaned);

  if (match === null) return null;

  const wholePart = match[1] ?? '0';
  const fracPart = (match[2] ?? '').padEnd(exponent, '0');
  const scale = 10n ** BigInt(exponent);
  const minor = BigInt(wholePart) * scale + BigInt(fracPart);

  if (minor > BigInt(Number.MAX_SAFE_INTEGER)) return null;

  return Number(minor);
}

/**
 * Parses a percentage string (e.g. "8", "7.5", "8.25") into exact integer basis points
 * (0 to `maxBps`) without floating-point multiplication.
 */
export function parsePercentToBps(raw: string, maxBps = MAX_TAX_RATE_BPS): number | null {
  const cleaned = raw.trim();
  const match = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(cleaned);

  if (match === null) return null;
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? '').padEnd(2, '0'));
  const bps = whole * 100 + frac;

  if (!Number.isSafeInteger(bps) || bps < 0 || bps > maxBps) return null;

  return bps;
}

/** Formats basis points as a clean percent string (e.g. 800 -> "8%", 825 -> "8.25%"). */
export function formatBpsPercent(bps: number): string {
  assertSafeMinorUnits(bps, 'bps');
  const whole = Math.trunc(bps / 100);
  const frac = Math.abs(bps % 100);

  if (frac === 0) return `${String(whole)}%`;
  const fracStr = String(frac).padStart(2, '0').replace(/0$/, '');

  return `${String(whole)}.${fracStr}%`;
}

/** Converts minor units to a plain decimal string (e.g. 1450 -> "14.50") using pure integer math. */
export function minorToDecimalString(amountMinor: number, exponent: 0 | 2 | 3 = 2): string {
  assertSafeMinorUnits(amountMinor, 'amountMinor');
  const negative = amountMinor < 0;
  const abs = BigInt(Math.abs(amountMinor));

  if (exponent === 0) {
    return `${negative ? '-' : ''}${abs.toString()}`;
  }

  const scale = 10n ** BigInt(exponent);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(exponent, '0');

  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}
