// What the DAO knows about one wallet: its stake, whether it is set up to
// vote, whether it signed the current constitution, and what it holds.

import type { Address } from "@solana/kit";
import {
  type AgeBonusSettings,
  decodeStakeAccount,
  decodeTokenAccount,
  deriveAssociatedTokenAccount,
  deriveConstitutionSignature,
  deriveStakeVault,
  deriveTokenOwnerRecord,
  deriveVoterWeightRecord,
  getConstitutionSignatureDecoder,
  getCountedStakeAmount,
  getCountedStakeAgeSeconds,
  getStakeAccountFiltersForAuthority,
  getStakeVotingWeight,
  governance as governanceClient,
} from "@effectai/stake-voter";

import {
  type DaoRpc,
  getLamports,
  getMultipleAccountData,
  getProgramAccounts,
} from "../chain/rpc";
import type { DaoState } from "./state";

export type StakeInfo = {
  address: Address;
  /** The stake that counts: the smaller of the amount and the vault balance. */
  amount: bigint;
  stakeStartTime: bigint;
};

export type ConstitutionStatus = "signed" | "outdated" | "unsigned";

export type VoterState = {
  wallet: Address;
  /** Stakes of the governing token with a balance, largest first. */
  stakes: StakeInfo[];
  hasTokenOwnerRecord: boolean;
  hasVoterWeightRecord: boolean;
  constitution: ConstitutionStatus;
  /** The wallet's token account for the governing token. It may not exist. */
  tokenAccount: Address;
  tokenBalance: bigint;
  lamports: bigint;
  /** Council tokens deposited in the realm. Above zero means it can veto. */
  councilWeight: bigint;
};

const sameBytes = (left: ArrayLike<number>, right: ArrayLike<number>) =>
  left.length === right.length &&
  Array.from(left).every((byte, byteIndex) => byte === right[byteIndex]);

export const fetchVoterState = async (
  rpc: DaoRpc,
  dao: DaoState,
  wallet: Address,
): Promise<VoterState> => {
  const { addresses } = dao;
  const [
    tokenOwnerRecord,
    voterWeightRecord,
    constitutionSignature,
    tokenAccount,
    councilTokenOwnerRecord,
  ] = await Promise.all([
    deriveTokenOwnerRecord({ ...addresses, governingTokenOwner: wallet }),
    deriveVoterWeightRecord({ ...addresses, voter: wallet }),
    deriveConstitutionSignature({
      ...addresses,
      registrar: dao.registrarAddress,
      voter: wallet,
    }),
    deriveAssociatedTokenAccount({ owner: wallet, mint: addresses.governingTokenMint }),
    dao.councilMint
      ? deriveTokenOwnerRecord({
          ...addresses,
          governingTokenMint: dao.councilMint,
          governingTokenOwner: wallet,
        })
      : Promise.resolve(null),
  ]);

  const [stakeAccounts, recordData, lamports] = await Promise.all([
    getProgramAccounts(
      rpc,
      addresses.stakingProgram,
      getStakeAccountFiltersForAuthority(wallet),
    ),
    getMultipleAccountData(rpc, [
      tokenOwnerRecord,
      voterWeightRecord,
      constitutionSignature,
      tokenAccount,
      ...(councilTokenOwnerRecord ? [councilTokenOwnerRecord] : []),
    ]),
    getLamports(rpc, wallet),
  ]);
  const [
    tokenOwnerRecordData,
    voterWeightRecordData,
    constitutionSignatureData,
    tokenAccountData,
    councilRecordData,
  ] = recordData;

  const vaultAddresses = await Promise.all(
    stakeAccounts.map((stakeAccount) =>
      deriveStakeVault({
        stakingProgram: addresses.stakingProgram,
        stakeAccount: stakeAccount.address,
      }),
    ),
  );
  const vaultData = await getMultipleAccountData(rpc, vaultAddresses);
  const stakes = stakeAccounts
    .flatMap((stakeAccount, stakeIndex): StakeInfo[] => {
      const stake = decodeStakeAccount(stakeAccount.data);
      const vault = vaultData[stakeIndex];
      if (!stake) return [];
      const amount = getCountedStakeAmount({
        stake,
        vault: vault ? decodeTokenAccount(vault) : null,
        governingTokenMint: addresses.governingTokenMint,
      });
      return amount > 0n
        ? [{ address: stakeAccount.address, amount, stakeStartTime: stake.stakeStartTime }]
        : [];
    })
    .sort((left, right) => (left.amount < right.amount ? 1 : -1));

  let constitution: ConstitutionStatus = "unsigned";
  if (constitutionSignatureData) {
    const signature = getConstitutionSignatureDecoder().decode(constitutionSignatureData);
    constitution = sameBytes(
      signature.constitutionHash,
      dao.registrar.config.constitutionHash,
    )
      ? "signed"
      : "outdated";
  }

  return {
    wallet,
    stakes,
    hasTokenOwnerRecord: tokenOwnerRecordData !== null,
    hasVoterWeightRecord: voterWeightRecordData !== null,
    constitution,
    tokenAccount,
    tokenBalance: tokenAccountData
      ? (decodeTokenAccount(tokenAccountData)?.amount ?? 0n)
      : 0n,
    lamports,
    councilWeight: councilRecordData
      ? governanceClient.getTokenOwnerRecordV2Decoder().decode(councilRecordData)
          .governingTokenDepositAmount
      : 0n,
  };
};

export type StakeVotingPower = StakeInfo & {
  countedAgeSeconds: bigint;
  votingPower: bigint;
  /** 10,000 is 1x. */
  multiplierBasisPoints: number;
};

const BASIS_POINTS = 10_000n;

/** The voting power of each stake at a moment, with the plugin's formula. */
export const getStakeVotingPowers = (
  stakes: StakeInfo[],
  settings: AgeBonusSettings,
  currentUnixTimestamp: bigint,
): StakeVotingPower[] =>
  stakes.map((stake) => {
    const votingPower = getStakeVotingWeight({
      stakeAmount: stake.amount,
      stakeStartTime: stake.stakeStartTime,
      settings,
      currentUnixTimestamp,
    });
    return {
      ...stake,
      countedAgeSeconds: getCountedStakeAgeSeconds({
        stakeStartTime: stake.stakeStartTime,
        settings,
        currentUnixTimestamp,
      }),
      votingPower,
      multiplierBasisPoints:
        stake.amount === 0n
          ? Number(BASIS_POINTS)
          : Number((votingPower * BASIS_POINTS) / stake.amount),
    };
  });

export const sumVotingPower = (stakes: StakeVotingPower[]) =>
  stakes.reduce((total, stake) => total + stake.votingPower, 0n);

export const sumStakedAmount = (stakes: StakeInfo[]) =>
  stakes.reduce((total, stake) => total + stake.amount, 0n);

/** Whether the wallet has the two records it needs before its first vote. */
export const isVotingActivated = (voter: VoterState) =>
  voter.hasTokenOwnerRecord && voter.hasVoterWeightRecord;
