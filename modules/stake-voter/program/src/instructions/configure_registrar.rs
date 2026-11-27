use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

use crate::{governance::get_realm_authority, *};

#[derive(Accounts)]
pub struct ConfigureRegistrar<'info> {
    #[account(mut, has_one = realm @ StakeVoterErrors::InvalidRealm)]
    pub registrar: Account<'info, Registrar>,

    /// CHECK: owner, type, community mint and authority are checked in the handler.
    pub realm: UncheckedAccount<'info>,

    #[account(token::mint = registrar.governing_token_mint)]
    pub proposal_fee_destination: Account<'info, TokenAccount>,

    /// The realm authority at the time of the call. After launch this is the
    /// DAO governance, so the settings change only by proposal.
    pub realm_authority: Signer<'info>,
}

impl<'info> ConfigureRegistrar<'info> {
    pub fn handler(&mut self, config: RegistrarConfig) -> Result<()> {
        config.validate()?;

        let realm_authority = get_realm_authority(
            &self.realm,
            &self.registrar.governance_program_id,
            &self.registrar.governing_token_mint,
        )?;
        require_keys_eq!(
            realm_authority,
            self.realm_authority.key(),
            StakeVoterErrors::InvalidRealmAuthority
        );

        self.registrar.config = config;
        self.registrar.proposal_fee_destination = self.proposal_fee_destination.key();

        Ok(())
    }
}
