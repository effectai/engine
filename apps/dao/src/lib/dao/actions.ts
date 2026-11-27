import { type Address, type IInstruction, isAddress } from "@solana/kit";
import {
  type DecodedAction,
  deriveAssociatedTokenAccount,
  getGovernanceConfigAction,
  getRealmMaxVoterWeightAction,
  getRegistrarConfigAction,
  getTreasurySolTransferAction,
  getTreasuryTokenAccountCreationAction,
  getTreasuryTokenTransferAction,
  governance as governanceClient,
  type RegistrarConfig,
} from "@effectai/stake-voter";

import type { AppConfig } from "../../config";
import {
  formatAmount,
  formatDateTimeUtc,
  formatMultiplier,
  formatPeriod,
  formatSol,
  fromHex,
  parseAmount,
  shortenAddress,
  toHex,
} from "../format";
import type { ConfigDraft, ProposalDraft, TransferDraft } from "./drafts";
import type { ProposalAction } from "./proposals";
import type { DaoState } from "./state";
import type { TreasuryState } from "./treasury";

export const SOL_TOKEN = "SOL";
const SOL_DECIMALS = 9;
const SECONDS_PER_DAY = 86_400;
const BASIS_POINTS_PER_MULTIPLE = 10_000;

/** One action of a proposal: the instructions that run together. */
export type BuiltAction = { label: string; instructions: IInstruction[] };

/** A setting and the value it changes from and to, as text. */
export type SettingChange = { label: string; from: string; to: string };

export const getTokenSymbol = (config: AppConfig, mint: string) => {
  if (mint === SOL_TOKEN) return SOL_TOKEN;
  if (mint === config.dao.governingTokenMint) return config.governingToken.symbol;
  return (
    config.knownTokens.find((token) => token.mint === mint)?.symbol ??
    shortenAddress(mint)
  );
};

export const getTokenName = (config: AppConfig, mint: string) => {
  if (mint === SOL_TOKEN) return "Solana";
  if (mint === config.dao.governingTokenMint) return config.governingToken.name;
  return config.knownTokens.find((token) => token.mint === mint)?.name ?? "Token";
};

/** What the treasury holds of a token, and the token's decimals. */
export const getTreasuryHolding = (treasury: TreasuryState, token: string) => {
  if (token === SOL_TOKEN) {
    return { amount: treasury.lamports, decimals: SOL_DECIMALS, account: null };
  }
  const holding = treasury.tokens.find((treasuryToken) => treasuryToken.mint === token);
  return holding
    ? { amount: holding.amount, decimals: holding.decimals, account: holding.account }
    : null;
};

/*
 * Transfers
 */

export type TransferProblems = { amount: string | null; recipient: string | null };

/**
 * Checks one transfer against the treasury. `spentBefore` is what earlier
 * transfers of the same proposal already take of the same token.
 */
export const validateTransfer = (
  transfer: TransferDraft,
  treasury: TreasuryState,
  spentBefore: bigint,
  config: AppConfig,
): TransferProblems => {
  const holding = getTreasuryHolding(treasury, transfer.token);
  const symbol = getTokenSymbol(config, transfer.token);
  let amountProblem: string | null = null;
  if (!holding) {
    amountProblem = `The treasury holds no ${symbol}.`;
  } else if (transfer.amount.trim() === "") {
    amountProblem = "Enter an amount.";
  } else {
    const amount = parseAmount(transfer.amount, holding.decimals);
    if (amount === null || amount === 0n) {
      amountProblem = `Enter a number above zero with at most ${holding.decimals} decimals.`;
    } else if (amount + spentBefore > holding.amount) {
      amountProblem = `More than the treasury holds. Balance is ${formatAmount(holding.amount, holding.decimals, 4)} ${symbol}.`;
    }
  }

  let recipientProblem: string | null = null;
  if (transfer.recipient.trim() === "") {
    recipientProblem = "Enter the recipient's wallet address.";
  } else if (!isAddress(transfer.recipient.trim())) {
    recipientProblem = "Not a valid Solana address. Check for missing characters.";
  }
  return { amount: amountProblem, recipient: recipientProblem };
};

