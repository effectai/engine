mod errors;
mod governance;
mod instructions;
mod security;
mod stake;
mod state;
mod weight;

use anchor_id_injector::inject_declare_id_output;
use anchor_lang::prelude::*;
use instructions::*;

pub use errors::*;
pub use state::*;

inject_declare_id_output!("../../../target/deploy/effect_stake_voter-keypair.json");

#[program]
pub mod effect_stake_voter {
    use super::*;

    /// Create the [Registrar](#registrar) of a realm. Signed by the realm authority.
    pub fn create_registrar(ctx: Context<CreateRegistrar>, config: RegistrarConfig) -> Result<()> {
        let bump = ctx.bumps.registrar;
        ctx.accounts.handler(config, bump)
    }

    /// Change the settings of a [Registrar](#registrar). Signed by the realm authority,
    /// which is the DAO governance after launch.
    pub fn configure_registrar(
        ctx: Context<ConfigureRegistrar>,
        config: RegistrarConfig,
    ) -> Result<()> {
        ctx.accounts.handler(config)
    }

    /// Sign the current constitution. A wallet has no voting weight until it does.
    pub fn sign_constitution(
        ctx: Context<SignConstitution>,
        constitution_hash: [u8; 32],
    ) -> Result<()> {
        let bump = ctx.bumps.constitution_signature;
        ctx.accounts.handler(constitution_hash, bump)
    }

    /// Create the [VoterWeightRecord](#voter-weight-record) of a wallet.
    pub fn create_voter_weight_record(
        ctx: Context<CreateVoterWeightRecord>,
        governing_token_owner: Pubkey,
    ) -> Result<()> {
        ctx.accounts.handler(governing_token_owner)
    }

    /// Recompute the voting weight of a wallet for a vote or a comment.
    /// Remaining accounts are pairs of a stake account and its vault.
    pub fn update_voter_weight_record(
        ctx: Context<UpdateVoterWeightRecord>,
        action: VoterWeightAction,
        action_target: Pubkey,
    ) -> Result<()> {
        ctx.accounts
            .handler(action, action_target, ctx.remaining_accounts)
    }

    /// Charge the proposal fee and make the record valid for the governance
    /// CreateProposal instruction that follows in the same transaction.
    /// Remaining accounts are pairs of a stake account and its vault.
    pub fn begin_create_proposal(ctx: Context<BeginCreateProposal>) -> Result<()> {
        ctx.accounts.handler(ctx.remaining_accounts)
    }

    /// Expire the record after the governance CreateProposal instruction.
    pub fn end_create_proposal(ctx: Context<EndCreateProposal>) -> Result<()> {
        ctx.accounts.handler()
    }
}
