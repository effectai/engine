// How numbers, addresses and times are written. The design's content rules:
// thousands separators, tabular figures, dates like "Fri 30 Oct 2026 18:02 UTC".

const NUMBER_LOCALE = "en-US";
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const SECONDS_PER_DAY = 86_400;
const LAMPORTS_DECIMALS = 9;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** A base unit amount as a decimal number, for display only. */
const toNumber = (amount: bigint, decimals: number) =>
  Number(amount) / 10 ** decimals;

/**
 * "277,560" or "310.5". Trailing zeros are dropped. With every decimal of the
 * token allowed, the amount is written exactly, without rounding. That is how
 * the amounts of a proposal's actions are shown.
 */
export const formatAmount = (
  amount: bigint,
  decimals: number,
  maximumFractionDigits = 2,
): string => {
  if (maximumFractionDigits < decimals) {
    return toNumber(amount, decimals).toLocaleString(NUMBER_LOCALE, {
      minimumFractionDigits: 0,
      maximumFractionDigits,
    });
  }
  if (amount < 0n) return `-${formatAmount(-amount, decimals, maximumFractionDigits)}`;
  const unit = 10n ** BigInt(decimals);
  const whole = (amount / unit).toLocaleString(NUMBER_LOCALE);
  const fraction = (amount % unit).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
};

