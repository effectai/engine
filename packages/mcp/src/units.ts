export const LAMPORTS_PER_EFFECT = 1_000_000n;

export const effectToLamports = (input: string | number): bigint => {
  const trimmed = String(input).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed))
    throw new Error("Amount must be a number with up to 6 decimals");
  const [whole, frac = ""] = trimmed.split(".");
  const fracPadded = `${frac}000000`.slice(0, 6);
  return BigInt(whole) * LAMPORTS_PER_EFFECT + BigInt(fracPadded);
};

export const lamportsToEffect = (lamports: bigint | string): string => {
  const value = BigInt(lamports);
  const whole = value / LAMPORTS_PER_EFFECT;
  const frac = value % LAMPORTS_PER_EFFECT;
  if (frac === 0n) return whole.toString();
  return `${whole}.${frac.toString().padStart(6, "0").replace(/0+$/, "")}`;
};
