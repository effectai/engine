use anchor_lang::prelude::*;

use crate::{state::CONSTITUTION_SIGNATURE_SEED, *};

#[derive(Accounts)]
pub struct SignConstitution<'info> {
    pub registrar: Account<'info, Registrar>,

    #[account(
        init_if_needed,
        payer = payer,
        space = 8 + ConstitutionSignature::INIT_SPACE,
        seeds = [
            CONSTITUTION_SIGNATURE_SEED,
            registrar.key().as_ref(),
            voter.key().as_ref(),
        ],
        bump,
    )]
    pub constitution_signature: Account<'info, ConstitutionSignature>,

    pub voter: Signer<'info>,

    #[account(mut)]
    pub payer: Signer<'info>,

    pub system_program: Program<'info, System>,
}

impl<'info> SignConstitution<'info> {
    pub fn handler(&mut self, constitution_hash: [u8; 32], bump: u8) -> Result<()> {
        // The voter names the hash they read, so they cannot sign a text
        // that replaced it while their transaction was in flight.
        require!(
            constitution_hash == self.registrar.config.constitution_hash,
            StakeVoterErrors::ConstitutionHashMismatch
        );

        self.constitution_signature
            .set_inner(ConstitutionSignature {
                registrar: self.registrar.key(),
                voter: self.voter.key(),
                constitution_hash,
                signed_at: Clock::get()?.unix_timestamp,
                bump,
            });

        Ok(())
    }
}
