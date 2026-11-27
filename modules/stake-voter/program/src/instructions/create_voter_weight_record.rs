use anchor_lang::prelude::*;

use crate::{state::VOTER_WEIGHT_RECORD_SEED, *};

#[derive(Accounts)]
#[instruction(governing_token_owner: Pubkey)]
pub struct CreateVoterWeightRecord<'info> {
    pub registrar: Account<'info, Registrar>,

    #[account(
        init,
        payer = payer,
        space = VoterWeightRecord::SPACE,
        seeds = [
            VOTER_WEIGHT_RECORD_SEED,
            registrar.realm.as_ref(),
            registrar.governing_token_mint.as_ref(),
            governing_token_owner.as_ref(),
        ],
        bump,
    )]
    pub voter_weight_record: Account<'info, VoterWeightRecord>,

    #[account(mut)]
    pub payer: Signer<'info>,

    pub system_program: Program<'info, System>,
}

impl<'info> CreateVoterWeightRecord<'info> {
    pub fn handler(&mut self, governing_token_owner: Pubkey) -> Result<()> {
        self.voter_weight_record.set_inner(VoterWeightRecord {
            realm: self.registrar.realm,
            governing_token_mint: self.registrar.governing_token_mint,
            governing_token_owner,
            voter_weight: 0,
            // Expired until the first update.
            voter_weight_expiry: Some(0),
            weight_action: None,
            weight_action_target: None,
            reserved: [0; 8],
        });

        Ok(())
    }
}
