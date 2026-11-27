import { describe, expect, it } from "vitest";

import {
  formatAmount,
  formatCompactAmount,
  formatDateTimeUtc,
  formatDateUtc,
  formatDuration,
  formatMultiplier,
  formatPercent,
  formatPeriod,
  formatProposalNumber,
  formatShortDateTimeUtc,
  formatSol,
  formatVoterCount,
  fromHex,
  parseAmount,
  shortenAddress,
  toHex,
} from "../src/lib/format";

const EFFECT_DECIMALS = 6;
const WEDNESDAY_11_NOVEMBER_2026 = 1_794_411_120n;

describe("amounts", () => {
  it("writes thousands separators and drops trailing zeros", () => {
    expect(formatAmount(1_234_567_500_000n, EFFECT_DECIMALS)).toBe("1,234,567.5");
    expect(formatAmount(1_000_000_000n, EFFECT_DECIMALS)).toBe("1,000");
  });

  it("rounds for display when fewer decimals are asked for", () => {
    expect(formatAmount(1_500_255_000n, EFFECT_DECIMALS)).toBe("1,500.26");
    expect(formatAmount(1n, EFFECT_DECIMALS)).toBe("0");
  });

  it("never rounds when every decimal of the token is allowed", () => {
    expect(formatAmount(1n, EFFECT_DECIMALS, EFFECT_DECIMALS)).toBe("0.000001");
    expect(formatAmount(999_999_999n, EFFECT_DECIMALS, EFFECT_DECIMALS)).toBe("999.999999");
    expect(formatAmount(1_500_000_000n, EFFECT_DECIMALS, EFFECT_DECIMALS)).toBe("1,500");
  });

  it("stays exact above what a JavaScript number can hold", () => {
    expect(formatAmount(12_345_678_901_234_567_891n, 9, 9)).toBe(
      "12,345,678,901.234567891",
    );
  });

  it("shortens large amounts for lists", () => {
    expect(formatCompactAmount(2_570_045_000_000n, EFFECT_DECIMALS)).toBe("2.57M");
    expect(formatCompactAmount(983_000_000_000n, EFFECT_DECIMALS)).toBe("983K");
    expect(formatCompactAmount(950_000_000n, EFFECT_DECIMALS)).toBe("950");
  });

  it("writes lamports as SOL", () => {
    expect(formatSol(37_998_900_000n)).toBe("37.9989");
    expect(formatSol(25_000_000_001n, 9)).toBe("25.000000001");
  });

  it("writes shares and multipliers", () => {
    expect(formatPercent(0.04)).toBe("4.00%");
    expect(formatMultiplier(20_000)).toBe("2.00x");
    expect(formatMultiplier(10_000)).toBe("1.00x");
  });
});

describe("reading an amount someone typed", () => {
  it("accepts whole numbers, decimals and thousands separators", () => {
    expect(parseAmount("1500", EFFECT_DECIMALS)).toBe(1_500_000_000n);
    expect(parseAmount("1,500.25", EFFECT_DECIMALS)).toBe(1_500_250_000n);
  });

  it("refuses more decimals than the token has", () => {
    expect(parseAmount("1.1234567", EFFECT_DECIMALS)).toBeNull();
  });

  it("refuses text, nothing and negative amounts", () => {
    expect(parseAmount("abc", EFFECT_DECIMALS)).toBeNull();
    expect(parseAmount("", EFFECT_DECIMALS)).toBeNull();
    expect(parseAmount("-5", EFFECT_DECIMALS)).toBeNull();
  });

  it("gives back what formatAmount wrote in full", () => {
    const amount = 123_456_789_012n;
    const written = formatAmount(amount, EFFECT_DECIMALS, EFFECT_DECIMALS);
    expect(parseAmount(written, EFFECT_DECIMALS)).toBe(amount);
  });
});

describe("times", () => {
  it("writes dates in UTC", () => {
    expect(formatDateUtc(WEDNESDAY_11_NOVEMBER_2026)).toBe("Wed 11 Nov 2026");
    expect(formatDateTimeUtc(WEDNESDAY_11_NOVEMBER_2026)).toBe("Wed 11 Nov 2026 15:32 UTC");
    expect(formatShortDateTimeUtc(WEDNESDAY_11_NOVEMBER_2026)).toBe("Nov 11, 15:32");
  });

  it("writes what is left of a countdown and never goes below zero", () => {
    expect(formatDuration(4 * 86_400 + 17 * 3600 + 120)).toBe("4d 17h");
    expect(formatDuration(90)).toBe("1m");
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(-5)).toBe("0s");
  });

  it("writes a setting in the largest unit that fits", () => {
    expect(formatPeriod(5 * 86_400)).toBe("5 days");
    expect(formatPeriod(86_400)).toBe("1 day");
    expect(formatPeriod(36 * 3600)).toBe("36 hours");
    expect(formatPeriod(60)).toBe("1 minute");
  });
});

describe("labels", () => {
  it("numbers proposals with at least two digits", () => {
    expect(formatProposalNumber(7)).toBe("EDP-07");
    expect(formatProposalNumber(123)).toBe("EDP-123");
  });

  it("counts voters in singular and plural", () => {
    expect(formatVoterCount(0)).toBe("0 voters");
    expect(formatVoterCount(1)).toBe("1 voter");
    expect(formatVoterCount(1412)).toBe("1,412 voters");
  });

  it("shortens an address to its ends", () => {
    expect(shortenAddress("FxsHx1RqryuXYAkLCgCCss56vV9YbfwpHwsZgDy1CUkJ")).toBe("FxsH…CUkJ");
  });

  it("writes and reads hex", () => {
    expect(toHex([0, 15, 255])).toBe("000fff");
    expect(Array.from(fromHex("000fff") ?? [])).toEqual([0, 15, 255]);
    expect(fromHex("xyz")).toBeNull();
  });
});
