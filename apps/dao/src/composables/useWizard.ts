// The draft the wizard is editing, shared by its steps, and what the steps
// need to know about it. Every change is saved to this browser.

import { getNextProposalDepositLamports } from "@effectai/stake-voter";
import { computed, ref, watch } from "vue";

import { useAppConfig } from "../config";
import { walletState } from "../lib/chain/wallet";
import { buildDraftActions, planConfigChange, validateTransfer, getTransferAmount } from "../lib/dao/actions";
import { isWebUrl } from "../lib/dao/document";
import { findDraft, newDraft, type ProposalDraft, saveDraft } from "../lib/dao/drafts";
import { NETWORK_FEE_LAMPORTS_PER_SIGNATURE } from "../lib/dao/costs";
import { isVotingActivated } from "../lib/dao/voter";
import { useDaoState, useRentCosts, useTreasury, useVoter } from "./useDao";

export const TITLE_MAX_LENGTH = 120;
export const SUMMARY_MAX_LENGTH = 160;
export const STEP_LABELS = ["Eligibility", "Type", "Details", "Transactions", "Review", "Submit"];

const draft = ref<ProposalDraft>(newDraft(null));
const savedAt = ref<number | null>(null);
const couldNotSave = ref(false);

/** A draft is worth keeping once its author has put something into it. */
const hasContent = (candidate: ProposalDraft) =>
  candidate.type !== null || candidate.title.trim() !== "" || candidate.description.trim() !== "";

let isWatching = false;

export const useWizard = () => {
  const config = useAppConfig();
  const { data: dao } = useDaoState();
  const { data: treasury } = useTreasury();

  if (!isWatching) {
    isWatching = true;
    watch(
      draft,
      (current) => {
        if (!hasContent(current)) return;
        couldNotSave.value = !saveDraft(config, current);
        savedAt.value = Date.now();
      },
      { deep: true },
    );
  }

  /** Opens a stored draft, or starts a new one. */
  const openDraft = (draftId: string | null) => {
    const stored = draftId ? findDraft(draftId) : null;
    draft.value = stored ? structuredClone({ ...stored }) : newDraft(walletState.address);
    savedAt.value = stored ? stored.updatedAt : null;
  };

  const transferProblems = computed(() => {
    if (!treasury.value) return [];
    const spent = new Map<string, bigint>();
    return draft.value.transfers.map((transfer) => {
      const problems = validateTransfer(transfer, treasury.value!, spent.get(transfer.token) ?? 0n, config);
      const amount = getTransferAmount(transfer, treasury.value!);
      if (amount !== null) spent.set(transfer.token, (spent.get(transfer.token) ?? 0n) + amount);
      return problems;
    });
  });
  const configPlan = computed(() =>
    dao.value ? planConfigChange(draft.value.config, dao.value, config.governingToken.symbol) : null,
  );

  const detailsProblems = computed(() => {
    const { title, summary, discussionUrl } = draft.value;
    return {
      title:
        title.trim() === ""
          ? "Enter a title."
          : title.length > TITLE_MAX_LENGTH
            ? `Keep the title under ${TITLE_MAX_LENGTH} characters.`
            : null,
      summary: summary.length > SUMMARY_MAX_LENGTH ? `Keep the summary under ${SUMMARY_MAX_LENGTH} characters.` : null,
      discussionUrl:
        discussionUrl.trim() !== "" && !isWebUrl(discussionUrl.trim()) ? "Enter a link that starts with https://" : null,
    };
  });
  const areDetailsValid = computed(() => Object.values(detailsProblems.value).every((problem) => problem === null));

  const areActionsValid = computed(() => {
    const { type, transfers } = draft.value;
    if (type === "text") return true;
    if (type === "transfer") {
      return (
        transfers.length > 0 &&
        transferProblems.value.length === transfers.length &&
        transferProblems.value.every((problems) => problems.amount === null && problems.recipient === null)
      );
    }
    if (type === "config") {
      return (
        configPlan.value !== null &&
        configPlan.value.changes.length > 0 &&
        Object.keys(configPlan.value.problems).length === 0
      );
    }
    return false;
  });

  /** The actions the draft would put on-chain. Throws if it is incomplete. */
  const buildActions = () => {
    if (!dao.value || !treasury.value) throw new Error("The DAO is not loaded.");
    return buildDraftActions(draft.value, dao.value, treasury.value, config);
  };

  return {
    draft,
    savedAt,
    couldNotSave,
    openDraft,
    transferProblems,
    configPlan,
    detailsProblems,
    areDetailsValid,
    areActionsValid,
    buildActions,
  };
};

/** Room for the network fees of a submission with several actions. */
const SUBMISSION_SIGNATURE_ALLOWANCE = 10n;

/**
 * Whether the connected wallet can submit a proposal now: it signed the
 * current constitution, is set up with the DAO, holds the fee outside its
 * stake, and holds enough SOL. Voting power is not needed.
 */
export const useEligibility = () => {
  const { data: dao } = useDaoState();
  const { data: voter } = useVoter();
  const { data: rentCosts } = useRentCosts();

  const fee = computed(() => dao.value?.registrar.config.proposalFeeAmount ?? 0n);
  const deposit = computed(() => (dao.value ? getNextProposalDepositLamports(dao.value.governance) : 0n));
  const solNeeded = computed(
    () =>
      deposit.value +
      (rentCosts.value?.proposal ?? 0n) +
      NETWORK_FEE_LAMPORTS_PER_SIGNATURE * SUBMISSION_SIGNATURE_ALLOWANCE,
  );
  const hasFee = computed(() => (voter.value?.tokenBalance ?? 0n) >= fee.value);
  const hasSol = computed(() => (voter.value?.lamports ?? 0n) >= solNeeded.value);
  const isActivated = computed(() => voter.value !== undefined && isVotingActivated(voter.value));
  const hasSigned = computed(() => voter.value?.constitution === "signed");
  const problemCount = computed(
    () => [hasSigned.value, hasFee.value, hasSol.value, isActivated.value].filter((isOk) => !isOk).length,
  );
  const isEligible = computed(() => voter.value !== undefined && problemCount.value === 0);

  return { fee, deposit, solNeeded, hasFee, hasSol, isActivated, hasSigned, problemCount, isEligible };
};
