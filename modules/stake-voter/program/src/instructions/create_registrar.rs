use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, TokenAccount};

use crate::{governance::get_realm_authority, state::REGISTRAR_SEED, *};

#[derive(Accounts)]
pub struct CreateRegistrar<'info> {
    #[account(
        init,
        payer = payer,
        space = 8 + Registrar::INIT_SPACE,
        seeds = [
            realm.key().as_ref(),
            REGISTRAR_SEED,
            governing_token_mint.key().as_ref(),
        ],
        bump,
    )]
    pub registrar: Account<'info, Registrar>,

    /// CHECK: any instance of SPL Governance. It is not known at build time.
    #[account(executable)]
    pub governance_program: UncheckedAccount<'info>,

    /// CHECK: owner, type, community mint and authority are checked in the handler.
    pub realm: UncheckedAccount<'info>,

    pub governing_token_mint: Account<'info, Mint>,

    /// CHECK: the staking program whose stake accounts count as votes.
    #[account(executable)]
    pub staking_program: UncheckedAccount<'info>,

    #[account(token::mint = governing_token_mint)]
    pub proposal_fee_destination: Account<'info, TokenAccount>,

    pub realm_authority: Signer<'info>,

    #[account(mut)]
    pub payer: Signer<'info>,

    pub system_program: Program<'info, System>,
}

impl<'info> CreateRegistrar<'info> {
    pub fn handler(&mut self, config: RegistrarConfig, bump: u8) -> Result<()> {
        config.validate()?;

        let realm_authority = get_realm_authority(
            &self.realm,
            self.governance_program.key,
            &self.governing_token_mint.key(),
        )?;
        require_keys_eq!(
            realm_authority,
            self.realm_authority.key(),
            StakeVoterErrors::InvalidRealmAuthority
        );

        self.registrar.set_inner(Registrar {
            governance_program_id: self.governance_program.key(),
            realm: self.realm.key(),
            governing_token_mint: self.governing_token_mint.key(),
            staking_program_id: self.staking_program.key(),
            proposal_fee_destination: self.proposal_fee_destination.key(),
            config,
            bump,
            reserved: [0; 64],
        });

        Ok(())
    }
}
