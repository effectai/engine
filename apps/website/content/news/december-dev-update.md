---
title: "Dev Update: What We Shipped, What We're Building, What's Next"
description: "A plain-language look at what the Effect AI team shipped since late summer, what we are building now, including job cancellation, Fresh Ears and an MCP server for AI agents, and what comes after."
image:
  src: "/img/news/news-header-connected-agents.png"
headerImage: "/img/news/news-header-workers-building.png"
author: "Miguel"
head:
  meta:
    - name: "keywords"
      content: "Effect AI, dev update, platform update, Effect API, VibeCheck, Canva, Figma, Fresh Ears, Effect DAO, MCP, job cancellation, EFFECT token, Solana"
    - name: "author"
      content: "Miguel - Effect.AI"
    - name: "copyright"
      content: "© 2026 Effect.AI"
lastUpdated: "2026-12-14"
created: "2026-12-14"
published: true
---

This post covers what the Effect AI team has shipped since late summer, what is in progress now, and what comes next. Since the [July community call](/news/building-connected-effect), where we showed an early version of the Canva app and walked through the API console, the Canva app has launched and the API and console have grown. A plan for 2027 is in the works and will get its own post once it is final.

---

## The Requestor API and console

Requestors are the people and companies who post work to the network. Many of them never open our website. They use the Requestor API, which lets their own software create jobs and collect results, or the API console, a web page for doing the same by clicking. Our [developer guide](/news/build-your-own-task-template) and [Build Anything That Needs a Human](/news/build-anything-that-needs-a-human) cover how the pieces fit together.

Since August we have been making the console easier to use as jobs get bigger. Larger histories are easier to browse, related jobs group together, and templates are simpler to set up. The goal is that a requestor can post work, follow its progress and collect results without needing help from us.

![The API console jobs list, with queued, active, done and cancelled counts for each job](/img/news/dev-update-dec-2026/console-jobs.png){.screenshot}

*The API console, shown with a demo account and sample jobs. The four numbers in the middle column count tasks that are queued, active with a worker, done, and cancelled.*

---

## VibeCheck for Canva and Figma

VibeCheck, our app for getting design feedback from real people, [launched on the Canva App Marketplace](/news/vibecheck-on-canva-app-marketplace) in October. Since then we have brought the same checks to Figma with a plugin, and published a Figma security page and privacy policy on the website.

For workers, design tasks go to people who pass the Design Review capability test, which makes them a steady new source of paid work. The feedback goes straight to the designer who asked for it, so clear and specific comments matter.

---

## Cancelling a job

Developers and AI agents using the API have asked for a way to cancel work they have already posted, so we built it. A requestor can cancel a job, tasks that no worker has started are pulled back, and credits for work that never got an answer return to the requestor. This is coming to the API and the console soon.

![An expanded job in the API console, showing 14 of 20 tasks complete and 2 cancelled, with a button to download the cancelled tasks](/img/news/dev-update-dec-2026/console-job-detail.png){.screenshot}

---

## Fresh Ears

Some of you have already seen music listening tasks on the platform. They come from Fresh Ears, a new app we are testing. The idea is simple. A musician has a track and wants to know what real listeners think before they release it, and friends tend to go easy on you. In Fresh Ears they send a short clip and hear back from up to 15 people on the Effect network.

Artists pick one of three checks. A gut check asks whether a track is ready to share. A hook test asks whether listeners would skip it, which tells an artist if the opening grabs people. A comparison plays two versions blind and in random order, so listeners pick the one they prefer without knowing which is which.

![The Fresh Ears home page, headed "Get Fresh Ears on your track", with the checks listed](/img/news/dev-update-dec-2026/fresh-ears-home.png){.screenshot}

An artist adds a track, either by uploading a file or pasting a link from the Audius music platform, picks a short clip, and says how many listeners they want. They can also ask a question of their own, like whether the vocals sit right in the mix. The full track stays on the artist's computer, and only the clip they pick is sent.

![The Fresh Ears gut check form, with a place to drop a track, an Audius link box, clip length options and genre and stage choices](/img/news/dev-update-dec-2026/fresh-ears-gut-check.png){.screenshot}

On the worker side, the task plays the clip and shows what the artist wants to know. The questions stay locked until you have listened to the whole thing, so every score comes from someone who heard all of it. Listeners then rate the track, say whether it feels ready to share, and answer the artist's question in their own words.

![A listener's gut check task: the artist's question, the clip player and a note that the questions unlock after listening](/img/news/dev-update-dec-2026/listener-task-top.png){.screenshot}

![The listener's questions: a score out of ten, whether it feels ready to share, and a choice of vibe words](/img/news/dev-update-dec-2026/listener-task-questions.png){.screenshot}

*A listener's view, shown with a sample clip.*

We are still testing, and there is more to say soon.

---

## An MCP server for AI agents

An AI agent is an AI assistant that can carry out several steps on its own, like researching a topic, writing code or running a small project, instead of only answering one question at a time. MCP stands for Model Context Protocol. It is an open standard that lets assistants use outside tools, a bit like a USB port for AI. Any assistant that speaks MCP can plug into any service that offers it.

The Effect MCP server is not out yet, but it is built and we are getting it ready. It lets an agent use the Requestor API directly. With 20+ tools, an agent can estimate what a job will cost, post the job, wait for answers, read the results and cancel the job if it needs to, all without a person writing the connection between the two systems.

The reason we care is that AI is good at a lot of things and still needs people for some of them. Is this image appropriate? Which of these two answers reads better? Does this label look right? [When Should a Human Step In?](/news/when-should-a-human-step-in) goes through where people fit into an AI pipeline. An agent that can post those questions to real people and pay for the answers becomes more useful, and it sends more work to the network.

![A diagram showing an AI agent calling the Effect MCP server, which calls the Requestor API, which reaches Effect workers, with a few of the tool names](/img/news/dev-update-dec-2026/mcp-flow.png){.screenshot}

---

## A DAO on the horizon

A DAO, short for decentralized autonomous organization, is a group that makes decisions by vote instead of leaving them to a small team. Community governance has been a long-awaited part of Effect since the move from EOS to Solana, and we are now building toward it. The idea is that the people who stake EFFECT get a real voice in where it goes next.

In broad strokes, voting power comes from staked EFFECT, and stakers who have held for longer carry a little more weight. Anyone in the community can put forward a proposal, from a simple question for the network to a change in how it is set up or a spend from the community treasury. Stakers then vote over a period of several days, and a proposal that wins can be carried out on chain. A small council acts as a safeguard while the community finds its feet. We are also building a dedicated app, so reading proposals and voting is as easy as using any other part of Effect.

Many of the details are still being settled, and there is plenty of work between here and launch. We are excited to share more as it takes shape.

---

## Get Involved

Want to join the next phase of Effect AI?

**Contributors:** [Sign Up](https://forms.gle/ovZXKQBvemXVn5Gy5) to join the **next alpha phase** and start earning $EFFECT for real tasks.

**Developers & Researchers:** Collaborate with us to build or validate high-quality datasets for your AI models and research initiatives.

**Organizations:** Partner with Effect AI on responsible, mission-aligned data initiatives across a wide range of domains, from AI development to social impact.

---