export const getTransferAmount = (transfer: TransferDraft, treasury: TreasuryState) => {
  const holding = getTreasuryHolding(treasury, transfer.token);
  return holding ? parseAmount(transfer.amount, holding.decimals) : null;
};

const buildTransferAction = async (
  transfer: TransferDraft,
  transferNumber: number,
  dao: DaoState,
  treasury: TreasuryState,
  config: AppConfig,
): Promise<BuiltAction> => {
  const holding = getTreasuryHolding(treasury, transfer.token);
  const amount = getTransferAmount(transfer, treasury);
  const recipient = transfer.recipient.trim();
  if (!holding || amount === null || !isAddress(recipient)) {
    throw new Error(`Transfer ${transferNumber} is not complete.`);
  }
  const label = `Send ${formatAmount(amount, holding.decimals, holding.decimals)} ${getTokenSymbol(config, transfer.token)}`;

  if (transfer.token === SOL_TOKEN) {
    return {
      label,
      instructions: [
        getTreasurySolTransferAction({
          nativeTreasury: dao.nativeTreasury,
          recipient,
          lamports: amount,
        }),
      ],
    };
  }
  if (!holding.account || !isAddress(transfer.token)) {
    throw new Error(`Transfer ${transferNumber} names a token the treasury does not hold.`);
  }
  const destinationTokenAccount = await deriveAssociatedTokenAccount({
    owner: recipient,
    mint: transfer.token,
  });
  return {
    label,
    instructions: [
      getTreasuryTokenAccountCreationAction({
        nativeTreasury: dao.nativeTreasury,
        associatedTokenAccount: destinationTokenAccount,
        owner: recipient,
        mint: transfer.token,
      }),
      getTreasuryTokenTransferAction({
        nativeTreasury: dao.nativeTreasury,
        sourceTokenAccount: holding.account,
        mint: transfer.token,
        decimals: holding.decimals,
        destinationTokenAccount,
        amount,
      }),
    ],
  };
};

/*
 * Config changes
 */

const thresholdPercentOf = (threshold: governanceClient.VoteThreshold) =>
  threshold.__kind === "YesVotePercentage" ? threshold.fields[0] : null;

const describeThreshold = (threshold: governanceClient.VoteThreshold) => {
  const percent = thresholdPercentOf(threshold);
  return percent === null ? "Disabled" : `${percent}%`;
};

const describeAgeBonus = (maxAgeBonusBasisPoints: number, fullAfterDays: number) =>
  maxAgeBonusBasisPoints === 0
    ? "Plain stake, 1.00x at every age"
    : `Linear, up to ${formatMultiplier(BASIS_POINTS_PER_MULTIPLE + maxAgeBonusBasisPoints)} after ${fullAfterDays} days`;

const parseWholePercent = (text: string) => {
  const percent = Number(text.trim());
  return Number.isInteger(percent) && percent >= 1 && percent <= 100 ? percent : null;
};

const parseDays = (text: string) => {
  const days = Number(text.trim());
  return text.trim() !== "" && Number.isFinite(days) && days >= 0
    ? Math.round(days * SECONDS_PER_DAY)
    : null;
};

/** A UTC date and time as typed in a datetime-local input, to unix seconds. */
export const parseUtcDateTime = (text: string) => {
  const milliseconds = Date.parse(`${text.trim()}Z`);
  return Number.isNaN(milliseconds) ? null : BigInt(Math.floor(milliseconds / 1000));
};

export const toUtcDateTimeInput = (unixTimestamp: bigint) =>
  new Date(Number(unixTimestamp) * 1000).toISOString().slice(0, 16);

export type ConfigPlan = {
  changes: SettingChange[];
  /** Why the proposal cannot be created as it is. Keyed by the field. */
  problems: Partial<Record<keyof ConfigDraft | "votingWindow", string>>;
  governanceConfig: governanceClient.GovernanceConfig | null;
  maxVoterWeight: bigint | null;
  registrarConfig: RegistrarConfig | null;
  /** How long a vote stays open after the change, in seconds. */
  votingWindowSeconds: bigint;
};

