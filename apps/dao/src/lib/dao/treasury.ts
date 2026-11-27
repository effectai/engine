// What the DAO holds, and every stake of the governing token for the totals
// on the home page.

import type { Address } from "@solana/kit";
import {
  decodeStakeAccount,
  decodeTokenAccount,
  deriveStakeVault,
  getCountedStakeAmount,
  getStakeAccountFilters,
} from "@effectai/stake-voter";

import {
  type DaoRpc,
  decodeMint,
  getLamports,
  getMultipleAccountData,
  getProgramAccounts,
  getTokenAccountsByOwner,
} from "../chain/rpc";
import type { DaoState } from "./state";
import type { StakeInfo } from "./voter";

export type TreasuryToken = {
  mint: Address;
  /** The treasury's token account for this mint. */
  account: Address;
  amount: bigint;
  decimals: number;
};

export type TreasuryState = {
  lamports: bigint;
  /** The governing token first, then the rest by mint address. */
  tokens: TreasuryToken[];
};

export const fetchTreasury = async (
  rpc: DaoRpc,
  dao: DaoState,
): Promise<TreasuryState> => {
  const [lamports, tokenAccounts] = await Promise.all([
    getLamports(rpc, dao.nativeTreasury),
    getTokenAccountsByOwner(rpc, dao.nativeTreasury),
  ]);
  const mintData = await getMultipleAccountData(
    rpc,
    tokenAccounts.map((tokenAccount) => tokenAccount.mint),
  );
  const { governingTokenMint } = dao.addresses;

  const tokens = tokenAccounts
    .flatMap((tokenAccount, accountIndex): TreasuryToken[] => {
      const mint = mintData[accountIndex];
      return mint
        ? [
            {
              mint: tokenAccount.mint,
              account: tokenAccount.address,
              amount: tokenAccount.amount,
              decimals: decodeMint(mint).decimals,
            },
          ]
        : [];
    })
    .sort((left, right) => {
      if (left.mint === governingTokenMint) return -1;
      if (right.mint === governingTokenMint) return 1;
      return left.mint.localeCompare(right.mint);
    });

  return { lamports, tokens };
};

export type StakeOfWallet = StakeInfo & { authority: Address };

/**
 * Every stake of the governing token. It reads all stake accounts of the
 * staking program and their vaults, which is a few requests for a few
 * hundred stakes.
 */
export const fetchAllStakes = async (
  rpc: DaoRpc,
  dao: DaoState,
): Promise<StakeOfWallet[]> => {
  const { stakingProgram, governingTokenMint } = dao.addresses;
  const stakeAccounts = await getProgramAccounts(
    rpc,
    stakingProgram,
    getStakeAccountFilters(),
  );
  const vaultAddresses = await Promise.all(
    stakeAccounts.map((stakeAccount) =>
      deriveStakeVault({ stakingProgram, stakeAccount: stakeAccount.address }),
    ),
  );
  const vaultData = await getMultipleAccountData(rpc, vaultAddresses);

  return stakeAccounts.flatMap((stakeAccount, stakeIndex): StakeOfWallet[] => {
    const stake = decodeStakeAccount(stakeAccount.data);
    const vault = vaultData[stakeIndex];
    if (!stake) return [];
    const amount = getCountedStakeAmount({
      stake,
      vault: vault ? decodeTokenAccount(vault) : null,
      governingTokenMint,
    });
    return amount > 0n
      ? [
          {
            address: stakeAccount.address,
            authority: stake.authority,
            amount,
            stakeStartTime: stake.stakeStartTime,
          },
        ]
      : [];
  });
};
