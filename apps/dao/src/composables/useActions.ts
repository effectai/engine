// What every transaction button needs: the RPC, the connected signer, and a
// way to read the chain again once a transaction is confirmed.

import { useQueryClient } from "@tanstack/vue-query";

import { walletSigner } from "../lib/chain/wallet";
import type { FlowStep } from "../lib/dao/flows";
import { refreshDao, useRpc } from "./useDao";
import { runFlow } from "./useFlow";
import { openConnectModal } from "./useUi";

export const useActions = () => {
  const rpc = useRpc();
  const queryClient = useQueryClient();

  /**
   * Runs a flow with the connected wallet. Without a wallet it opens the
   * connect modal instead and resolves false.
   */
  const run = (flow: {
    title: string;
    subtitle: string;
    steps: FlowStep[];
    doneTitle: string;
    doneMessage: string;
    doneProposal?: string;
  }) => {
    const signer = walletSigner.value;
    if (!signer) {
      openConnectModal();
      return Promise.resolve(false);
    }
    return runFlow({ ...flow, rpc, signer, onConfirmed: () => refreshDao(queryClient) });
  };

  return { rpc, run, refresh: () => refreshDao(queryClient) };
};
