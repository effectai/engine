import { describe, expect, it } from "vitest";
import { effectToLamports, lamportsToEffect } from "./units.js";

describe("effectToLamports", () => {
  it("converts whole and fractional amounts", () => {
    expect(effectToLamports("1")).toBe(1_000_000n);
    expect(effectToLamports("0.5")).toBe(500_000n);
    expect(effectToLamports("0.001")).toBe(1_000n);
    expect(effectToLamports(2.25)).toBe(2_250_000n);
  });

  it("rejects malformed amounts", () => {
    expect(() => effectToLamports("1.1234567")).toThrow();
    expect(() => effectToLamports("-1")).toThrow();
    expect(() => effectToLamports("abc")).toThrow();
    expect(() => effectToLamports("")).toThrow();
  });
});

describe("lamportsToEffect", () => {
  it("formats without trailing zeros", () => {
    expect(lamportsToEffect(1_000_000n)).toBe("1");
    expect(lamportsToEffect(500_000n)).toBe("0.5");
    expect(lamportsToEffect(1_000n)).toBe("0.001");
    expect(lamportsToEffect("2250000")).toBe("2.25");
    expect(lamportsToEffect(0n)).toBe("0");
  });

  it("round-trips with effectToLamports", () => {
    for (const amount of ["0.001", "1", "99.999999", "123.4"])
      expect(lamportsToEffect(effectToLamports(amount))).toBe(amount);
  });
});
