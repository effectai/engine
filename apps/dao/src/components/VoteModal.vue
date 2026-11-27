<script setup lang="ts">
// The confirm step of a vote. It states the choice, the voting power used
// and what it costs, and lists the one-time setup when the wallet needs it.
import { computed, onMounted, ref } from "vue";

import { useActions } from "../composables/useActions";
import { useRentCosts } from "../composables/useDao";
import { useVotingPower } from "../composables/useVotingPower";
import { useAppConfig } from "../config";
import { walletSigner } from "../lib/chain/wallet";
import { NETWORK_FEE_LAMPORTS_PER_SIGNATURE } from "../lib/dao/costs";
import { getVoteSteps, type VoteChoice } from "../lib/dao/flows";
import type { DaoState } from "../lib/dao/state";
import { OPEN_VOTE_STAGES, type ProposalView } from "../lib/dao/view";
import { formatAmount, formatDateTimeUtc, formatMultiplier, formatProposalNumber, formatSol, shortenAddress, toHex } from "../lib/format";
import AppIcon from "./AppIcon.vue";
import BaseModal from "./BaseModal.vue";
import VoteBadge from "./VoteBadge.vue";

const SECONDS_PER_DAY = 86_400n;

const props = defineProps<{ view: ProposalView; dao: DaoState; initialChoice: VoteChoice }>();
const emit = defineEmits<{ close: [] }>();

const config = useAppConfig();
const { run, refresh } = useActions();
const { data: rentCosts } = useRentCosts();
const { voter, stakes, votingPower, stakedAmount, multiplierBasisPoints } = useVotingPower();
const symbol = config.governingToken.symbol;
const decimals = computed(() => props.dao.governingMint.decimals);

const choice = ref<VoteChoice>(props.initialChoice);
/** The stake when the modal opened, to notice a change before signing. */
const stakedAtOpen = stakedAmount.value;
onMounted(() => void refresh());

const isOpen = computed(() => OPEN_VOTE_STAGES.includes(props.view.stage));
const previousChoice = computed(() => props.view.myVote?.choice ?? null);
const isChange = computed(() => previousChoice.value !== null);
const hasStakeChanged = computed(() => stakedAmount.value !== stakedAtOpen);
const minStake = computed(() => props.dao.registrar.config.minStakeToVoteAmount);
const isBelowMinimum = computed(() => stakedAmount.value < minStake.value);
const proposalLabel = computed(
  () => `${formatProposalNumber(props.view.record.number)} ${props.view.record.account.name}`,
);
const choiceWord = computed(() => (choice.value === "yes" ? "Yes" : "No"));

const steps = computed(() => {
  const signer = walletSigner.value;
  if (!signer || !voter.value) return [];
  return getVoteSteps({
    dao: props.dao,
    voter: voter.value,
    signer,
    proposal: props.view.record,
    choice: choice.value,
    isChange: isChange.value,
  });
});
const needsActivation = computed(
  () => voter.value !== undefined && (!voter.value.hasTokenOwnerRecord || !voter.value.hasVoterWeightRecord),
);
const needsSignature = computed(() => voter.value !== undefined && voter.value.constitution !== "signed");
const networkFee = computed(() => NETWORK_FEE_LAMPORTS_PER_SIGNATURE * BigInt(steps.value.length));
const rent = computed(() => {
  if (!rentCosts.value || !voter.value) return null;
  return (
    (isChange.value ? 0n : rentCosts.value.voteRecord) +
    (voter.value.hasTokenOwnerRecord ? 0n : rentCosts.value.tokenOwnerRecord) +
    (voter.value.hasVoterWeightRecord ? 0n : rentCosts.value.voterWeightRecord) +
    (needsSignature.value ? rentCosts.value.constitutionSignature : 0n)
  );
});
const ageDays = (seconds: bigint) => Number(seconds / SECONDS_PER_DAY);
const confirmLabel = computed(() => {
  if (isChange.value) return `Change vote to ${choiceWord.value}`;
  if (hasStakeChanged.value) return `Vote ${choiceWord.value} with ${formatAmount(votingPower.value, decimals.value, 0)} VP`;
  const setup = [needsActivation.value ? "Activate" : "", needsSignature.value ? "sign" : ""].filter(Boolean);
  return setup.length > 0
    ? `${setup.join(", ").replace(/^s/, "S")} and vote ${choiceWord.value}`
    : `Confirm ${choiceWord.value} vote`;
});

