# Run the DAO locally

Every command runs from the repository root.

## You need

Node 22 or later, pnpm 10, Rust, the Solana CLI 2.x and Anchor 0.31.1.

## Build once

```sh
pnpm install

solana-keygen new --no-bip39-passphrase -o target/deploy/effect_stake_voter-keypair.json   # first time only
anchor build -p effect_stake_voter
anchor build -p effect_vesting
anchor build -p effect_reward
mkdir -p idls && cp target/idl/effect_stake_voter.json idls/

pnpm --filter @effectai/stake-voter build:governance
pnpm --filter @effectai/stake-voter build:staking-mainnet-constants
pnpm --filter @effectai/stake-voter build
```

After a change to the plugin's Rust code, run `anchor build -p effect_stake_voter`, the `cp` line and the last `build` again. Don't run a plain `anchor build`. It rebuilds every program in the repo.

## Start it

The validator gets its own terminal. Run the other two in a second one.

```sh
# 1. The validator. Leave it running.
DAO_LOCALNET_RPC_PORT=8899 pnpm --filter @effectai/stake-voter localnet:validator

# 2. Test wallets, stakes and proposals. Takes about two minutes.
DAO_LOCALNET_RPC_URL=http://127.0.0.1:8899 pnpm --filter @effectai/dao-app seed:localnet

# 3. The app, at http://localhost:5183
pnpm --filter @effectai/dao-app dev
```

Port 8899 is the one Phantom's Solana Localnet uses. Without Phantom you can drop both variables, and the validator and seed use port 18899.

## Connect a wallet

Pick "Local test wallet" in the connect modal. To use Phantom, set it to Solana Localnet and import a key from `target/dao-localnet/wallets`. `council-1.json` can veto.

## Good to know

- Run one validator at a time. Every start wipes the ledger, so seed again after a restart.
- Start the app after the seed. The seed writes `apps/dao/.env.local`, and a running app only reads it on start.
- Descriptions you write locally are saved in `apps/dao/public/localnet-docs`. Nothing reaches `ipfs.effect.ai`.
