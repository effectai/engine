import {
  type Address,
  address,
  createKeyPairSignerFromBytes,
  getTransactionCodec,
  type Transaction,
  type TransactionModifyingSigner,
  type TransactionSigner,
} from "@solana/kit";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { markRaw, reactive, shallowRef } from "vue";

import type { ClusterName } from "../../config";

const CONNECT_FEATURE = "standard:connect";
const DISCONNECT_FEATURE = "standard:disconnect";
const SIGN_TRANSACTION_FEATURE = "solana:signTransaction";

/** Where the name of the last connected wallet is kept, to reconnect on load. */
const LAST_WALLET_STORAGE_KEY = "effect-dao:last-wallet";
export const DEV_WALLET_NAME = "Local test wallet";

type ConnectFeature = {
  connect: (input?: { silent?: boolean }) => Promise<{ accounts: readonly WalletAccount[] }>;
};
type DisconnectFeature = { disconnect: () => Promise<void> };
type SignTransactionFeature = {
  signTransaction: (
    ...inputs: { account: WalletAccount; transaction: Uint8Array; chain?: string }[]
  ) => Promise<readonly { signedTransaction: Uint8Array }[]>;
};

export type WalletOption = {
  name: string;
  icon: string | null;
  /** Null for the local test wallet. */
  wallet: Wallet | null;
};

export type WalletStatus = "disconnected" | "connecting" | "connected";

export const walletState = reactive({
  status: "disconnected" as WalletStatus,
  options: [] as WalletOption[],
  /** The wallet being connected or connected. */
  walletName: null as string | null,
  walletIcon: null as string | null,
  address: null as Address | null,
  /** Why the last attempt to connect failed. Null after a rejection too. */
  error: null as string | null,
  wasRejected: false,
});

/** The signer of the connected account. Not reactive deep down on purpose. */
export const walletSigner = shallowRef<TransactionSigner | null>(null);

let chainIdentifier = "solana:mainnet";
let devWalletSecretKey: string | null = null;
let connectedWallet: Wallet | null = null;

const getFeature = <TFeature>(wallet: Wallet, featureName: string) =>
  (wallet.features as Record<string, unknown>)[featureName] as TFeature | undefined;

const supportsSolanaSigning = (wallet: Wallet) =>
  wallet.chains.some((chain) => chain.startsWith("solana:")) &&
  CONNECT_FEATURE in wallet.features &&
  SIGN_TRANSACTION_FEATURE in wallet.features;

const readOptions = (wallets: readonly Wallet[]): WalletOption[] => {
  const options: WalletOption[] = wallets
    .filter(supportsSolanaSigning)
    .map((wallet) => ({ name: wallet.name, icon: wallet.icon, wallet: markRaw(wallet) }));
  if (devWalletSecretKey) {
    options.unshift({ name: DEV_WALLET_NAME, icon: null, wallet: null });
  }
  return options;
};

const createWalletSigner = (
  wallet: Wallet,
  account: WalletAccount,
): TransactionModifyingSigner => {
  const transactionCodec = getTransactionCodec();
  return {
    address: address(account.address),
    modifyAndSignTransactions: async <TTransaction extends Transaction>(
      transactions: readonly TTransaction[],
    ) => {
      const signTransactionFeature = getFeature<SignTransactionFeature>(
        wallet,
        SIGN_TRANSACTION_FEATURE,
      );
      if (!signTransactionFeature) {
        throw new Error(`${wallet.name} cannot sign Solana transactions.`);
      }
      const signedOutputs = await signTransactionFeature.signTransaction(
        ...transactions.map((transaction) => ({
          account,
          chain: chainIdentifier,
          transaction: Uint8Array.from(transactionCodec.encode(transaction)),
        })),
      );
      // A wallet may change the transaction it signs, so what comes back is
      // decoded instead of trusting the bytes that were sent.
      return Object.freeze(
        signedOutputs.map(
          (signedOutput) =>
            transactionCodec.decode(signedOutput.signedTransaction) as TTransaction,
        ),
      );
    },
  };
};

const setConnected = (
  option: WalletOption,
  accountAddress: Address,
  signer: TransactionSigner,
) => {
  walletSigner.value = signer;
  walletState.status = "connected";
  walletState.walletName = option.name;
  walletState.walletIcon = option.icon;
  walletState.address = accountAddress;
  walletState.error = null;
  walletState.wasRejected = false;
  try {
    localStorage.setItem(LAST_WALLET_STORAGE_KEY, option.name);
  } catch {
    // Without storage the wallet is simply not remembered.
  }
};

const setDisconnected = () => {
  connectedWallet = null;
  walletSigner.value = null;
  walletState.status = "disconnected";
  walletState.address = null;
};

const WALLET_REJECTION_PATTERN = /reject|denied|declin|cancel/i;

/** Connects a wallet. `silent` asks without a popup, for reconnecting on load. */
export const connectWallet = async (option: WalletOption, silent = false) => {
  walletState.status = "connecting";
  walletState.walletName = option.name;
  walletState.walletIcon = option.icon;
  walletState.error = null;
  walletState.wasRejected = false;

  try {
    if (!option.wallet) {
      if (!devWalletSecretKey) throw new Error("No local test wallet is configured.");
      const keyPairSigner = await createKeyPairSignerFromBytes(
        Uint8Array.from(JSON.parse(devWalletSecretKey) as number[]),
      );
      setConnected(option, keyPairSigner.address, keyPairSigner);
      return;
    }

    const connectFeature = getFeature<ConnectFeature>(option.wallet, CONNECT_FEATURE);
    if (!connectFeature) throw new Error(`${option.name} cannot connect.`);
    const { accounts } = await connectFeature.connect(silent ? { silent: true } : undefined);
    const account = accounts[0] ?? option.wallet.accounts[0];
    if (!account) {
      if (silent) {
        setDisconnected();
        return;
      }
      throw new Error(`${option.name} returned no account.`);
    }
    connectedWallet = option.wallet;
    setConnected(option, address(account.address), createWalletSigner(option.wallet, account));
  } catch (error) {
    setDisconnected();
    if (silent) return;
    const message = error instanceof Error ? error.message : String(error);
    walletState.wasRejected = WALLET_REJECTION_PATTERN.test(message);
    walletState.error = walletState.wasRejected ? null : message;
  }
};

export const disconnectWallet = async () => {
  const wallet = connectedWallet;
  setDisconnected();
  walletState.walletName = null;
  walletState.walletIcon = null;
  try {
    localStorage.removeItem(LAST_WALLET_STORAGE_KEY);
  } catch {
    // Nothing to forget.
  }
  if (wallet) {
    await getFeature<DisconnectFeature>(wallet, DISCONNECT_FEATURE)
      ?.disconnect()
      .catch(() => undefined);
  }
};

/** Starts listening for wallets and reconnects the last one, without a popup. */
export const initializeWallets = (settings: {
  cluster: ClusterName;
  devWalletSecretKey: string | null;
}) => {
  chainIdentifier = `solana:${settings.cluster}`;
  devWalletSecretKey = settings.devWalletSecretKey;

  const registry = getWallets();
  const refresh = () => {
    walletState.options = readOptions(registry.get());
    if (walletState.status !== "disconnected") return;
    let lastWalletName: string | null = null;
    try {
      lastWalletName = localStorage.getItem(LAST_WALLET_STORAGE_KEY);
    } catch {
      return;
    }
    const lastOption = walletState.options.find(
      (option) => option.name === lastWalletName,
    );
    if (lastOption) void connectWallet(lastOption, true);
  };
  registry.on("register", refresh);
  registry.on("unregister", refresh);
  refresh();
};
