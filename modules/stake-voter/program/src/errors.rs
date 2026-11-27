use anchor_lang::prelude::*;

#[error_code]
pub enum StakeVoterErrors {
    #[msg("The realm account is not a realm of the governance program.")]
    InvalidRealm,
    #[msg("The governing token mint is not the community mint of the realm.")]
    InvalidGoverningTokenMint,
    #[msg("The signer is not the realm authority.")]
    InvalidRealmAuthority,
    #[msg("The age bonus settings are out of range.")]
    InvalidAgeBonusConfig,
    #[msg("The voter weight record belongs to another realm or mint.")]
    InvalidVoterWeightRecord,
    #[msg("This action is not supported by this instruction.")]
    UnsupportedAction,
    #[msg("The proposal account is not a proposal of this realm.")]
    InvalidProposal,
    #[msg("The governance account is not a governance of this realm.")]
    InvalidGovernance,
    #[msg("The action target does not match the accounts.")]
    ActionTargetMismatch,
    #[msg("Voting time must stay below the unstake delay.")]
    VotingTimeNotBelowUnstakeDelay,
    #[msg("This wallet has not signed the constitution.")]
    ConstitutionNotSigned,
    #[msg("This wallet signed an older constitution.")]
    ConstitutionOutdated,
    #[msg("The hash does not match the current constitution.")]
    ConstitutionHashMismatch,
    #[msg("Stake accounts must be passed as pairs of stake account and vault.")]
    InvalidStakeAccountPairs,
    #[msg("The stake account is not owned by the staking program.")]
    InvalidStakeAccountOwner,
    #[msg("The account is not a stake account.")]
    InvalidStakeAccount,
    #[msg("The stake account belongs to another wallet.")]
    StakeAuthorityMismatch,
    #[msg("The vault is not the vault of the stake account.")]
    InvalidStakeVault,
    #[msg("The vault does not hold the governing token.")]
    InvalidStakeVaultMint,
    #[msg("The same stake account was passed twice.")]
    DuplicateStakeAccount,
    #[msg("The voting weight does not fit in 64 bits.")]
    VoterWeightOverflow,
    #[msg("This instruction must be called directly, not from another program.")]
    MustBeTopLevelInstruction,
    #[msg("The next instruction must be CreateProposal for this governance and record.")]
    MissingCreateProposalInstruction,
    #[msg("EndCreateProposal for this record must follow CreateProposal.")]
    MissingEndCreateProposalInstruction,
    #[msg("This wallet has less staked than the minimum to vote.")]
    StakeBelowMinimumToVote,
}
