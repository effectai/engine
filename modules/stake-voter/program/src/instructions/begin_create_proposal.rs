use anchor_lang::{
    prelude::*,
    solana_program::sysvar::instructions::{
        load_current_index_checked, load_instruction_at_checked, ID as INSTRUCTIONS_SYSVAR_ID,
    },
    Discriminator,
};
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::{
    governance::{
        get_governance_voting_time, CREATE_PROPOSAL_GOVERNANCE_ACCOUNT_INDEX,
        CREATE_PROPOSAL_INSTRUCTION_INDEX, CREATE_PROPOSAL_MINT_ACCOUNT_INDEX,
        CREATE_PROPOSAL_REALM_ACCOUNT_INDEX, CREATE_PROPOSAL_VOTER_WEIGHT_RECORD_ACCOUNT_INDEX,
    },
    stake::{assert_constitution_signed, compute_voter_weight},
    *,
};

/// Position of the voter weight record in the accounts of `end_create_proposal`.
const END_CREATE_PROPOSAL_VOTER_WEIGHT_RECORD_ACCOUNT_INDEX: usize = 0;

/// The governance program never marks a record as used, and a record stays
/// valid for a whole slot. So this instruction only works as the first of
/// three: begin_create_proposal, the governance CreateProposal, and
/// end_create_proposal, which expires the record. One fee, one proposal.
#[derive(Accounts)]
pub struct BeginCreateProposal<'info> {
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

    /// CHECK: the governance the proposal is created in. Checked in the handler.
    pub governance: UncheckedAccount<'info>,

    /// Whoever pays the fee. The proposer or their delegate.
    pub fee_payer: Signer<'info>,

    #[account(mut, token::mint = registrar.governing_token_mint)]
    pub fee_payer_token_account: Account<'info, TokenAccount>,

    #[account(mut, address = registrar.proposal_fee_destination)]
    pub proposal_fee_destination: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,

    /// CHECK: the instructions sysvar.
    #[account(address = INSTRUCTIONS_SYSVAR_ID)]
    pub instructions: UncheckedAccount<'info>,
}

impl<'info> BeginCreateProposal<'info> {
    pub fn handler(&mut self, stake_account_pairs: &[AccountInfo]) -> Result<()> {
        get_governance_voting_time(&self.governance, &self.registrar)?;
        self.assert_wraps_one_create_proposal()?;

        let voter = self.voter_weight_record.governing_token_owner;
        assert_constitution_signed(
            &self.constitution_signature,
            &self.registrar.key(),
            &self.registrar,
            &voter,
        )?;

        let proposal_fee_amount = self.registrar.config.proposal_fee_amount;
        if proposal_fee_amount > 0 {
            token::transfer(
                CpiContext::new(
                    self.token_program.to_account_info(),
                    Transfer {
                        from: self.fee_payer_token_account.to_account_info(),
                        to: self.proposal_fee_destination.to_account_info(),
                        authority: self.fee_payer.to_account_info(),
                    },
                ),
                proposal_fee_amount,
            )?;
        }

        let clock = Clock::get()?;
        let voter_weight = compute_voter_weight(
            &self.registrar,
            &voter,
            stake_account_pairs,
            clock.unix_timestamp,
        )?
        .weight;

        let governance_key = self.governance.key();
        let voter_weight_record = &mut self.voter_weight_record;
        voter_weight_record.voter_weight = voter_weight;
        voter_weight_record.voter_weight_expiry = Some(clock.slot);
        voter_weight_record.weight_action = Some(VoterWeightAction::CreateProposal);
        voter_weight_record.weight_action_target = Some(governance_key);

        Ok(())
    }

    /// Requires that this instruction is at the top level of the transaction,
    /// that the next one is the governance CreateProposal for this governance
    /// and record, and that the one after it expires the record.
    fn assert_wraps_one_create_proposal(&self) -> Result<()> {
        let instructions_sysvar = self.instructions.to_account_info();
        let current_index = load_current_index_checked(&instructions_sysvar)? as usize;

        // When another program calls this one, the instruction at the current
        // index belongs to that program.
        let current_instruction = load_instruction_at_checked(current_index, &instructions_sysvar)?;
        require_keys_eq!(
            current_instruction.program_id,
            crate::ID,
            StakeVoterErrors::MustBeTopLevelInstruction
        );

        let create_proposal_instruction =
            load_instruction_at_checked(current_index + 1, &instructions_sysvar)
                .map_err(|_| StakeVoterErrors::MissingCreateProposalInstruction)?;
        let account_at = |account_index: usize| {
            create_proposal_instruction
                .accounts
                .get(account_index)
                .map(|account_meta| account_meta.pubkey)
        };
        require!(
            create_proposal_instruction.program_id == self.registrar.governance_program_id
                && create_proposal_instruction.data.first()
                    == Some(&CREATE_PROPOSAL_INSTRUCTION_INDEX)
                && account_at(CREATE_PROPOSAL_REALM_ACCOUNT_INDEX) == Some(self.registrar.realm)
                && account_at(CREATE_PROPOSAL_GOVERNANCE_ACCOUNT_INDEX)
                    == Some(self.governance.key())
                && account_at(CREATE_PROPOSAL_MINT_ACCOUNT_INDEX)
                    == Some(self.registrar.governing_token_mint)
                && account_at(CREATE_PROPOSAL_VOTER_WEIGHT_RECORD_ACCOUNT_INDEX)
                    == Some(self.voter_weight_record.key()),
            StakeVoterErrors::MissingCreateProposalInstruction
        );

        let end_instruction = load_instruction_at_checked(current_index + 2, &instructions_sysvar)
            .map_err(|_| StakeVoterErrors::MissingEndCreateProposalInstruction)?;
        require!(
            end_instruction.program_id == crate::ID
                && end_instruction.data.get(..8)
                    == Some(crate::instruction::EndCreateProposal::DISCRIMINATOR)
                && end_instruction
                    .accounts
                    .get(END_CREATE_PROPOSAL_VOTER_WEIGHT_RECORD_ACCOUNT_INDEX)
                    .map(|account_meta| account_meta.pubkey)
                    == Some(self.voter_weight_record.key()),
            StakeVoterErrors::MissingEndCreateProposalInstruction
        );

        Ok(())
    }
}
