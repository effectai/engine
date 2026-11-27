<script setup lang="ts">
import { RouterLink } from "vue-router";
</script>

<template>
  <div class="wrap">
    <div class="sys">
      <span class="big">404</span>
      <h2 class="t20 b">Page not found</h2>
      <p class="muted t14 lh" style="max-width: 360px">The link may be old or mistyped. Try the proposals list or go back home.</p>
      <div class="f g12 wr jc">
        <RouterLink class="btn btn-primary" to="/">Go home</RouterLink>
        <RouterLink class="btn" to="/proposals">Browse proposals</RouterLink>
      </div>
    </div>
  </div>
</template>
