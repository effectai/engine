import { createRouter, createWebHistory } from "vue-router";

// `section` says which entry of the navigation a page belongs to.
export const router = createRouter({
  history: createWebHistory("/"),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    { path: "/", component: () => import("./views/HomeView.vue"), meta: { section: "home" } },
    {
      path: "/proposals",
      component: () => import("./views/ProposalsView.vue"),
      meta: { section: "proposals" },
    },
    {
      path: "/proposals/new",
      component: () => import("./views/NewProposalView.vue"),
      meta: { section: "proposals" },
    },
    {
      path: "/proposals/:address",
      component: () => import("./views/ProposalDetailView.vue"),
      meta: { section: "proposals" },
    },
    {
      path: "/me",
      component: () => import("./views/MyGovernanceView.vue"),
      meta: { section: "me" },
    },
    {
      path: "/treasury",
      component: () => import("./views/TreasuryView.vue"),
      meta: { section: "treasury" },
    },
    {
      path: "/parameters",
      component: () => import("./views/ParametersView.vue"),
      meta: { section: "parameters" },
    },
    {
      path: "/how-it-works",
      component: () => import("./views/HowItWorksView.vue"),
      meta: { section: "how" },
    },
    { path: "/:unknownPath(.*)*", component: () => import("./views/NotFoundView.vue") },
  ],
});
