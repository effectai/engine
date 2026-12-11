export type CannedTemplate = { name: string; html: string };

export const SURVEY_TEMPLATE: CannedTemplate = {
  name: "Effect MCP - Quick Question",
  html: `<style>
  [v-cloak] {
    display: none;
  }
  .answer-area {
    max-width: 640px;
    margin: 0 auto;
  }
</style>

<div id="app" style="text-align: center" v-cloak>
  <h1 class="title is-3">Effect AI - Quick Question</h1>
  <p class="subtitle is-6">Answer one question. Your honest opinion is the right answer.</p>

  <hr />

  <div class="answer-area">
    <div class="box" v-if="context">
      <p class="is-size-6 has-text-grey has-text-left" style="white-space: pre-wrap">{{ context }}</p>
    </div>

    <div class="box">
      <p class="is-size-4 has-text-weight-semibold" style="white-space: pre-wrap">{{ question }}</p>
    </div>

    <hr />

    <div v-if="choices.length" class="has-text-left">
      <label
        class="radio my-2"
        v-for="choice in choices"
        :key="choice"
        style="display: block; margin-left: 0"
      >
        <input type="radio" name="surveyChoice" :value="choice" v-model="answer" />
        {{ choice }}
      </label>
    </div>
    <div v-else>
      <label class="label has-text-left">Your answer:</label>
      <textarea class="textarea" placeholder="Type your answer" v-model="answer"></textarea>
    </div>

    <p style="color: red" :class="{'is-hidden': !notComplete}">
      Task incomplete: please answer the question before submitting
    </p>

    <button
      @click.prevent="uploadAndSubmit"
      class="button is-success is-large mt-4"
      :class="{'is-loading': btnLoading}"
    >
      Submit
    </button>
  </div>

  <link rel="stylesheet" href="https://unpkg.com/bulma@0.9.4/css/bulma.min.css" />
  <link href="https://app.effect.network/force-defaults.css" rel="stylesheet" />

  <script type="module">
    import { createApp } from "https://unpkg.com/vue@3/dist/vue.esm-browser.js";

    let payload = {};
    try {
      payload = JSON.parse("\${payload}");
    } catch (parseError) {
      payload = {};
    }

    createApp({
      data() {
        return {
          title: "Quick Question",
          question: String(payload.question || ""),
          choices: Array.isArray(payload.choices) ? payload.choices.map(String) : [],
          context: String(payload.context || ""),
          answer: "",
          btnLoading: false,
          notComplete: false,
        };
      },
      mounted() {
        const escapeHtml = (text) =>
          String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        const answerRule = this.choices.length
          ? "Pick the option that best matches your honest view."
          : "Write a short, honest answer in your own words.";
        const instructions =
          "<div><h2>Quick Question</h2>" +
          "<p>A requestor wants short answers from real people. Read the question and answer honestly.</p>" +
          "<h3>1. Instructions</h3><ul>" +
          "<li>Read the question carefully. " + answerRule + "</li>" +
          "<li><strong>DO NOT</strong> answer randomly or paste text from somewhere else.</li>" +
          "</ul>" +
          "<h3>2. The question</h3><p>" + escapeHtml(this.question) + "</p>" +
          "<h3>3. Tips for Success</h3><ul>" +
          "<li>There is no trick: your genuine opinion or knowledge is the right answer.</li>" +
          "</ul></div>";
        window.top.postMessage(
          { type: "task-instructions", instructions: instructions },
          "*"
        );
      },
      methods: {
        uploadAndSubmit() {
          this.btnLoading = true;
          if (!String(this.answer).trim()) {
            this.notComplete = true;
            this.btnLoading = false;
            return;
          }
          this.notComplete = false;
          try {
            parent.postMessage(
              { task: "submit", values: { taskTitle: this.title, answer: this.answer } },
              "*"
            );
          } catch (submitError) {
            console.error("Submit failed:", submitError);
          }
          this.btnLoading = false;
        },
      },
    }).mount("#app");
  </script>
</div>
`,
};

