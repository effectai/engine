// The connected wallet's voting power right now, by the plugin's formula.

import { computed } from "vue";

import { getStakeVotingPowers, sumStakedAmount, sumVotingPower } from "../lib/dao/voter";
import { useChainNow } from "./useClock";
import { useDaoState, useVoter } from "./useDao";

const BASIS_POINTS = 10_000n;

export const useVotingPower = () => {
  const { data: dao } = useDaoState();
  const { data: voter, isLoading } = useVoter();
  const now = useChainNow();

  const stakes = computed(() =>
    dao.value && voter.value
      ? getStakeVotingPowers(voter.value.stakes, dao.value.registrar.config, now.value)
      : [],
  );
  const votingPower = computed(() => sumVotingPower(stakes.value));
  const stakedAmount = computed(() => sumStakedAmount(stakes.value));
  /** Voting power over stake, for the whole wallet. 10,000 is 1x. */
  const multiplierBasisPoints = computed(() =>
    stakedAmount.value === 0n
      ? Number(BASIS_POINTS)
      : Number((votingPower.value * BASIS_POINTS) / stakedAmount.value),
  );

  return { voter, isLoading, stakes, votingPower, stakedAmount, multiplierBasisPoints };
};
