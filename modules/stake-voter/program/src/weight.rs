use anchor_lang::prelude::*;

use crate::{RegistrarConfig, StakeVoterErrors};

const SECONDS_PER_DAY: i64 = 86_400;
const BASIS_POINTS: u128 = 10_000;

/// The stake age that counts for voting, in seconds.
/// Age starts at the later of the stake start and the age floor, and stops
/// growing once the bonus is complete.
pub fn counted_stake_age_seconds(
    stake_start_time: i64,
    config: &RegistrarConfig,
    current_unix_timestamp: i64,
) -> i64 {
    let full_bonus_seconds = config.age_bonus_full_after_days as i64 * SECONDS_PER_DAY;
    let effective_start_time = stake_start_time.max(config.age_floor_timestamp);

    current_unix_timestamp
        .saturating_sub(effective_start_time)
        .clamp(0, full_bonus_seconds)
}

/// Voting weight of one stake:
/// `amount * (1 + max_bonus * counted_age / full_bonus_age)`.
///
/// With the bounds in `RegistrarConfig::validate` the largest product is
/// 2^64 * 2^20 * 2^32, which fits a u128.
pub fn stake_voting_weight(
    stake_amount: u64,
    stake_start_time: i64,
    config: &RegistrarConfig,
    current_unix_timestamp: i64,
) -> Result<u128> {
    let full_bonus_seconds = config.age_bonus_full_after_days as u128 * SECONDS_PER_DAY as u128;
    let counted_age_seconds =
        counted_stake_age_seconds(stake_start_time, config, current_unix_timestamp) as u128;

    let age_bonus = (stake_amount as u128)
        .checked_mul(config.max_age_bonus_basis_points as u128)
        .and_then(|product| product.checked_mul(counted_age_seconds))
        .and_then(|product| product.checked_div(BASIS_POINTS.checked_mul(full_bonus_seconds)?))
        .ok_or(StakeVoterErrors::VoterWeightOverflow)?;

    (stake_amount as u128)
        .checked_add(age_bonus)
        .ok_or(StakeVoterErrors::VoterWeightOverflow.into())
}

#[cfg(test)]
mod test {
    use super::*;

    const AGE_FLOOR: i64 = 1_736_074_800; // 2025-01-05 12:00:00 UTC

    /// The settings chosen for the DAO: up to 2x, complete after 1000 days.
    fn config() -> RegistrarConfig {
        RegistrarConfig {
            age_floor_timestamp: AGE_FLOOR,
            age_bonus_full_after_days: 1000,
            max_age_bonus_basis_points: 10_000,
            unstake_delay_seconds: 7 * 86_400,
            proposal_fee_amount: 0,
            constitution_hash: [0; 32],
            min_stake_to_vote_amount: 0,
        }
    }

    fn days(count: i64) -> i64 {
        count * SECONDS_PER_DAY
    }

    #[test]
    fn age_zero_gives_plain_stake() {
        let start = AGE_FLOOR + days(10);
        assert_eq!(
            stake_voting_weight(1_000_000, start, &config(), start).unwrap(),
            1_000_000
        );
    }

    #[test]
    fn two_hundred_days_adds_a_fifth() {
        let start = AGE_FLOOR + days(10);
        assert_eq!(
            stake_voting_weight(1_000_000, start, &config(), start + days(200)).unwrap(),
            1_200_000
        );
    }

    #[test]
    fn five_hundred_days_gives_one_and_a_half_times() {
        let start = AGE_FLOOR;
        assert_eq!(
            stake_voting_weight(1_000_000, start, &config(), start + days(500)).unwrap(),
            1_500_000
        );
    }

    #[test]
    fn the_bonus_stops_at_the_cap() {
        let start = AGE_FLOOR;
        let at_cap = stake_voting_weight(1_000_000, start, &config(), start + days(1000)).unwrap();
        let past_cap =
            stake_voting_weight(1_000_000, start, &config(), start + days(4000)).unwrap();
        assert_eq!(at_cap, 2_000_000);
        assert_eq!(past_cap, 2_000_000);
    }

    #[test]
    fn age_before_the_floor_does_not_count() {
        let now = AGE_FLOOR + days(673);
        let started_before_floor = AGE_FLOOR - days(900);
        assert_eq!(
            stake_voting_weight(1_000_000, started_before_floor, &config(), now).unwrap(),
            stake_voting_weight(1_000_000, AGE_FLOOR, &config(), now).unwrap()
        );
        assert_eq!(
            stake_voting_weight(1_000_000, started_before_floor, &config(), now).unwrap(),
            1_673_000
        );
    }

    #[test]
    fn a_start_in_the_future_gives_plain_stake() {
        let now = AGE_FLOOR + days(5);
        assert_eq!(
            stake_voting_weight(1_000_000, now + days(30), &config(), now).unwrap(),
            1_000_000
        );
    }

    #[test]
    fn age_matches_stake_score() {
        // Stake Score is age in seconds / 100 and stops at 864,000, so
        // votes = stake * (1 + score / 864,000).
        let start = AGE_FLOOR;
        let age_seconds = 12_345_600;
        let stake_score = age_seconds / 100;
        let stake_amount: u64 = 864_000_000_000;
        assert_eq!(
            stake_voting_weight(stake_amount, start, &config(), start + age_seconds).unwrap(),
            stake_amount as u128 + stake_amount as u128 * stake_score as u128 / 864_000
        );
    }

    #[test]
    fn a_larger_bonus_follows_the_same_formula() {
        // The old DAO formula: up to 6x, so 1x more for every 200 days.
        let mut six_times = config();
        six_times.max_age_bonus_basis_points = 50_000;
        let start = AGE_FLOOR;
        assert_eq!(
            stake_voting_weight(1_000_000, start, &six_times, start + days(200)).unwrap(),
            2_000_000
        );
        assert_eq!(
            stake_voting_weight(1_000_000, start, &six_times, start + days(1000)).unwrap(),
            6_000_000
        );
    }

    #[test]
    fn zero_bonus_gives_plain_stake() {
        let mut plain = config();
        plain.max_age_bonus_basis_points = 0;
        assert_eq!(
            stake_voting_weight(1_000_000, AGE_FLOOR, &plain, AGE_FLOOR + days(800)).unwrap(),
            1_000_000
        );
    }

    #[test]
    fn the_largest_allowed_settings_do_not_overflow() {
        let largest = RegistrarConfig {
            age_floor_timestamp: i64::MIN,
            age_bonus_full_after_days: crate::MAX_AGE_BONUS_FULL_AFTER_DAYS,
            max_age_bonus_basis_points: crate::MAX_AGE_BONUS_BASIS_POINTS,
            unstake_delay_seconds: 0,
            proposal_fee_amount: 0,
            constitution_hash: [0; 32],
            min_stake_to_vote_amount: 0,
        };
        largest.validate().unwrap();
        let weight = stake_voting_weight(u64::MAX, i64::MIN, &largest, i64::MAX).unwrap();
        assert_eq!(weight, u64::MAX as u128 * 101);
    }
}