export const LABEL_TEMPLATE: CannedTemplate = {
  name: "Effect MCP - Data Labeling",
  html: `<style>
  [v-cloak] {
    display: none;
  }
  .label-area {
    max-width: 760px;
    margin: 0 auto;
  }
  .item-value {
    word-break: break-word;
    white-space: pre-wrap;
  }
</style>

<div id="app" style="text-align: center" v-cloak>
  <h1 class="title is-3">Effect AI - Data Labeling</h1>
  <p class="subtitle is-6">Review one item and answer the question about it.</p>

  <hr />

  <div class="label-area">
    <div class="box has-text-left">
      <p class="has-text-weight-semibold" style="white-space: pre-wrap">{{ instructions }}</p>
    </div>

    <table class="table is-fullwidth is-striped has-text-left">
      <tbody>
        <tr v-for="entry in itemEntries" :key="entry[0]">
          <th style="white-space: nowrap; vertical-align: top">{{ entry[0] }}</th>
          <td>
            <img
              v-if="isImageUrl(entry[1])"
              :src="entry[1]"
              style="max-width: 400px; height: auto; display: block"
            />
            <a
              v-else-if="isUrl(entry[1])"
              :href="entry[1]"
              target="_blank"
              rel="noopener noreferrer"
            >{{ entry[1] }}</a>
            <span v-else class="item-value">{{ entry[1] }}</span>
          </td>
        </tr>
      </tbody>
    </table>

    <hr />

    <div v-if="choices.length" class="has-text-left">
      <label
        class="radio my-2"
        v-for="choice in choices"
        :key="choice"
        style="display: block; margin-left: 0"
      >
        <input type="radio" name="labelChoice" :value="choice" v-model="answer" />
        {{ choice }}
      </label>
    </div>
    <div v-else>
      <label class="label has-text-left">Your answer:</label>
      <textarea class="textarea" placeholder="Type your answer" v-model="answer"></textarea>
    </div>

    <p style="color: red" :class="{'is-hidden': !notComplete}">
      Task incomplete: please answer before submitting
    </p>

    <button
      @click.prevent="uploadAndSubmit"
      class="button is-success is-large mt-4"
      :class="{'is-loading': btnLoading}"
    >
      Submit
    </button>
  </div>

  <link rel="stylesheet" href="https://unpkg.com/bulma@0.9.4/css/bulma.min.css" />
  <link href="https://app.effect.network/force-defaults.css" rel="stylesheet" />

  <script type="module">
    import { createApp } from "https://unpkg.com/vue@3/dist/vue.esm-browser.js";

    let payload = {};
    try {
      payload = JSON.parse("\${payload}");
    } catch (parseError) {
      payload = {};
    }

    createApp({
      data() {
        const item =
          payload.item && typeof payload.item === "object" ? payload.item : {};
        return {
          title: "Data Labeling",
          instructions:
            String(payload.instructions || "Review the item and answer."),
          choices: Array.isArray(payload.choices) ? payload.choices.map(String) : [],
          item: item,
          answer: "",
          btnLoading: false,
          notComplete: false,
        };
      },
      computed: {
        itemEntries() {
          return Object.entries(this.item);
        },
      },
      mounted() {
        const escapeHtml = (text) =>
          String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        const answerRule = this.choices.length
          ? "Pick the option that best matches the item."
          : "Write a short, accurate answer in your own words.";
        const panel =
          "<div><h2>Data Labeling</h2>" +
          "<p>A requestor needs each item reviewed by a person. Look at the item shown and answer the question about it.</p>" +
          "<h3>1. Instructions</h3><p>" + escapeHtml(this.instructions) + "</p><ul>" +
          "<li>Inspect every field of the item, including any image or link. " + answerRule + "</li>" +
          "<li><strong>DO NOT</strong> guess without looking at the item.</li>" +
          "</ul>" +
          "<h3>2. Tips for Success</h3><ul>" +
          "<li>Accuracy matters more than speed. If a link will not open, judge from what you can see.</li>" +
          "</ul></div>";
        window.top.postMessage(
          { type: "task-instructions", instructions: panel },
          "*"
        );
      },
      methods: {
        isUrl(value) {
          return typeof value === "string" && /^https?:\\/\\/\\S+$/i.test(value);
        },
        isImageUrl(value) {
          return (
            typeof value === "string" &&
            /^https?:\\/\\/\\S+\\.(png|jpe?g|gif|webp|svg)(\\?\\S*)?$/i.test(value)
          );
        },
        uploadAndSubmit() {
          this.btnLoading = true;
          if (!String(this.answer).trim()) {
            this.notComplete = true;
            this.btnLoading = false;
            return;
          }
          this.notComplete = false;
          try {
            parent.postMessage(
              { task: "submit", values: { taskTitle: this.title, answer: this.answer } },
              "*"
            );
          } catch (submitError) {
            console.error("Submit failed:", submitError);
          }
          this.btnLoading = false;
        },
      },
    }).mount("#app");
  </script>
</div>
`,
};