/** "2.14M", "860K" or "412". For lists and cards. */
export const formatCompactAmount = (amount: bigint, decimals: number) => {
  const value = toNumber(amount, decimals);
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toLocaleString(NUMBER_LOCALE, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}M`;
  }
  if (value >= 10_000) {
    return `${Math.round(value / 1000).toLocaleString(NUMBER_LOCALE)}K`;
  }
  return value.toLocaleString(NUMBER_LOCALE, { maximumFractionDigits: 0 });
};

export const formatSol = (lamports: bigint, maximumFractionDigits = 4) =>
  formatAmount(lamports, LAMPORTS_DECIMALS, maximumFractionDigits);

export const formatCount = (count: number | bigint) =>
  Number(count).toLocaleString(NUMBER_LOCALE);

/** "21.40%". */
export const formatPercent = (ratio: number, fractionDigits = 2) =>
  `${(ratio * 100).toLocaleString(NUMBER_LOCALE, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}%`;

/** "1.63x" from a multiplier in basis points, where 10,000 is 1x. */
export const formatMultiplier = (multiplierBasisPoints: number) =>
  `${(multiplierBasisPoints / 10_000).toFixed(2)}x`;

/**
 * Reads what a person typed as an amount into base units. Null when it is
 * not a plain positive number or has more decimals than the token.
 */
export const parseAmount = (text: string, decimals: number): bigint | null => {
  const cleaned = text.replace(/,/g, "").trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const [wholePart, fractionPart = ""] = cleaned.split(".");
  if (fractionPart.length > decimals) return null;
  return (
    BigInt(wholePart) * 10n ** BigInt(decimals) +
    BigInt(fractionPart.padEnd(decimals, "0") || "0")
  );
};

/** "3pRt…K8wZ". */
export const shortenAddress = (fullAddress: string, edgeLength = 4) =>
  fullAddress.length <= edgeLength * 2 + 1
    ? fullAddress
    : `${fullAddress.slice(0, edgeLength)}…${fullAddress.slice(-edgeLength)}`;

/** Two characters to tell avatars apart. */
export const getAddressInitials = (fullAddress: string) =>
  fullAddress.slice(0, 2).toUpperCase();

/** Which of the five avatar colours an address gets. Stable per address. */
export const getAvatarColorIndex = (fullAddress: string) => {
  let checksum = 0;
  for (const character of fullAddress) checksum += character.charCodeAt(0);
  return (checksum % 5) + 1;
};

const toDate = (unixTimestamp: bigint | number) =>
  new Date(Number(unixTimestamp) * 1000);

const pad = (value: number) => String(value).padStart(2, "0");

/** "Fri 30 Oct 2026". */
export const formatDateUtc = (unixTimestamp: bigint | number) => {
  const date = toDate(unixTimestamp);
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
};

/** "Fri 30 Oct 2026 18:02 UTC". */
export const formatDateTimeUtc = (unixTimestamp: bigint | number) => {
  const date = toDate(unixTimestamp);
  return `${formatDateUtc(unixTimestamp)} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`;
};

const LONG_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "Wednesday 18 November 2026", in the viewer's own timezone (not UTC). */
export const formatLongLocalDate = (date: Date) =>
  `${LONG_WEEKDAYS[date.getDay()]}, ${LONG_MONTHS[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}`;

/** "2026-11-18" in the viewer's timezone, for a <time datetime> attribute. */
export const formatIsoLocalDate = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** "Oct 25". */
export const formatShortDateUtc = (unixTimestamp: bigint | number) => {
  const date = toDate(unixTimestamp);
  return `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
};

/** "2d 12h", "16h 5m", "12m" or "40s". The two largest units. */
export const formatDuration = (totalSeconds: bigint | number) => {
  const seconds = Math.max(0, Number(totalSeconds));
  const days = Math.floor(seconds / SECONDS_PER_DAY);
  const hours = Math.floor((seconds % SECONDS_PER_DAY) / SECONDS_PER_HOUR);
  const minutes = Math.floor((seconds % SECONDS_PER_HOUR) / SECONDS_PER_MINUTE);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return `${minutes}m`;
  return `${Math.floor(seconds)}s`;
};

/** "5 days", "1 day", "36 hours" or "50 seconds". For settings. */
export const formatPeriod = (totalSeconds: bigint | number) => {
  const seconds = Number(totalSeconds);
  const plural = (count: number, unit: string) =>
    `${formatCount(count)} ${unit}${count === 1 ? "" : "s"}`;
  if (seconds % SECONDS_PER_DAY === 0 && seconds > 0) {
    return plural(seconds / SECONDS_PER_DAY, "day");
  }
  if (seconds % SECONDS_PER_HOUR === 0 && seconds > 0) {
    return plural(seconds / SECONDS_PER_HOUR, "hour");
  }
  if (seconds % SECONDS_PER_MINUTE === 0 && seconds > 0) {
    return plural(seconds / SECONDS_PER_MINUTE, "minute");
  }
  return plural(seconds, "second");
};

/** "4 days ago", "3h ago" or "just now". */
export const formatTimeAgo = (
  unixTimestamp: bigint | number,
  currentUnixTimestamp: bigint | number,
) => {
  const elapsedSeconds = Number(currentUnixTimestamp) - Number(unixTimestamp);
  if (elapsedSeconds < SECONDS_PER_MINUTE) return "just now";
  if (elapsedSeconds < SECONDS_PER_DAY) return `${formatDuration(elapsedSeconds)} ago`;
  const days = Math.floor(elapsedSeconds / SECONDS_PER_DAY);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};

/** "EDP-07". Proposals are numbered by creation time, the oldest is 1. */
export const formatProposalNumber = (proposalNumber: number) =>
  `EDP-${String(proposalNumber).padStart(2, "0")}`;

export const toHex = (bytes: ArrayLike<number>) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const fromHex = (hexText: string): Uint8Array | null => {
  const cleaned = hexText.trim().replace(/^0x/, "");
  if (cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(cleaned)) return null;
  return Uint8Array.from(cleaned.match(/../g) ?? [], (pair) => parseInt(pair, 16));
};

/** "Oct 25, 18:02". Always UTC. */
export const formatShortDateTimeUtc = (unixTimestamp: bigint | number) => {
  const date = toDate(unixTimestamp);
  return `${formatShortDateUtc(unixTimestamp)}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
};

/** "1 voter" or "412 voters". */
export const formatVoterCount = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "voter" : "voters"}`;
