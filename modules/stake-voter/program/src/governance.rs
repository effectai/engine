//! Read only views of SPL Governance v3.1.3 accounts.
//!
//! The layouts mirror `governance/program/src/state` at commit 00fa982 of
//! Mythic-Project/spl-governance-v3.1.3. Only the leading fields this program
//! needs are declared. Borsh reads them and ignores the rest of the account.

use anchor_lang::prelude::*;

use crate::{Registrar, StakeVoterErrors};

/// `GovernanceAccountType` values, as stored in the first byte of every account.
const ACCOUNT_TYPE_PROPOSAL_V2: u8 = 14;
const ACCOUNT_TYPE_REALM_V2: u8 = 16;
const ACCOUNT_TYPE_GOVERNANCE_V2: u8 = 18;

/// Index of `CreateProposal` in the `GovernanceInstruction` enum.
pub const CREATE_PROPOSAL_INSTRUCTION_INDEX: u8 = 6;
/// Positions of the accounts of `CreateProposal` that this program checks.
pub const CREATE_PROPOSAL_REALM_ACCOUNT_INDEX: usize = 0;
pub const CREATE_PROPOSAL_GOVERNANCE_ACCOUNT_INDEX: usize = 2;
pub const CREATE_PROPOSAL_MINT_ACCOUNT_INDEX: usize = 4;
pub const CREATE_PROPOSAL_VOTER_WEIGHT_RECORD_ACCOUNT_INDEX: usize = 9;

#[derive(AnchorDeserialize)]
enum MintMaxVoterWeightSource {
    SupplyFraction(#[allow(dead_code)] u64),
    Absolute(#[allow(dead_code)] u64),
}

#[derive(AnchorDeserialize)]
#[allow(dead_code)]
struct RealmHeader {
    account_type: u8,
    community_mint: Pubkey,
    legacy1: u8,
    legacy2: u8,
    reserved: [u8; 6],
    min_community_weight_to_create_governance: u64,
    community_mint_max_voter_weight_source: MintMaxVoterWeightSource,
    council_mint: Option<Pubkey>,
    reserved_after_config: [u8; 6],
    legacy3: u16,
    authority: Option<Pubkey>,
}

#[derive(AnchorDeserialize)]
enum VoteThreshold {
    YesVotePercentage(#[allow(dead_code)] u8),
    QuorumPercentage(#[allow(dead_code)] u8),
    Disabled,
}

#[derive(AnchorDeserialize)]
#[allow(dead_code)]
struct GovernanceHeader {
    account_type: u8,
    realm: Pubkey,
    governed_account: Pubkey,
    reserved1: u32,
    community_vote_threshold: VoteThreshold,
    min_community_weight_to_create_proposal: u64,
    min_transaction_hold_up_time: u32,
    voting_base_time: u32,
}

#[derive(AnchorDeserialize)]
struct ProposalHeader {
    account_type: u8,
    governance: Pubkey,
    governing_token_mint: Pubkey,
}

/// Returns the current authority of a realm, after checking the realm belongs
/// to the governance program and has the given community mint.
pub fn get_realm_authority(
    realm_info: &AccountInfo,
    governance_program_id: &Pubkey,
    governing_token_mint: &Pubkey,
) -> Result<Pubkey> {
    require_keys_eq!(
        *realm_info.owner,
        *governance_program_id,
        StakeVoterErrors::InvalidRealm
    );

    let realm = RealmHeader::deserialize(&mut &realm_info.try_borrow_data()?[..])
        .map_err(|_| StakeVoterErrors::InvalidRealm)?;
    require!(
        realm.account_type == ACCOUNT_TYPE_REALM_V2,
        StakeVoterErrors::InvalidRealm
    );
    require_keys_eq!(
        realm.community_mint,
        *governing_token_mint,
        StakeVoterErrors::InvalidGoverningTokenMint
    );

    realm
        .authority
        .ok_or(StakeVoterErrors::InvalidRealmAuthority.into())
}

/// Asserts the account is a governance of the registrar's realm and returns
/// its voting time, in seconds.
pub fn get_governance_voting_time(
    governance_info: &AccountInfo,
    registrar: &Registrar,
) -> Result<u64> {
    require_keys_eq!(
        *governance_info.owner,
        registrar.governance_program_id,
        StakeVoterErrors::InvalidGovernance
    );

    let governance = GovernanceHeader::deserialize(&mut &governance_info.try_borrow_data()?[..])
        .map_err(|_| StakeVoterErrors::InvalidGovernance)?;
    require!(
        governance.account_type == ACCOUNT_TYPE_GOVERNANCE_V2,
        StakeVoterErrors::InvalidGovernance
    );
    require_keys_eq!(
        governance.realm,
        registrar.realm,
        StakeVoterErrors::InvalidGovernance
    );

    Ok(governance.voting_base_time as u64)
}

/// Asserts the account is a community proposal of the governance program and
/// returns the governance it belongs to.
pub fn get_proposal_governance(
    proposal_info: &AccountInfo,
    registrar: &Registrar,
) -> Result<Pubkey> {
    require_keys_eq!(
        *proposal_info.owner,
        registrar.governance_program_id,
        StakeVoterErrors::InvalidProposal
    );

    let proposal = ProposalHeader::deserialize(&mut &proposal_info.try_borrow_data()?[..])
        .map_err(|_| StakeVoterErrors::InvalidProposal)?;
    require!(
        proposal.account_type == ACCOUNT_TYPE_PROPOSAL_V2,
        StakeVoterErrors::InvalidProposal
    );
    require_keys_eq!(
        proposal.governing_token_mint,
        registrar.governing_token_mint,
        StakeVoterErrors::InvalidProposal
    );

    Ok(proposal.governance)
}