export const planConfigChange = (
  draft: ConfigDraft,
  dao: DaoState,
  tokenSymbol: string,
): ConfigPlan => {
  const currentGovernance = dao.governance.config;
  const currentRegistrar = dao.registrar.config;
  const { decimals } = dao.governingMint;
  const changes: SettingChange[] = [];
  const problems: ConfigPlan["problems"] = {};

  const governanceConfig = { ...currentGovernance };
  if (draft.votingTimeDays !== null) {
    governanceConfig.votingBaseTime = draft.votingTimeDays * SECONDS_PER_DAY;
  }
  if (draft.holdUpTimeDays !== null) {
    const holdUpSeconds = parseDays(draft.holdUpTimeDays);
    if (holdUpSeconds === null) problems.holdUpTimeDays = "Enter a number of days, 0 or more.";
    else governanceConfig.minTransactionHoldUpTime = holdUpSeconds;
  }
  if (draft.yesThresholdPercent !== null) {
    const percent = parseWholePercent(draft.yesThresholdPercent);
    if (percent === null) {
      problems.yesThresholdPercent = "Enter a whole number from 1 to 100.";
    } else {
      governanceConfig.communityVoteThreshold = {
        __kind: "YesVotePercentage",
        fields: [percent],
      };
    }
  }
  if (draft.councilVetoThresholdPercent !== null) {
    const percent = parseWholePercent(draft.councilVetoThresholdPercent);
    if (percent === null) {
      problems.councilVetoThresholdPercent = "Enter a whole number from 1 to 100.";
    } else {
      governanceConfig.councilVetoVoteThreshold = {
        __kind: "YesVotePercentage",
        fields: [percent],
      };
    }
  }

  const registrarConfig = { ...currentRegistrar };
  if (draft.maxAgeBonusBasisPoints !== null) {
    registrarConfig.maxAgeBonusBasisPoints = draft.maxAgeBonusBasisPoints;
  }
  if (draft.proposalFee !== null) {
    const fee = parseAmount(draft.proposalFee, decimals);
    if (fee === null) problems.proposalFee = "Enter an amount, 0 or more.";
    else registrarConfig.proposalFeeAmount = fee;
  }
  if (draft.minStakeToVote !== null) {
    const minStake = parseAmount(draft.minStakeToVote, decimals);
    if (minStake === null) problems.minStakeToVote = "Enter an amount, 0 or more.";
    else registrarConfig.minStakeToVoteAmount = minStake;
  }
  if (draft.constitutionHash !== null) {
    const hash = fromHex(draft.constitutionHash);
    if (!hash || hash.length !== 32) {
      problems.constitutionHash = "Enter the 64 hex characters of the new hash.";
    } else {
      registrarConfig.constitutionHash = hash;
    }
  }
  if (draft.ageFloor !== null) {
    const ageFloor = parseUtcDateTime(draft.ageFloor);
    if (ageFloor === null) problems.ageFloor = "Enter a date and time.";
    else registrarConfig.ageFloorTimestamp = ageFloor;
  }

  let maxVoterWeight: bigint | null = null;
  if (draft.maxVoterWeight !== null) {
    maxVoterWeight = parseAmount(draft.maxVoterWeight, decimals);
    if (maxVoterWeight === null || maxVoterWeight === 0n) {
      problems.maxVoterWeight = "Enter a number above zero.";
      maxVoterWeight = null;
    }
  }

  const votingWindowSeconds = BigInt(governanceConfig.votingBaseTime);
  if (votingWindowSeconds >= registrarConfig.unstakeDelaySeconds) {
    problems.votingWindow = `Voting time is ${formatPeriod(votingWindowSeconds)}. It must stay under the unstake delay of ${formatPeriod(registrarConfig.unstakeDelaySeconds)}.`;
  }

  const addChange = (label: string, from: string, to: string) => {
    if (from !== to) changes.push({ label, from, to });
  };
  addChange(
    "Voting time",
    formatPeriod(currentGovernance.votingBaseTime),
    formatPeriod(governanceConfig.votingBaseTime),
  );
  addChange(
    "Hold-up time",
    formatPeriod(currentGovernance.minTransactionHoldUpTime),
    formatPeriod(governanceConfig.minTransactionHoldUpTime),
  );
  addChange(
    "Yes threshold",
    describeThreshold(currentGovernance.communityVoteThreshold),
    describeThreshold(governanceConfig.communityVoteThreshold),
  );
  addChange(
    "Council veto threshold",
    describeThreshold(currentGovernance.councilVetoVoteThreshold),
    describeThreshold(governanceConfig.councilVetoVoteThreshold),
  );
  const hasGovernanceChange = changes.length > 0;

  if (maxVoterWeight !== null) {
    addChange(
      "Max voter weight",
      `${formatAmount(dao.configuredMaxVoterWeight, decimals, decimals)} VP`,
      `${formatAmount(maxVoterWeight, decimals, decimals)} VP`,
    );
  }
  const hasRealmChange =
    maxVoterWeight !== null && maxVoterWeight !== dao.configuredMaxVoterWeight;

  const changeCountBeforeRegistrar = changes.length;
  addChange(
    "Voting power formula",
    describeAgeBonus(
      currentRegistrar.maxAgeBonusBasisPoints,
      currentRegistrar.ageBonusFullAfterDays,
    ),
    describeAgeBonus(
      registrarConfig.maxAgeBonusBasisPoints,
      registrarConfig.ageBonusFullAfterDays,
    ),
  );
  addChange(
    "Proposal fee",
    `${formatAmount(currentRegistrar.proposalFeeAmount, decimals, decimals)} ${tokenSymbol}`,
    `${formatAmount(registrarConfig.proposalFeeAmount, decimals, decimals)} ${tokenSymbol}`,
  );
  addChange(
    "Minimum stake to vote",
    `${formatAmount(currentRegistrar.minStakeToVoteAmount, decimals, decimals)} ${tokenSymbol}`,
    `${formatAmount(registrarConfig.minStakeToVoteAmount, decimals, decimals)} ${tokenSymbol}`,
  );
  addChange(
    "Constitution hash",
    toHex(currentRegistrar.constitutionHash),
    toHex(registrarConfig.constitutionHash),
  );
  addChange(
    "Age floor",
    formatDateTimeUtc(currentRegistrar.ageFloorTimestamp),
    formatDateTimeUtc(registrarConfig.ageFloorTimestamp),
  );
  const hasRegistrarChange = changes.length > changeCountBeforeRegistrar;

  return {
    changes,
    problems,
    governanceConfig: hasGovernanceChange ? governanceConfig : null,
    maxVoterWeight: hasRealmChange ? maxVoterWeight : null,
    registrarConfig: hasRegistrarChange ? registrarConfig : null,
    votingWindowSeconds,
  };
};

