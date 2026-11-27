import { VueQueryPlugin } from "@tanstack/vue-query";
import { createApp } from "vue";

import App from "./App.vue";
import { startClock } from "./composables/useClock";
import { useRpc } from "./composables/useDao";
import { appConfigResult } from "./config";
import { initializeWallets } from "./lib/chain/wallet";
import { loadDrafts } from "./lib/dao/drafts";
import { router } from "./router";
import "./styles/effect.css";
import "./styles/app.css";
import SetupProblemView from "./views/SetupProblemView.vue";

const isBrowserSupported =
  typeof BigInt === "function" && typeof crypto?.subtle?.digest === "function";

if (!isBrowserSupported) {
  createApp(SetupProblemView, { kind: "unsupported", details: [] }).mount("#app");
} else if (!appConfigResult.ok) {
  createApp(SetupProblemView, { kind: "config", details: appConfigResult.problems }).mount("#app");
} else if (appConfigResult.config.maintenanceMessage) {
  createApp(SetupProblemView, {
    kind: "maintenance",
    details: [appConfigResult.config.maintenanceMessage],
  }).mount("#app");
} else {
  const { config } = appConfigResult;
  loadDrafts(config);
  initializeWallets(config);
  startClock(useRpc());
  createApp(App)
    .use(VueQueryPlugin, {
      queryClientConfig: {
        defaultOptions: {
          queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 2 },
        },
      },
    })
    .use(router)
    .mount("#app");
}
