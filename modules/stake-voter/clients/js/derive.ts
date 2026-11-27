import {
  type Address,
  getAddressEncoder,
  getProgramDerivedAddress,
  getU16Encoder,
  getU8Encoder,
  getUtf8Encoder,
} from "@solana/kit";

// Program addresses are always passed in. The plugin, the governance instance
// and the staking program have different addresses on each cluster.

const encodeAddress = (address: Address) => getAddressEncoder().encode(address);
const encodeText = (text: string) => getUtf8Encoder().encode(text);

const derive = async (
  programAddress: Address,
  seeds: Parameters<typeof getProgramDerivedAddress>[0]["seeds"],
) => {
  const [derivedAddress] = await getProgramDerivedAddress({
    programAddress,
    seeds,
  });
  return derivedAddress;
};

/*
 * Stake voter plugin
 */

export const deriveRegistrar = ({
  stakeVoterProgram,
  realm,
  governingTokenMint,
}: {
  stakeVoterProgram: Address;
  realm: Address;
  governingTokenMint: Address;
}) =>
  derive(stakeVoterProgram, [
    encodeAddress(realm),
    encodeText("registrar"),
    encodeAddress(governingTokenMint),
  ]);

export const deriveVoterWeightRecord = ({
  stakeVoterProgram,
  realm,
  governingTokenMint,
  voter,
}: {
  stakeVoterProgram: Address;
  realm: Address;
  governingTokenMint: Address;
  voter: Address;
}) =>
  derive(stakeVoterProgram, [
    encodeText("voter-weight-record"),
    encodeAddress(realm),
    encodeAddress(governingTokenMint),
    encodeAddress(voter),
  ]);

export const deriveConstitutionSignature = ({
  stakeVoterProgram,
  registrar,
  voter,
}: {
  stakeVoterProgram: Address;
  registrar: Address;
  voter: Address;
}) =>
  derive(stakeVoterProgram, [
    encodeText("constitution-signature"),
    encodeAddress(registrar),
    encodeAddress(voter),
  ]);

/*
 * Staking
 */

export const deriveStakeVault = ({
  stakingProgram,
  stakeAccount,
}: {
  stakingProgram: Address;
  stakeAccount: Address;
}) => derive(stakingProgram, [encodeAddress(stakeAccount)]);

/*
 * SPL Governance
 */

export const deriveRealm = ({
  governanceProgram,
  name,
}: {
  governanceProgram: Address;
  name: string;
}) => derive(governanceProgram, [encodeText("governance"), encodeText(name)]);

export const deriveRealmConfig = ({
  governanceProgram,
  realm,
}: {
  governanceProgram: Address;
  realm: Address;
}) =>
  derive(governanceProgram, [encodeText("realm-config"), encodeAddress(realm)]);

export const deriveGoverningTokenHolding = ({
  governanceProgram,
  realm,
  governingTokenMint,
}: {
  governanceProgram: Address;
  realm: Address;
  governingTokenMint: Address;
}) =>
  derive(governanceProgram, [
    encodeText("governance"),
    encodeAddress(realm),
    encodeAddress(governingTokenMint),
  ]);

export const deriveTokenOwnerRecord = ({
  governanceProgram,
  realm,
  governingTokenMint,
  governingTokenOwner,
}: {
  governanceProgram: Address;
  realm: Address;
  governingTokenMint: Address;
  governingTokenOwner: Address;
}) =>
  derive(governanceProgram, [
    encodeText("governance"),
    encodeAddress(realm),
    encodeAddress(governingTokenMint),
    encodeAddress(governingTokenOwner),
  ]);

export const deriveGovernance = ({
  governanceProgram,
  realm,
  governedAccount,
}: {
  governanceProgram: Address;
  realm: Address;
  governedAccount: Address;
}) =>
  derive(governanceProgram, [
    encodeText("account-governance"),
    encodeAddress(realm),
    encodeAddress(governedAccount),
  ]);

export const deriveNativeTreasury = ({
  governanceProgram,
  governance,
}: {
  governanceProgram: Address;
  governance: Address;
}) =>
  derive(governanceProgram, [
    encodeText("native-treasury"),
    encodeAddress(governance),
  ]);

export const deriveProposal = ({
  governanceProgram,
  governance,
  governingTokenMint,
  proposalSeed,
}: {
  governanceProgram: Address;
  governance: Address;
  governingTokenMint: Address;
  proposalSeed: Address;
}) =>
  derive(governanceProgram, [
    encodeText("governance"),
    encodeAddress(governance),
    encodeAddress(governingTokenMint),
    encodeAddress(proposalSeed),
  ]);

export const deriveVoteRecord = ({
  governanceProgram,
  proposal,
  tokenOwnerRecord,
}: {
  governanceProgram: Address;
  proposal: Address;
  tokenOwnerRecord: Address;
}) =>
  derive(governanceProgram, [
    encodeText("governance"),
    encodeAddress(proposal),
    encodeAddress(tokenOwnerRecord),
  ]);

export const deriveProposalTransaction = ({
  governanceProgram,
  proposal,
  optionIndex,
  transactionIndex,
}: {
  governanceProgram: Address;
  proposal: Address;
  optionIndex: number;
  transactionIndex: number;
}) =>
  derive(governanceProgram, [
    encodeText("governance"),
    encodeAddress(proposal),
    getU8Encoder().encode(optionIndex),
    getU16Encoder().encode(transactionIndex),
  ]);

export const deriveProposalDeposit = ({
  governanceProgram,
  proposal,
  depositPayer,
}: {
  governanceProgram: Address;
  proposal: Address;
  depositPayer: Address;
}) =>
  derive(governanceProgram, [
    encodeText("proposal-deposit"),
    encodeAddress(proposal),
    encodeAddress(depositPayer),
  ]);