const buildConfigActions = async (
  draft: ConfigDraft,
  dao: DaoState,
  tokenSymbol: string,
): Promise<BuiltAction[]> => {
  const plan = planConfigChange(draft, dao, tokenSymbol);
  if (Object.keys(plan.problems).length > 0) {
    throw new Error(Object.values(plan.problems)[0]);
  }
  const actions: BuiltAction[] = [];
  if (plan.governanceConfig) {
    actions.push({
      label: "Change the voting rules",
      instructions: [
        getGovernanceConfigAction({
          dao: dao.addresses,
          governance: dao.governanceAddress,
          config: plan.governanceConfig,
        }),
      ],
    });
  }
  if (plan.maxVoterWeight !== null) {
    actions.push({
      label: "Change the max voter weight",
      instructions: [
        await getRealmMaxVoterWeightAction({
          dao: dao.addresses,
          realmAuthority: dao.governanceAddress,
          councilMint: dao.councilMint,
          minCommunityWeightToCreateGovernance:
            dao.realm.config.minCommunityWeightToCreateGovernance,
          communityTokenConfig: dao.realmConfig.communityTokenConfig,
          councilTokenConfig: dao.realmConfig.councilTokenConfig,
          maxVoterWeight: plan.maxVoterWeight,
        }),
      ],
    });
  }
  if (plan.registrarConfig) {
    actions.push({
      label: "Change the voting power settings",
      instructions: [
        await getRegistrarConfigAction({
          dao: dao.addresses,
          realmAuthority: dao.governanceAddress,
          proposalFeeDestination: dao.registrar.proposalFeeDestination,
          config: plan.registrarConfig,
        }),
      ],
    });
  }
  return actions;
};