const confirm = async () => {
  const flowSteps = steps.value;
  const power = formatAmount(votingPower.value, decimals.value, 0);
  const until = props.view.times.votingEndsAt;
  emit("close");
  await run({
    title: isChange.value ? "Changing your vote" : "Casting your vote",
    subtitle: `Voting ${choiceWord.value} on ${formatProposalNumber(props.view.record.number)} with ${power} VP`,
    steps: flowSteps,
    doneTitle: "Vote recorded",
    doneMessage: `You voted ${choiceWord.value} on ${formatProposalNumber(props.view.record.number)} with ${power} voting power.${
      until !== null ? ` You can change your vote until voting ends on ${formatDateTimeUtc(until)}.` : ""
    }`,
    doneProposal: props.view.record.address,
  });
};
</script>

<template>
  <BaseModal :label="isChange ? 'Change your vote' : 'Confirm your vote'" @close="emit('close')">
    <template v-if="!isOpen">
      <div class="modal-h fc g4"><h2 class="t20 b">Voting has ended</h2><span class="muted t13">{{ proposalLabel }}</span></div>
      <div class="modal-b fc g16">
        <div class="alert al-err" role="alert"><AppIcon name="clock" /><div><b>Your vote was not sent.</b> The voting window closed while this window was open. Nothing was signed and nothing was spent.</div></div>
      </div>
      <div class="modal-f"><button type="button" class="btn" @click="emit('close')">Close</button></div>
    </template>

    <template v-else-if="voter && votingPower === 0n">
      <div class="modal-h fc g4"><h2 class="t20 b">You cannot vote yet</h2><span class="muted t13">{{ proposalLabel }}</span></div>
      <div class="modal-b fc g16">
        <div class="alert al-warn"><AppIcon name="warning" /><div><b>Your voting power is 0.</b> This wallet has no staked {{ symbol }} right now. Staking happens in the Effect staking app. Votes you cast earlier are not affected.</div></div>
        <div><div class="kv t14"><span>Staked {{ symbol }}</span><span class="b">0</span></div><div class="kv t14"><span>Voting power</span><span class="b">0 VP</span></div></div>
      </div>
      <div class="modal-f">
        <button type="button" class="btn" @click="emit('close')">Close</button>
        <a class="btn btn-dark" :href="config.links.stakingApp" target="_blank" rel="noopener noreferrer">Stake {{ symbol }}<AppIcon name="external" :size="14" /></a>
      </div>
    </template>

    <template v-else>
      <div class="modal-h f jb as">
        <div class="fc g4"><h2 class="t20 b">{{ isChange ? "Change your vote" : "Confirm your vote" }}</h2><span class="muted t13">{{ proposalLabel }}</span></div>
        <button type="button" class="btn btn-icon btn-ghost" aria-label="Close" @click="emit('close')"><AppIcon name="x" /></button>
      </div>
      <div class="modal-b fc g16">
        <div v-if="isBelowMinimum" class="alert al-err" role="alert"><AppIcon name="warning" /><div><b>Not enough staked to vote.</b> You need at least {{ formatAmount(minStake, decimals) }} {{ symbol }} staked. You have {{ formatAmount(stakedAmount, decimals) }} {{ symbol }}.</div></div>
        <div v-if="hasStakeChanged" class="alert al-warn"><AppIcon name="warning" /><div><b>Your voting power changed.</b> Your stake changed after this page loaded. Review the new amount before you sign.</div></div>

        <div v-if="isChange" class="alert al-neutral" style="align-items: center">
          <VoteBadge :choice="previousChoice" /><AppIcon name="arrowRight" class="muted" /><VoteBadge :choice="choice" />
          <span class="t13 muted">Your power is measured again now</span>
        </div>
        <div v-else class="seg" style="align-self: stretch" role="radiogroup" aria-label="Your vote">
          <button type="button" role="radio" :aria-checked="choice === 'yes'" :class="choice === 'yes' ? 'on' : ''" style="flex: 1; justify-content: center" @click="choice = 'yes'"><AppIcon name="check" :size="14" />Yes</button>
          <button type="button" role="radio" :aria-checked="choice === 'no'" :class="choice === 'no' ? 'on' : ''" style="flex: 1; justify-content: center" @click="choice = 'no'"><AppIcon name="x" :size="14" />No</button>
        </div>

        <div class="fc" style="border: 1px solid var(--border); border-radius: 8px; background: var(--card); padding: 4px 14px">
          <template v-if="stakes.length > 1">
            <div v-for="(stake, index) in stakes" :key="stake.address" class="kv t13">
              <span>Stake {{ index + 1 }}, {{ shortenAddress(stake.address) }}</span>
              <span class="b">{{ formatAmount(stake.amount, decimals, 0) }} {{ symbol }} at {{ formatMultiplier(stake.multiplierBasisPoints) }}</span>
            </div>
          </template>
          <template v-else>
            <div class="kv t13"><span>Staked</span><span class="b">{{ formatAmount(stakedAmount, decimals, 0) }} {{ symbol }}</span></div>
            <div class="kv t13"><span>Age multiplier</span><span class="b">{{ formatMultiplier(multiplierBasisPoints) }} ({{ multiplierBasisPoints === 10000 && dao.registrar.config.maxAgeBonusBasisPoints === 0 ? "plain stake" : `${ageDays(stakes[0]?.countedAgeSeconds ?? 0n)} days` }})</span></div>
          </template>
          <div class="kv t14"><span class="b" style="color: var(--fg)">Voting power used</span><span class="b">{{ formatAmount(votingPower, decimals, 0) }} VP</span></div>
        </div>

        <div v-if="isChange" class="alert al-info"><AppIcon name="info" /><div><b>One transaction.</b> It withdraws your {{ previousChoice === "yes" ? "Yes" : "No" }} vote and casts the new one together. If it fails, your current vote stays.</div></div>

        <template v-if="steps.length > 1">
          <div class="alert al-info"><AppIcon name="info" /><div><b>One-time setup is included.</b> You approve {{ steps.length }} requests in your wallet, one after another.</div></div>
          <div class="txs" style="border: 1px solid var(--border); border-radius: 8px; padding: 8px 14px">
            <div v-for="(step, index) in steps" :key="step.label" :class="['txs-i', index === 0 ? 'now' : 'todo']">
              <span class="si"><span class="t11 b">{{ index + 1 }}</span></span>
              <span class="fl1">{{ step.label }}<span v-if="step.detail" class="muted t12" style="display: block; font-weight: 400">{{ step.detail }}</span></span>
            </div>
          </div>
        </template>
        <div v-if="needsSignature" class="card p16 fc g6">
          <span class="b t14">The constitution you sign</span>
          <span class="addr break">{{ toHex(dao.registrar.config.constitutionHash) }}</span>
          <span class="note">This is the fingerprint of the current text. <a v-if="config.links.constitution" class="lnk" :href="config.links.constitution" target="_blank" rel="noopener noreferrer">Read the constitution</a><template v-else>The DAO has not published a link to the text in this app.</template> If the DAO changes it, you sign again before your next vote.</span>
        </div>

        <p class="note">Voting is a Solana transaction signed by your wallet. Nothing leaves your stake. The vote counts with your stake as it is right now, and unstaking later does not cancel it.</p>
        <div>
          <div class="kv t13" style="border-top: 1px solid var(--border)"><span>Estimated network fee{{ steps.length > 1 ? ` (${steps.length} transactions)` : "" }}</span><span class="b">{{ formatSol(networkFee, 6) }} SOL</span></div>
          <div v-if="rent !== null && rent > 0n" class="kv t13"><span>Rent for {{ isChange ? "" : "the vote record" }}{{ needsActivation || needsSignature ? " and your voting accounts" : "" }}</span><span class="b">about {{ formatSol(rent, 4) }} SOL</span></div>
        </div>
      </div>
      <div class="modal-f">
        <button type="button" class="btn" @click="emit('close')">Cancel</button>
        <button type="button" :class="['btn', choice === 'yes' ? 'btn-yes' : 'btn-no']" style="height: 36px" :disabled="steps.length === 0 || isBelowMinimum" @click="confirm">{{ confirmLabel }}</button>
      </div>
    </template>
  </BaseModal>
</template>
