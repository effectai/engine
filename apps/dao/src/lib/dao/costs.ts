// What a transaction costs its sender besides the proposal fee: the network
// fee, and rent for the accounts it creates. Rent is read from the RPC for
// the sizes these accounts have on-chain.

import type { DaoRpc } from "../chain/rpc";

/** The network fee of one signature. A protocol constant. */
export const NETWORK_FEE_LAMPORTS_PER_SIGNATURE = 5000n;

/** Sizes in bytes of the accounts the app creates for a wallet. */
const ACCOUNT_SIZES = {
  /** A vote record of a Yes vote. A No vote is 6 bytes smaller. */
  voteRecord: 89,
  tokenOwnerRecord: 282,
  voterWeightRecord: 164,
  constitutionSignature: 113,
  /** A proposal with a short title and link. Longer text costs a little more. */
  proposal: 420,
  /** One action of a proposal. A config change is larger, a SOL transfer smaller. */
  proposalAction: 320,
  /** An SPL token account. */
  tokenAccount: 165,
} as const;

export type RentCosts = Record<keyof typeof ACCOUNT_SIZES, bigint>;

export const fetchRentCosts = async (rpc: DaoRpc): Promise<RentCosts> => {
  const entries = await Promise.all(
    Object.entries(ACCOUNT_SIZES).map(async ([accountName, size]) => [
      accountName,
      BigInt(await rpc.getMinimumBalanceForRentExemption(BigInt(size)).send()),
    ]),
  );
  return Object.fromEntries(entries) as RentCosts;
};