/** The actions a draft will put on-chain, in order. A text draft has none. */
export const buildDraftActions = async (
  draft: ProposalDraft,
  dao: DaoState,
  treasury: TreasuryState,
  config: AppConfig,
): Promise<BuiltAction[]> => {
  if (draft.type === "transfer") {
    return Promise.all(
      draft.transfers.map((transfer, transferIndex) =>
        buildTransferAction(transfer, transferIndex + 1, dao, treasury, config),
      ),
    );
  }
  if (draft.type === "config") {
    return buildConfigActions(draft.config, dao, config.governingToken.symbol);
  }
  return [];
};

/*
 * Reading stored actions
 */

export type ActionTransfer = {
  /** "SOL" or a mint address. Null when the instruction does not name its mint. */
  token: string | null;
  amount: bigint;
  decimals: number | null;
  /** The recipient's wallet, when the action says so. */
  recipient: Address | null;
  destinationTokenAccount: Address | null;
};

export type ActionSummary = {
  icon: "transfer" | "settings" | "code";
  title: string;
  detail: string;
  transfer: ActionTransfer | null;
  changes: SettingChange[];
  /** True when any instruction is not one the app can read. */
  hasUnknownInstruction: boolean;
};

const describeTipping = (tipping: governanceClient.VoteTipping) =>
  governanceClient.VoteTipping[tipping];

const U64_MAX = 2n ** 64n - 1n;

const describeMinimumWeight = (weight: bigint) =>
  weight === U64_MAX ? "Disabled" : weight.toString();

/** Every difference between a governance config and the current one. */
const diffGovernanceConfig = (
  current: governanceClient.GovernanceConfig,
  next: governanceClient.GovernanceConfig,
): SettingChange[] => {
  const rows: [string, string, string][] = [
    ["Voting time", formatPeriod(current.votingBaseTime), formatPeriod(next.votingBaseTime)],
    [
      "Hold-up time",
      formatPeriod(current.minTransactionHoldUpTime),
      formatPeriod(next.minTransactionHoldUpTime),
    ],
    [
      "Yes threshold",
      describeThreshold(current.communityVoteThreshold),
      describeThreshold(next.communityVoteThreshold),
    ],
    [
      "Council veto threshold",
      describeThreshold(current.councilVetoVoteThreshold),
      describeThreshold(next.councilVetoVoteThreshold),
    ],
    [
      "Council vote threshold",
      describeThreshold(current.councilVoteThreshold),
      describeThreshold(next.councilVoteThreshold),
    ],
    [
      "Community veto threshold",
      describeThreshold(current.communityVetoVoteThreshold),
      describeThreshold(next.communityVetoVoteThreshold),
    ],
    [
      "Community vote tipping",
      describeTipping(current.communityVoteTipping),
      describeTipping(next.communityVoteTipping),
    ],
    [
      "Council vote tipping",
      describeTipping(current.councilVoteTipping),
      describeTipping(next.councilVoteTipping),
    ],
    [
      "Minimum voting power to propose",
      describeMinimumWeight(current.minCommunityWeightToCreateProposal),
      describeMinimumWeight(next.minCommunityWeightToCreateProposal),
    ],
    [
      "Minimum council weight to propose",
      describeMinimumWeight(current.minCouncilWeightToCreateProposal),
      describeMinimumWeight(next.minCouncilWeightToCreateProposal),
    ],
    [
      "Open proposals free of the SOL deposit",
      String(current.depositExemptProposalCount),
      String(next.depositExemptProposalCount),
    ],
  ];
  return rows
    .filter(([, from, to]) => from !== to)
    .map(([label, from, to]) => ({ label, from, to }));
};

