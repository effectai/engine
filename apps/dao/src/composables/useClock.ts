// The chain's clock, ticking. The programs decide by it, so the app counts
// down with it instead of with the computer's clock.

import { computed, ref } from "vue";

import { type DaoRpc, getChainTime } from "../lib/chain/rpc";

const CHAIN_TIME_REFRESH_MILLISECONDS = 60_000;
const TICK_MILLISECONDS = 1000;

const localSeconds = ref(Math.floor(Date.now() / 1000));
/** Chain time minus this computer's time, in seconds. Zero until known. */
const chainOffsetSeconds = ref(0);
let isStarted = false;

export const startClock = (rpc: DaoRpc) => {
  if (isStarted) return;
  isStarted = true;
  const syncWithChain = async () => {
    try {
      chainOffsetSeconds.value =
        Number(await getChainTime(rpc)) - Math.floor(Date.now() / 1000);
    } catch {
      // Keep the last known offset. The next attempt may succeed.
    }
  };
  void syncWithChain();
  setInterval(syncWithChain, CHAIN_TIME_REFRESH_MILLISECONDS);
  setInterval(() => {
    localSeconds.value = Math.floor(Date.now() / 1000);
  }, TICK_MILLISECONDS);
};

/** The chain's unix time, updated every second. */
export const useChainNow = () =>
  computed(() => BigInt(localSeconds.value + chainOffsetSeconds.value));
