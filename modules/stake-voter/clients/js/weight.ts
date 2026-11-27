// The voting weight formula. It mirrors program/src/weight.rs exactly, in
// integers, so the app shows the number the plugin will write.

const SECONDS_PER_DAY = 86_400n;
const BASIS_POINTS = 10_000n;

export type AgeBonusSettings = {
  ageFloorTimestamp: bigint;
  ageBonusFullAfterDays: number;
  maxAgeBonusBasisPoints: number;
};

const clamp = (value: bigint, lowest: bigint, highest: bigint) =>
  value < lowest ? lowest : value > highest ? highest : value;

/** Stake age that counts for voting, in seconds. */
export const getCountedStakeAgeSeconds = ({
  stakeStartTime,
  settings,
  currentUnixTimestamp,
}: {
  stakeStartTime: bigint;
  settings: AgeBonusSettings;
  currentUnixTimestamp: bigint;
}): bigint => {
  const fullBonusSeconds =
    BigInt(settings.ageBonusFullAfterDays) * SECONDS_PER_DAY;
  const effectiveStartTime =
    stakeStartTime > settings.ageFloorTimestamp
      ? stakeStartTime
      : settings.ageFloorTimestamp;

  return clamp(currentUnixTimestamp - effectiveStartTime, 0n, fullBonusSeconds);
};

/** Voting weight of one stake, in governing token base units. */
export const getStakeVotingWeight = ({
  stakeAmount,
  stakeStartTime,
  settings,
  currentUnixTimestamp,
}: {
  stakeAmount: bigint;
  stakeStartTime: bigint;
  settings: AgeBonusSettings;
  currentUnixTimestamp: bigint;
}): bigint => {
  const fullBonusSeconds =
    BigInt(settings.ageBonusFullAfterDays) * SECONDS_PER_DAY;
  const countedAgeSeconds = getCountedStakeAgeSeconds({
    stakeStartTime,
    settings,
    currentUnixTimestamp,
  });
  const ageBonus =
    (stakeAmount * BigInt(settings.maxAgeBonusBasisPoints) * countedAgeSeconds) /
    (BASIS_POINTS * fullBonusSeconds);

  return stakeAmount + ageBonus;
};
