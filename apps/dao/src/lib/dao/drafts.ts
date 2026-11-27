// Drafts live in this browser until they are submitted. Nothing about a
// draft is on-chain and nothing is charged for it, so every part of it can be
// edited. They are kept per network and per realm.

import { reactive } from "vue";

import type { AppConfig } from "../../config";

export type DraftType = "text" | "transfer" | "config";

/** "SOL" or the address of a token mint. */
export type TransferToken = string;

export type TransferDraft = {
  id: string;
  token: TransferToken;
  /** As typed. */
  amount: string;
  recipient: string;
};

/**
 * The settings a config change proposal edits. Null means "leave as it is".
 * Values are kept as typed and turned into on-chain units when the actions
 * are built.
 */
export type ConfigDraft = {
  votingTimeDays: number | null;
  holdUpTimeDays: string | null;
  yesThresholdPercent: string | null;
  maxVoterWeight: string | null;
  councilVetoThresholdPercent: string | null;
  /** 0 is plain stake. 10,000 is up to 2x. */
  maxAgeBonusBasisPoints: number | null;
  proposalFee: string | null;
  minStakeToVote: string | null;
  /** 64 hex characters. */
  constitutionHash: string | null;
  /** A UTC date and time, as "2025-01-05T12:00". */
  ageFloor: string | null;
};

export type DraftSubmission = {
  /** The seed of the proposal address, chosen once so a retry finds it. */
  proposalSeed: string;
  proposalAddress: string;
  descriptionLink: string;
};

export type ProposalDraft = {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** The wallet that was connected when the draft was started, if any. */
  owner: string | null;
  /** The wizard step the author was on, 1 to 6. */
  step: number;
  type: DraftType | null;
  title: string;
  summary: string;
  description: string;
  discussionUrl: string;
  offChainExecutor: string;
  offChainOutcome: string;
  transfers: TransferDraft[];
  config: ConfigDraft;
  /** Set once Submit has started. From then on the text is on-chain. */
  submission: DraftSubmission | null;
};

export const emptyConfigDraft = (): ConfigDraft => ({
  votingTimeDays: null,
  holdUpTimeDays: null,
  yesThresholdPercent: null,
  maxVoterWeight: null,
  councilVetoThresholdPercent: null,
  maxAgeBonusBasisPoints: null,
  proposalFee: null,
  minStakeToVote: null,
  constitutionHash: null,
  ageFloor: null,
});

const newId = () => crypto.randomUUID();

export const newTransferDraft = (token: TransferToken): TransferDraft => ({
  id: newId(),
  token,
  amount: "",
  recipient: "",
});

export const newDraft = (owner: string | null): ProposalDraft => ({
  id: newId(),
  createdAt: Date.now(),
  updatedAt: Date.now(),
  owner,
  step: 1,
  type: null,
  title: "",
  summary: "",
  description: "",
  discussionUrl: "",
  offChainExecutor: "",
  offChainOutcome: "",
  transfers: [],
  config: emptyConfigDraft(),
  submission: null,
});

const getStorageKey = (config: AppConfig) =>
  `effect-dao:drafts:${config.cluster}:${config.dao.realm}`;

const readStoredDrafts = (config: AppConfig): ProposalDraft[] => {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(getStorageKey(config)) ?? "[]");
    if (!Array.isArray(stored)) return [];
    // A draft saved before a config field existed leaves that field as it is.
    return (stored as ProposalDraft[]).map((draft) => ({
      ...draft,
      config: { ...emptyConfigDraft(), ...draft.config },
    }));
  } catch {
    return [];
  }
};

/** The drafts in this browser, newest first. Shared by every component. */
export const draftStore = reactive({ drafts: [] as ProposalDraft[], isLoaded: false });

export const loadDrafts = (config: AppConfig) => {
  draftStore.drafts = readStoredDrafts(config).sort(
    (left, right) => right.updatedAt - left.updatedAt,
  );
  draftStore.isLoaded = true;
};

const persist = (config: AppConfig) => {
  try {
    localStorage.setItem(getStorageKey(config), JSON.stringify(draftStore.drafts));
    return true;
  } catch {
    return false;
  }
};

/** Saves a draft. Returns false if the browser refused to store it. */
export const saveDraft = (config: AppConfig, draft: ProposalDraft) => {
  const saved: ProposalDraft = { ...draft, updatedAt: Date.now() };
  draftStore.drafts = [
    saved,
    ...draftStore.drafts.filter((existing) => existing.id !== draft.id),
  ];
  return persist(config);
};

export const deleteDraft = (config: AppConfig, draftId: string) => {
  draftStore.drafts = draftStore.drafts.filter((draft) => draft.id !== draftId);
  persist(config);
};

export const findDraft = (draftId: string) =>
  draftStore.drafts.find((draft) => draft.id === draftId) ?? null;

/** The draft whose submission created this proposal, if it is in this browser. */
export const findDraftOfProposal = (proposalAddress: string) =>
  draftStore.drafts.find(
    (draft) => draft.submission?.proposalAddress === proposalAddress,
  ) ?? null;
