#!/usr/bin/env bash
# Starts a local validator for the DAO with our own governance build, the
# stake voter plugin, and staking built with the mainnet unstake delay.
#
# It uses its own ports and ledger, so it does not disturb a validator that is
# already running on the default ports.
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
rpc_port="${DAO_LOCALNET_RPC_PORT:-18899}"
ledger_directory="$repository_root/target/dao-localnet-ledger"

require_file() {
  if [ ! -f "$1" ]; then
    echo "Missing $1. Build it with: $2" >&2
    exit 1
  fi
}

program_address() {
  node -e 'console.log(require(process.argv[1]).address)' "$repository_root/idls/$1.json"
}

governance_binary="$repository_root/target/deploy-governance/spl_governance.so"
governance_keypair="$repository_root/target/deploy-governance/spl_governance-keypair.json"
stake_voter_binary="$repository_root/target/deploy/effect_stake_voter.so"
staking_binary="$repository_root/target/deploy-mainnet-constants/effect_staking.so"
vesting_binary="$repository_root/target/deploy/effect_vesting.so"
reward_binary="$repository_root/target/deploy/effect_reward.so"

require_file "$governance_binary" "pnpm --filter @effectai/stake-voter build:governance"
require_file "$stake_voter_binary" "anchor build -p effect_stake_voter"
require_file "$staking_binary" "pnpm --filter @effectai/stake-voter build:staking-mainnet-constants"
require_file "$vesting_binary" "anchor build"
require_file "$reward_binary" "anchor build"

exec solana-test-validator \
  --ledger "$ledger_directory" \
  --reset \
  --bind-address 127.0.0.1 \
  --rpc-port "$rpc_port" \
  --faucet-port "$((rpc_port + 1001))" \
  --gossip-port "$((rpc_port + 101))" \
  --dynamic-port-range "$((rpc_port + 102))-$((rpc_port + 132))" \
  --bpf-program "$(solana-keygen pubkey "$governance_keypair")" "$governance_binary" \
  --bpf-program "$(program_address effect_stake_voter)" "$stake_voter_binary" \
  --bpf-program "$(program_address effect_staking)" "$staking_binary" \
  --bpf-program "$(program_address effect_vesting)" "$vesting_binary" \
  --bpf-program "$(program_address effect_reward)" "$reward_binary" \
  "$@"