const diffRegistrarConfig = (
  current: RegistrarConfig,
  next: RegistrarConfig,
  decimals: number,
  tokenSymbol: string,
): SettingChange[] => {
  const rows: [string, string, string][] = [
    [
      "Voting power formula",
      describeAgeBonus(current.maxAgeBonusBasisPoints, current.ageBonusFullAfterDays),
      describeAgeBonus(next.maxAgeBonusBasisPoints, next.ageBonusFullAfterDays),
    ],
    [
      "Proposal fee",
      `${formatAmount(current.proposalFeeAmount, decimals, decimals)} ${tokenSymbol}`,
      `${formatAmount(next.proposalFeeAmount, decimals, decimals)} ${tokenSymbol}`,
    ],
    [
      "Minimum stake to vote",
      `${formatAmount(current.minStakeToVoteAmount, decimals, decimals)} ${tokenSymbol}`,
      `${formatAmount(next.minStakeToVoteAmount, decimals, decimals)} ${tokenSymbol}`,
    ],
    [
      "Constitution hash",
      toHex(current.constitutionHash),
      toHex(next.constitutionHash),
    ],
    [
      "Age floor",
      formatDateTimeUtc(current.ageFloorTimestamp),
      formatDateTimeUtc(next.ageFloorTimestamp),
    ],
    [
      "Unstake delay",
      formatPeriod(current.unstakeDelaySeconds),
      formatPeriod(next.unstakeDelaySeconds),
    ],
  ];
  return rows
    .filter(([, from, to]) => from !== to)
    .map(([label, from, to]) => ({ label, from, to }));
};

const describeMaxVoterWeightSource = (
  source: governanceClient.MintMaxVoterWeightSource,
  decimals: number,
) =>
  source.__kind === "Absolute"
    ? `${formatAmount(source.fields[0], decimals, decimals)} VP`
    : "A share of the token supply";

const summarizeChanges = (changes: SettingChange[]) =>
  changes.length === 0
    ? "Sets the same values the DAO has now."
    : `${changes.map((change) => `${change.label}: ${change.from} to ${change.to}`).join(". ")}.`;

/** The values a config instruction carries, when a comparison would mislead. */
const listValues = (values: [string, string][]) =>
  `${values.map(([label, value]) => `${label} ${value}`).join(". ")}.`;

/**
 * What one stored action does. A config instruction always carries every
 * setting. While the action can still run, it is compared with the current
 * settings, because only the differences matter to a voter. Once it has run
 * or can no longer run (`isSettled`), the current settings are not what it
 * was written against, so its own values are listed instead.
 */
