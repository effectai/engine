// The app's reads, as cached queries. Every query key starts with "dao", so
// one call refreshes everything after a transaction.

import { type QueryClient, useQuery } from "@tanstack/vue-query";
import { computed } from "vue";

import { useAppConfig } from "../config";
import { createRpc, type DaoRpc, isRpcHealthy } from "../lib/chain/rpc";
import { walletState } from "../lib/chain/wallet";
import { fetchRentCosts } from "../lib/dao/costs";
import { fetchDocument } from "../lib/dao/document";
import { fetchProposals } from "../lib/dao/proposals";
import { fetchDaoState } from "../lib/dao/state";
import { fetchAllStakes, fetchTreasury } from "../lib/dao/treasury";
import { fetchVoterState } from "../lib/dao/voter";

const STATE_REFRESH_MILLISECONDS = 60_000;
const PROPOSALS_REFRESH_MILLISECONDS = 30_000;
/** All stakes are a few hundred accounts. The totals move slowly. */
const STAKES_STALE_MILLISECONDS = 5 * 60_000;
/** A stored description never changes, so it is read once. */
const DOCUMENT_STALE_MILLISECONDS = Number.POSITIVE_INFINITY;

let sharedRpc: DaoRpc | null = null;

export const useRpc = (): DaoRpc => {
  sharedRpc ??= createRpc(useAppConfig().rpcUrl);
  return sharedRpc;
};

export const useDaoState = () => {
  const config = useAppConfig();
  const rpc = useRpc();
  return useQuery({
    queryKey: ["dao", "state"],
    queryFn: () => fetchDaoState(rpc, config),
    refetchInterval: STATE_REFRESH_MILLISECONDS,
  });
};

export const useProposals = () => {
  const rpc = useRpc();
  const { data: dao } = useDaoState();
  return useQuery({
    queryKey: ["dao", "proposals"],
    queryFn: () => {
      if (!dao.value) throw new Error("The DAO is not loaded.");
      return fetchProposals(rpc, dao.value);
    },
    enabled: computed(() => dao.value !== undefined),
    refetchInterval: PROPOSALS_REFRESH_MILLISECONDS,
  });
};

/** The connected wallet's stake and records. Disabled without a wallet. */
export const useVoter = () => {
  const rpc = useRpc();
  const { data: dao } = useDaoState();
  const wallet = computed(() => walletState.address);
  return useQuery({
    queryKey: ["dao", "voter", wallet],
    queryFn: () => {
      if (!dao.value || !wallet.value) throw new Error("No wallet is connected.");
      return fetchVoterState(rpc, dao.value, wallet.value);
    },
    enabled: computed(() => dao.value !== undefined && wallet.value !== null),
    refetchInterval: PROPOSALS_REFRESH_MILLISECONDS,
  });
};

export const useTreasury = () => {
  const rpc = useRpc();
  const { data: dao } = useDaoState();
  return useQuery({
    queryKey: ["dao", "treasury"],
    queryFn: () => {
      if (!dao.value) throw new Error("The DAO is not loaded.");
      return fetchTreasury(rpc, dao.value);
    },
    enabled: computed(() => dao.value !== undefined),
    refetchInterval: STATE_REFRESH_MILLISECONDS,
  });
};

export const useAllStakes = () => {
  const rpc = useRpc();
  const { data: dao } = useDaoState();
  return useQuery({
    queryKey: ["dao", "stakes"],
    queryFn: () => {
      if (!dao.value) throw new Error("The DAO is not loaded.");
      return fetchAllStakes(rpc, dao.value);
    },
    enabled: computed(() => dao.value !== undefined),
    staleTime: STAKES_STALE_MILLISECONDS,
  });
};

/** The stored text of a proposal. Not under "dao": it cannot change. */
export const useProposalDocument = (descriptionLink: () => string | null) => {
  const config = useAppConfig();
  const link = computed(descriptionLink);
  return useQuery({
    queryKey: ["document", link],
    queryFn: () => fetchDocument(config, link.value ?? ""),
    enabled: computed(() => link.value !== null && link.value !== ""),
    staleTime: DOCUMENT_STALE_MILLISECONDS,
    retry: 1,
  });
};

export const useRpcHealth = () => {
  const rpc = useRpc();
  return useQuery({
    queryKey: ["rpc-health"],
    queryFn: () => isRpcHealthy(rpc),
    refetchInterval: STATE_REFRESH_MILLISECONDS,
  });
};

/** Reads everything on-chain again. Call it after a confirmed transaction. */
export const refreshDao = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: ["dao"] });

/** Rent for the accounts the app creates. It changes only with the network. */
export const useRentCosts = () => {
  const rpc = useRpc();
  return useQuery({
    queryKey: ["rent-costs"],
    queryFn: () => fetchRentCosts(rpc),
    staleTime: Number.POSITIVE_INFINITY,
  });
};
