use anchor_lang::prelude::*;

use crate::StakeVoterErrors;

pub const REGISTRAR_SEED: &[u8] = b"registrar";
pub const VOTER_WEIGHT_RECORD_SEED: &[u8] = b"voter-weight-record";
pub const CONSTITUTION_SIGNATURE_SEED: &[u8] = b"constitution-signature";

/// Upper bounds that keep the weight math inside a u128. See `weight.rs`.
pub const MAX_AGE_BONUS_BASIS_POINTS: u32 = 1_000_000;
pub const MAX_AGE_BONUS_FULL_AFTER_DAYS: u32 = 36_500;

/// The settings the realm authority can change.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug, PartialEq, InitSpace)]
pub struct RegistrarConfig {
    /// Stake age before this time does not count.
    pub age_floor_timestamp: i64,
    /// Stake age, in days, at which the age bonus is complete.
    pub age_bonus_full_after_days: u32,
    /// The complete age bonus. 10,000 is +100%, so 2x. 0 means plain stake.
    pub max_age_bonus_basis_points: u32,
    /// The unstake delay of the staking program, in seconds.
    /// Voting time must stay below it. Without a vote lock, this
    /// is what stops the same tokens voting twice on one proposal.
    pub unstake_delay_seconds: u64,
    /// The fee for creating a proposal, in governing token base units.
    pub proposal_fee_amount: u64,
    /// The hash of the current constitution.
    pub constitution_hash: [u8; 32],
    /// The least a wallet must have staked to vote, in governing token base
    /// units. It counts the stake itself, before the age bonus. 0 lets any
    /// stake vote.
    pub min_stake_to_vote_amount: u64,
}

impl RegistrarConfig {
    pub fn validate(&self) -> Result<()> {
        require!(
            self.age_bonus_full_after_days >= 1
                && self.age_bonus_full_after_days <= MAX_AGE_BONUS_FULL_AFTER_DAYS
                && self.max_age_bonus_basis_points <= MAX_AGE_BONUS_BASIS_POINTS,
            StakeVoterErrors::InvalidAgeBonusConfig
        );
        Ok(())
    }
}

/// One per realm and governing token mint.
#[account]
#[derive(InitSpace)]
pub struct Registrar {
    pub governance_program_id: Pubkey,
    pub realm: Pubkey,
    /// The community mint. It is also the only accepted stake mint and the fee mint.
    pub governing_token_mint: Pubkey,
    pub staking_program_id: Pubkey,
    /// The token account that receives proposal fees.
    pub proposal_fee_destination: Pubkey,
    pub config: RegistrarConfig,
    pub bump: u8,
    pub reserved: [u8; 64],
}

/// Records which constitution a wallet signed.
#[account]
#[derive(InitSpace)]
pub struct ConstitutionSignature {
    pub registrar: Pubkey,
    pub voter: Pubkey,
    pub constitution_hash: [u8; 32],
    pub signed_at: i64,
    pub bump: u8,
}

/// VoterWeightAction as defined in spl-governance-addin-api.
/// Redefined here so Anchor exports it to the IDL.
#[derive(AnchorSerialize, AnchorDeserialize, Debug, Clone, Copy, PartialEq)]
pub enum VoterWeightAction {
    /// Cast a vote on a proposal. Target: proposal
    CastVote,
    /// Comment on a proposal. Target: proposal
    CommentProposal,
    /// Create a governance in a realm. Target: realm
    CreateGovernance,
    /// Create a proposal in a governance. Target: governance
    CreateProposal,
    /// Sign off a proposal. Target: proposal
    SignOffProposal,
}

/// VoterWeightRecord as defined in spl-governance-addin-api.
/// The account name gives it the discriminator the governance program expects.
#[account]
#[derive(Debug, PartialEq)]
pub struct VoterWeightRecord {
    pub realm: Pubkey,
    pub governing_token_mint: Pubkey,
    pub governing_token_owner: Pubkey,
    pub voter_weight: u64,
    pub voter_weight_expiry: Option<u64>,
    pub weight_action: Option<VoterWeightAction>,
    pub weight_action_target: Option<Pubkey>,
    pub reserved: [u8; 8],
}

impl VoterWeightRecord {
    /// Discriminator, three pubkeys, weight, and the three options at their largest.
    pub const SPACE: usize = 8 + 32 * 3 + 8 + (1 + 8) + (1 + 1) + (1 + 32) + 8;

    /// Make the record unusable until the next update.
    pub fn expire(&mut self) {
        self.voter_weight = 0;
        self.voter_weight_expiry = Some(0);
        self.weight_action = None;
        self.weight_action_target = None;
    }
}