export const summarizeAction = (
  action: Pick<ProposalAction, "decoded">,
  dao: DaoState,
  config: AppConfig,
  isSettled = false,
): ActionSummary => {
  const { decimals } = dao.governingMint;
  const hasUnknownInstruction = action.decoded.some(
    (decoded) => decoded.kind === "unknown",
  );
  const creation = action.decoded.find(
    (decoded): decoded is Extract<DecodedAction, { kind: "tokenAccountCreation" }> =>
      decoded.kind === "tokenAccountCreation",
  );
  const base = { changes: [] as SettingChange[], hasUnknownInstruction, transfer: null };

  for (const decoded of action.decoded) {
    if (decoded.kind === "solTransfer") {
      return {
        ...base,
        icon: "transfer",
        title: `Send ${formatSol(decoded.lamports, SOL_DECIMALS)} SOL`,
        detail: `From the treasury to ${shortenAddress(decoded.recipient)}. Native SOL transfer, no token account needed.`,
        transfer: {
          token: SOL_TOKEN,
          amount: decoded.lamports,
          decimals: SOL_DECIMALS,
          recipient: decoded.recipient,
          destinationTokenAccount: null,
        },
      };
    }
    if (decoded.kind === "tokenTransfer") {
      const recipient =
        creation && creation.tokenAccount === decoded.destinationTokenAccount
          ? creation.owner
          : null;
      const symbol = decoded.mint ? getTokenSymbol(config, decoded.mint) : "tokens";
      const amountText =
        decoded.decimals === null
          ? `${decoded.amount.toString()} base units of`
          : formatAmount(decoded.amount, decoded.decimals, decoded.decimals);
      return {
        ...base,
        icon: "transfer",
        title: `Send ${amountText} ${symbol}`,
        detail: recipient
          ? `From the treasury to ${shortenAddress(recipient)}. Their token account is created if it does not exist yet.`
          : `From the treasury to the token account ${shortenAddress(decoded.destinationTokenAccount)}.`,
        transfer: {
          token: decoded.mint,
          amount: decoded.amount,
          decimals: decoded.decimals,
          recipient,
          destinationTokenAccount: decoded.destinationTokenAccount,
        },
      };
    }
    if (decoded.kind === "governanceConfig") {
      const changes = isSettled
        ? []
        : diffGovernanceConfig(dao.governance.config, decoded.config);
      return {
        ...base,
        icon: "settings",
        title: "Change the voting rules",
        detail: isSettled
          ? listValues([
              ["Voting time", formatPeriod(decoded.config.votingBaseTime)],
              ["Hold-up time", formatPeriod(decoded.config.minTransactionHoldUpTime)],
              ["Yes threshold", describeThreshold(decoded.config.communityVoteThreshold)],
              [
                "Council veto threshold",
                describeThreshold(decoded.config.councilVetoVoteThreshold),
              ],
            ])
          : summarizeChanges(changes),
        changes,
      };
    }
    if (decoded.kind === "realmConfig") {
      const from = `${formatAmount(dao.configuredMaxVoterWeight, decimals, decimals)} VP`;
      const to = describeMaxVoterWeightSource(decoded.maxVoterWeightSource, decimals);
      const changes =
        isSettled || from === to ? [] : [{ label: "Max voter weight", from, to }];
      return {
        ...base,
        icon: "settings",
        title: "Change the max voter weight",
        detail: isSettled
          ? listValues([["Max voter weight", to]])
          : summarizeChanges(changes),
        changes,
      };
    }
    if (decoded.kind === "registrarConfig") {
      const { symbol } = config.governingToken;
      const changes = isSettled
        ? []
        : diffRegistrarConfig(dao.registrar.config, decoded.config, decimals, symbol);
      return {
        ...base,
        icon: "settings",
        title: "Change the voting power settings",
        detail: isSettled
          ? listValues([
              [
                "Voting power formula",
                describeAgeBonus(
                  decoded.config.maxAgeBonusBasisPoints,
                  decoded.config.ageBonusFullAfterDays,
                ),
              ],
              [
                "Proposal fee",
                `${formatAmount(decoded.config.proposalFeeAmount, decimals, decimals)} ${symbol}`,
              ],
              [
                "Minimum stake to vote",
                `${formatAmount(decoded.config.minStakeToVoteAmount, decimals, decimals)} ${symbol}`,
              ],
              ["Age floor", formatDateTimeUtc(decoded.config.ageFloorTimestamp)],
              ["Constitution hash", toHex(decoded.config.constitutionHash)],
            ])
          : summarizeChanges(changes),
        changes,
      };
    }
  }

  if (creation) {
    return {
      ...base,
      icon: "transfer",
      title: "Create a token account",
      detail: `For ${shortenAddress(creation.owner)}, paid by the treasury if it does not exist yet.`,
    };
  }
  return {
    ...base,
    icon: "code",
    title: "Custom instruction",
    detail:
      "The app cannot read this instruction. Check the raw data before you vote.",
  };
};

/** "250,000 EFFECT + 25 SOL", the total a proposal pays out. Empty if none. */
export const summarizeOutflow = (
  actions: Pick<ProposalAction, "decoded">[],
  dao: DaoState,
  config: AppConfig,
) => {
  const totals = new Map<string, { amount: bigint; decimals: number }>();
  for (const action of actions) {
    const { transfer } = summarizeAction(action, dao, config);
    if (!transfer || transfer.token === null || transfer.decimals === null) continue;
    const total = totals.get(transfer.token);
    totals.set(transfer.token, {
      amount: (total?.amount ?? 0n) + transfer.amount,
      decimals: transfer.decimals,
    });
  }
  return [...totals.entries()].map(([token, total]) => ({
    token,
    symbol: getTokenSymbol(config, token),
    amount: total.amount,
    decimals: total.decimals,
    text: `${formatAmount(total.amount, total.decimals, total.decimals)} ${getTokenSymbol(config, token)}`,
  }));
};
