use anchor_lang::prelude::*;

use crate::{
    governance::{get_governance_voting_time, get_proposal_governance},
    stake::{assert_constitution_signed, compute_voter_weight},
    *,
};

/// Anyone can call this. It moves nothing and derives the weight from accounts
/// the voter owns. The governance instruction that uses the record still needs
/// the voter's or their delegate's signature.
#[derive(Accounts)]
pub struct UpdateVoterWeightRecord<'info> {
    pub registrar: Account<'info, Registrar>,

    #[account(
        mut,
        constraint = voter_weight_record.realm == registrar.realm
            @ StakeVoterErrors::InvalidVoterWeightRecord,
        constraint = voter_weight_record.governing_token_mint == registrar.governing_token_mint
            @ StakeVoterErrors::InvalidVoterWeightRecord,
    )]
    pub voter_weight_record: Account<'info, VoterWeightRecord>,

    /// CHECK: address, owner and hash are checked in the handler.
    pub constitution_signature: UncheckedAccount<'info>,

    /// CHECK: the proposal voted or commented on. Checked in the handler.
    pub proposal: UncheckedAccount<'info>,

    /// CHECK: the governance of the proposal. Checked in the handler.
    pub governance: UncheckedAccount<'info>,
}

impl<'info> UpdateVoterWeightRecord<'info> {
    pub fn handler(
        &mut self,
        action: VoterWeightAction,
        action_target: Pubkey,
        stake_account_pairs: &[AccountInfo],
    ) -> Result<()> {
        // Creating a proposal goes through begin_create_proposal, which charges the fee.
        require!(
            action == VoterWeightAction::CastVote || action == VoterWeightAction::CommentProposal,
            StakeVoterErrors::UnsupportedAction
        );

        require_keys_eq!(
            self.proposal.key(),
            action_target,
            StakeVoterErrors::ActionTargetMismatch
        );
        require_keys_eq!(
            get_proposal_governance(&self.proposal, &self.registrar)?,
            self.governance.key(),
            StakeVoterErrors::InvalidGovernance
        );
        let voting_time = get_governance_voting_time(&self.governance, &self.registrar)?;

        // Unstaked tokens cannot move for `unstake_delay_seconds`. While every
        // proposal closes sooner than that, tokens that voted cannot be staked
        // again from another wallet in time to vote on the same proposal.
        if action == VoterWeightAction::CastVote {
            require!(
                voting_time < self.registrar.config.unstake_delay_seconds,
                StakeVoterErrors::VotingTimeNotBelowUnstakeDelay
            );
        }

        let voter = self.voter_weight_record.governing_token_owner;
        assert_constitution_signed(
            &self.constitution_signature,
            &self.registrar.key(),
            &self.registrar,
            &voter,
        )?;

        let clock = Clock::get()?;
        let voter_stake = compute_voter_weight(
            &self.registrar,
            &voter,
            stake_account_pairs,
            clock.unix_timestamp,
        )?;
        if action == VoterWeightAction::CastVote {
            require!(
                voter_stake.staked_amount >= self.registrar.config.min_stake_to_vote_amount,
                StakeVoterErrors::StakeBelowMinimumToVote
            );
        }

        // Set, never add. The record is valid for this slot, action and target only.
        let voter_weight_record = &mut self.voter_weight_record;
        voter_weight_record.voter_weight = voter_stake.weight;
        voter_weight_record.voter_weight_expiry = Some(clock.slot);
        voter_weight_record.weight_action = Some(action);
        voter_weight_record.weight_action_target = Some(action_target);

        Ok(())
    }
}
