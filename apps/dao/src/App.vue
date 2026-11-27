<script setup lang="ts">
import { RouterView } from "vue-router";

import AppFooter from "./components/AppFooter.vue";
import AppHeader from "./components/AppHeader.vue";
import ConnectModal from "./components/ConnectModal.vue";
import LoadError from "./components/LoadError.vue";
import MobileNavigation from "./components/MobileNavigation.vue";
import ToastStack from "./components/ToastStack.vue";
import TransactionModal from "./components/TransactionModal.vue";
import { useDaoState } from "./composables/useDao";

const { error, refetch } = useDaoState();
</script>

<template>
  <div class="page app">
    <AppHeader />
    <main>
      <div v-if="error" class="wrap" style="padding-top: 32px; padding-bottom: 56px">
        <LoadError title="The DAO could not be loaded" :message="error.message" @retry="refetch()" />
      </div>
      <RouterView v-else />
    </main>
    <AppFooter />
    <MobileNavigation />
    <ConnectModal />
    <TransactionModal />
    <ToastStack />
  </div>
</template>
