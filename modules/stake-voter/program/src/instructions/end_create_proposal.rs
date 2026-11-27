use anchor_lang::prelude::*;

use crate::*;

/// Anyone can call this. A record only matters inside the transaction that
/// updates it, so expiring one between transactions changes nothing.
#[derive(Accounts)]
pub struct EndCreateProposal<'info> {
    #[account(mut)]
    pub voter_weight_record: Account<'info, VoterWeightRecord>,
}

impl<'info> EndCreateProposal<'info> {
    pub fn handler(&mut self) -> Result<()> {
        self.voter_weight_record.expire();
        Ok(())
    }
}
