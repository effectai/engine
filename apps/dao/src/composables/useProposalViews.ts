// Every proposal with its stage, tally and times, updated as the clock ticks.

import { computed } from "vue";

import { walletState } from "../lib/chain/wallet";
import { describeProposal } from "../lib/dao/view";
import { useChainNow } from "./useClock";
import { useDaoState, useProposals } from "./useDao";

export const useProposalViews = () => {
  const { data: dao } = useDaoState();
  const proposals = useProposals();
  const now = useChainNow();

  const views = computed(() =>
    dao.value && proposals.data.value
      ? proposals.data.value.map((record) =>
          describeProposal(record, dao.value!, now.value, walletState.address),
        )
      : [],
  );

  return {
    views,
    dao,
    now,
    isLoading: computed(() => proposals.data.value === undefined && !proposals.error.value),
    error: proposals.error,
    refetch: proposals.refetch,
  };
};
