//! Reads stake accounts of the Effect staking program and turns them into
//! voting weight.

use anchor_lang::prelude::*;
use anchor_spl::token::{self, TokenAccount};

use crate::{
    state::CONSTITUTION_SIGNATURE_SEED, weight::stake_voting_weight, ConstitutionSignature,
    Registrar, StakeVoterErrors,
};

/// Anchor discriminator of `StakeAccount` in the staking program.
const STAKE_ACCOUNT_DISCRIMINATOR: [u8; 8] = [80, 158, 67, 124, 50, 189, 192, 255];
/// Discriminator, amount, authority, lock_duration, stake_start_time,
/// weighted_amount, mint.
const STAKE_ACCOUNT_SIZE: usize = 8 + 8 + 32 + 8 + 8 + 16 + 32;

const AMOUNT_OFFSET: usize = 8;
const AUTHORITY_OFFSET: usize = 16;
const STAKE_START_TIME_OFFSET: usize = 56;

struct Stake {
    amount: u64,
    authority: Pubkey,
    stake_start_time: i64,
}

/// Parses a stake account. The staking program ID comes from the Registrar,
/// so this never relies on a program ID fixed at build time.
///
/// `StakeAccount.mint` is deliberately not read. The staking program never
/// sets it, so it says nothing about which token is staked.
fn load_stake(stake_account_info: &AccountInfo, staking_program_id: &Pubkey) -> Result<Stake> {
    require_keys_eq!(
        *stake_account_info.owner,
        *staking_program_id,
        StakeVoterErrors::InvalidStakeAccountOwner
    );

    let data = stake_account_info.try_borrow_data()?;
    require!(
        data.len() == STAKE_ACCOUNT_SIZE && data[..8] == STAKE_ACCOUNT_DISCRIMINATOR,
        StakeVoterErrors::InvalidStakeAccount
    );

    let mut amount_bytes = [0u8; 8];
    amount_bytes.copy_from_slice(&data[AMOUNT_OFFSET..AMOUNT_OFFSET + 8]);
    let mut authority_bytes = [0u8; 32];
    authority_bytes.copy_from_slice(&data[AUTHORITY_OFFSET..AUTHORITY_OFFSET + 32]);
    let mut stake_start_time_bytes = [0u8; 8];
    stake_start_time_bytes
        .copy_from_slice(&data[STAKE_START_TIME_OFFSET..STAKE_START_TIME_OFFSET + 8]);

    Ok(Stake {
        amount: u64::from_le_bytes(amount_bytes),
        authority: Pubkey::new_from_array(authority_bytes),
        stake_start_time: i64::from_le_bytes(stake_start_time_bytes),
    })
}

/// Returns the balance of a stake vault after checking that it is the vault
/// of the stake account and that it holds the governing token.
///
/// This is the check that stops stakes of made up tokens from voting.
fn load_vault_balance(
    stake_vault_info: &AccountInfo,
    stake_account_key: &Pubkey,
    registrar: &Registrar,
) -> Result<u64> {
    let (expected_vault, _) =
        Pubkey::find_program_address(&[stake_account_key.as_ref()], &registrar.staking_program_id);
    require_keys_eq!(
        *stake_vault_info.key,
        expected_vault,
        StakeVoterErrors::InvalidStakeVault
    );
    require_keys_eq!(
        *stake_vault_info.owner,
        token::ID,
        StakeVoterErrors::InvalidStakeVault
    );

    let vault = TokenAccount::try_deserialize(&mut &stake_vault_info.try_borrow_data()?[..])
        .map_err(|_| StakeVoterErrors::InvalidStakeVault)?;
    require_keys_eq!(
        vault.mint,
        registrar.governing_token_mint,
        StakeVoterErrors::InvalidStakeVaultMint
    );

    Ok(vault.amount)
}

/// What a voter's stake accounts count for.
pub struct VoterStake {
    /// The voting weight, with the age bonus.
    pub weight: u64,
    /// The stake itself, before the age bonus.
    pub staked_amount: u64,
}

/// Sums the voting weight and the stake of a voter's stake accounts, from
/// scratch. `stake_account_pairs` holds a stake account followed by its vault,
/// repeated.
pub fn compute_voter_weight(
    registrar: &Registrar,
    voter: &Pubkey,
    stake_account_pairs: &[AccountInfo],
    current_unix_timestamp: i64,
) -> Result<VoterStake> {
    require!(
        stake_account_pairs.len() % 2 == 0,
        StakeVoterErrors::InvalidStakeAccountPairs
    );

    let mut counted_stake_accounts: Vec<Pubkey> = Vec::with_capacity(stake_account_pairs.len() / 2);
    let mut total_weight: u128 = 0;
    let mut total_staked_amount: u64 = 0;

    for stake_account_pair in stake_account_pairs.chunks_exact(2) {
        let stake_account_info = &stake_account_pair[0];
        let stake_vault_info = &stake_account_pair[1];

        require!(
            !counted_stake_accounts.contains(stake_account_info.key),
            StakeVoterErrors::DuplicateStakeAccount
        );
        counted_stake_accounts.push(*stake_account_info.key);

        let stake = load_stake(stake_account_info, &registrar.staking_program_id)?;
        require_keys_eq!(
            stake.authority,
            *voter,
            StakeVoterErrors::StakeAuthorityMismatch
        );

        let vault_balance =
            load_vault_balance(stake_vault_info, stake_account_info.key, registrar)?;
        let stake_amount = stake.amount.min(vault_balance);
        total_staked_amount = total_staked_amount
            .checked_add(stake_amount)
            .ok_or(StakeVoterErrors::VoterWeightOverflow)?;

        let stake_weight = stake_voting_weight(
            stake_amount,
            stake.stake_start_time,
            &registrar.config,
            current_unix_timestamp,
        )?;
        total_weight = total_weight
            .checked_add(stake_weight)
            .ok_or(StakeVoterErrors::VoterWeightOverflow)?;
    }

    Ok(VoterStake {
        weight: u64::try_from(total_weight).map_err(|_| StakeVoterErrors::VoterWeightOverflow)?,
        staked_amount: total_staked_amount,
    })
}

/// Fails unless the voter has signed the registrar's current constitution.
pub fn assert_constitution_signed(
    constitution_signature_info: &AccountInfo,
    registrar_key: &Pubkey,
    registrar: &Registrar,
    voter: &Pubkey,
) -> Result<()> {
    let (expected_signature, _) = Pubkey::find_program_address(
        &[
            CONSTITUTION_SIGNATURE_SEED,
            registrar_key.as_ref(),
            voter.as_ref(),
        ],
        &crate::ID,
    );
    require_keys_eq!(
        *constitution_signature_info.key,
        expected_signature,
        StakeVoterErrors::ConstitutionNotSigned
    );
    require!(
        *constitution_signature_info.owner == crate::ID
            && !constitution_signature_info.data_is_empty(),
        StakeVoterErrors::ConstitutionNotSigned
    );

    let constitution_signature = ConstitutionSignature::try_deserialize(
        &mut &constitution_signature_info.try_borrow_data()?[..],
    )
    .map_err(|_| StakeVoterErrors::ConstitutionNotSigned)?;
    require!(
        constitution_signature.constitution_hash == registrar.config.constitution_hash,
        StakeVoterErrors::ConstitutionOutdated
    );

    Ok(())
}
