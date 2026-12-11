export const TEMPLATE_GUIDE = `# Effect AI task template authoring guide

A template is ONE self-contained HTML document rendered inside a
double-sandboxed \`srcdoc\` iframe in the worker's browser.

## 1. Runtime constraints

- Fully self-contained. No local file references. CDN links or inline code only.
- Standard stack (use unless the requester asks otherwise):
  \`\`\`html
  <link rel="stylesheet" href="https://unpkg.com/bulma@0.9.4/css/bulma.min.css" />
  <link href="https://app.effect.network/force-defaults.css" rel="stylesheet" />
  \`\`\`
- Vue 3 as ESM from CDN, mounted on \`<div id="app">\`:
  \`\`\`js
  import { createApp } from "https://unpkg.com/vue@3/dist/vue.esm-browser.js";
  \`\`\`

## 2. Field placeholders

Write dynamic inputs as \`\${snake_case_name}\`. The platform substitutes them
server-side with a regex before the HTML reaches the browser, so the worker
never sees a raw token. Every \`\${...}\` in the HTML becomes a required column
in each task's data: a job whose data omits one will not run.

\`\`\`js
// data(): a plain value
imageSource: "\${image_url}",

// data(): JSON input. Assign the raw string, then JSON.parse it in mounted().
rawChoices: "\${choices_json}",
\`\`\`

Because substitution is a blind regex, a JS template literal in your script is
read as a field. Use string concatenation instead of backtick interpolation.

## 3. Submit contract (REQUIRED)

\`postMessage\` to the parent frame is the ONLY way to return an answer. A
\`<form>\` submit, a fetch(), or a plain button handler returns nothing.

\`\`\`js
parent.postMessage(
  {
    task: "submit",
    values: {
      taskTitle: this.title,
      answer: { /* whatever the worker produced */ }
    }
  },
  "*"
);
\`\`\`

- \`task: "submit"\` is the trigger key. Never rename it.
- \`values\` is free-form; shape \`answer\` to fit the task. The stored result
  parses as JSON with the answer at \`values.answer\`.
- Validate before sending. Never post empty required fields.
- Wrap the call in try/catch.

### Values must survive structured clone

\`postMessage\` clones its payload. Vue 3 wraps every object and array from
\`data()\` in a reactive Proxy, and a Proxy cannot be cloned, so posting one
fails at submit time with:

\`\`\`
Submit failed: DataCloneError: Failed to execute 'postMessage' on 'Window':
[object Object] could not be cloned
\`\`\`

The worker sees a dead Submit button and the task returns nothing. A string or
number answer is unaffected; anything else (a checkbox multi-select array, a
per-field ratings object, a list built with \`push\`) hits it.

Serialize once and every answer shape is safe:

\`\`\`js
const values = JSON.parse(
  JSON.stringify({ taskTitle: this.title, answer: this.answer })
);
parent.postMessage({ task: "submit", values: values }, "*");
\`\`\`

Vue's \`toRaw()\` also works for a top-level proxy, but the JSON round trip
needs no import and handles nested reactive values too. Whichever you use,
never put a DOM node, an event object, a \`$refs\` entry, or a function in
\`values\`: none of those can be cloned either.

## 4. Instructions panel

On mount, push rich HTML instructions to the panel outside the iframe:

\`\`\`js
window.top.postMessage(
  { type: "task-instructions", instructions: this.instructions },
  "*"
);
\`\`\`

Cover what the task is, step-by-step rules, good vs bad examples, and accuracy
tips. Generate these from the task description if the requester gives none.

## 5. Canonical skeleton

\`\`\`html
<style>
  [v-cloak] { display: none; }
</style>

<div id="app" style="text-align: center" v-cloak>
  <h1 class="title is-3">Effect AI - Task Title</h1>
  <p class="subtitle is-6">One-line description of the task.</p>
  <hr />

  <div class="mx-auto" style="max-width: 80%">
    <!-- INPUT AREA: what the worker sees -->
    <img :src="imageSource" style="max-width: 400px; display: block; margin: 0 auto" />

    <hr />

    <!-- RESPONSE AREA: what the worker produces -->
    <label class="radio mx-2" v-for="choice in choices" :key="choice">
      <input type="radio" name="choice" :value="choice" v-model="answer" /> {{ choice }}
    </label>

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

    createApp({
      data() {
        return {
          title: "Task Title",
          imageSource: "\${image_url}",
          choices: ["Yes", "No"],
          answer: "",
          btnLoading: false,
          notComplete: false,
          instructions:
            "<div><h2>Task Title</h2><p>What to do and why.</p></div>"
        };
      },
      mounted() {
        window.top.postMessage(
          { type: "task-instructions", instructions: this.instructions },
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
            // JSON round trip: strips Vue's reactive Proxy, which postMessage
            // cannot clone (DataCloneError).
            const values = JSON.parse(
              JSON.stringify({ taskTitle: this.title, answer: this.answer })
            );
            parent.postMessage({ task: "submit", values: values }, "*");
          } catch (submitError) {
            console.error("Submit failed:", submitError);
          }
          this.btnLoading = false;
        }
      }
    }).mount("#app");
  </script>
</div>
\`\`\`

## 6. Common input and response patterns

| Need | Pattern |
|---|---|
| Image | \`<img :src="imageSource" style="max-width: 400px" />\` |
| Audio | \`<audio controls><source :src="songSource" type="audio/mp3" /></audio>\` |
| Video | \`<video controls><source :src="videoSource" type="video/mp4" /></video>\` |
| Free text | \`<textarea class="textarea" v-model="answer"></textarea>\` |
| Single choice | radio inputs bound with \`v-model\` |
| Multi select | checkbox inputs bound to an array with \`v-model\` (array answer: serialize before posting, see 3) |
| Rating | \`<button v-for="n in 5" :class="{'is-warning': rating >= n}" @click="rating = n">★</button>\` |
| Ranking or comparison | render the items side by side in Bulma columns, one button per item setting \`answer\` |

Keyboard shortcuts raise throughput: bind \`keydown\` in \`mounted()\` and add a
\`title="Shortcut Key: '1'"\` to each button that has one.

## 7. Checklist before calling create_template

1. \`parent.postMessage({ task: "submit", values: {...} }, "*")\` is present.
2. Required fields are validated before that call.
3. If the answer is an array or object, it goes through
   \`JSON.parse(JSON.stringify(...))\` first, or submit throws DataCloneError.
4. \`[v-cloak] { display: none; }\` is the first CSS rule and \`v-cloak\` is on \`#app\`.
5. Instructions are pushed on mount.
6. No em dashes in any visible text: they render badly in the iframe.
7. Every \`\${field}\` is one the job's task data will actually provide.

After creating, call preview_template to see it rendered as a worker would.
`;

export type TemplateValidation = {
  errors: string[];
  warnings: string[];
};

const SUBMIT_KEY = /["']?task["']?\s*:\s*["']submit["']/;
const POST_MESSAGE = /postMessage\s*\(/;
const INSTRUCTIONS_KEY = /["']?type["']?\s*:\s*["']task-instructions["']/;
const MOUNT_POINT = /id\s*=\s*["']app["']/;
const USES_VUE = /vue(@3)?[./]|createApp\s*\(/i;
const V_CLOAK = /v-cloak/;
const EM_DASH = /[—–]/;
const UNWRAPS_PROXY = /JSON\.parse\s*\(\s*JSON\.stringify|structuredClone\s*\(|toRaw\s*\(/;
const THIS_REFERENCE = /this\.(\w+)/g;

const submitPayloadText = (html: string): string | null => {
  const trigger = SUBMIT_KEY.exec(html);
  if (!trigger) return null;

  const callStart = html.lastIndexOf("postMessage", trigger.index);
  if (callStart === -1) return null;

  const openParen = html.indexOf("(", callStart);
  if (openParen === -1 || openParen > trigger.index) return null;

  let depth = 0;
  for (let cursor = openParen; cursor < html.length; cursor++) {
    if (html[cursor] === "(") depth++;
    else if (html[cursor] === ")") {
      depth--;
      if (depth === 0) return html.slice(openParen, cursor + 1);
    }
  }

  return html.slice(openParen);
};

const initialisedAsCollection = (html: string, name: string): boolean =>
  new RegExp(`\\b${name}\\s*:\\s*[[{]`).test(html);

const proxyValuesInSubmit = (html: string): string[] => {
  const payload = submitPayloadText(html);
  if (!payload || UNWRAPS_PROXY.test(html)) return [];

  const posted = new Set(
    [...payload.matchAll(THIS_REFERENCE)].map((match) => match[1]),
  );

  return [...posted].filter((name) => initialisedAsCollection(html, name));
};

export const validateTemplateHtml = (html: string): TemplateValidation => {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!POST_MESSAGE.test(html)) {
    errors.push(
      "No postMessage call found. Templates run in a sandboxed iframe, so a " +
        "<form> submit or fetch() cannot return the worker's answer.",
    );
  } else if (!SUBMIT_KEY.test(html)) {
    errors.push(
      "postMessage is used but no message carries the required trigger key " +
        'task: "submit". Without it the worker\'s answer is never recorded.',
    );
  }

  const proxyValues = proxyValuesInSubmit(html);
  if (proxyValues.length > 0) {
    warnings.push(
      `Submit posts ${proxyValues.map((name) => `this.${name}`).join(", ")}, ` +
        "which Vue wraps in a reactive Proxy. postMessage clones its payload " +
        "and cannot clone a Proxy, so submitting throws DataCloneError and " +
        "the task returns nothing. Post " +
        "JSON.parse(JSON.stringify(values)) instead.",
    );
  }

  if (!INSTRUCTIONS_KEY.test(html)) {
    warnings.push(
      'No { type: "task-instructions" } postMessage on mount, so workers see ' +
        "an empty instructions panel.",
    );
  }

  if (!MOUNT_POINT.test(html)) {
    warnings.push(
      'No element with id="app" found; a Vue template needs one to mount on.',
    );
  }

  if (USES_VUE.test(html) && !V_CLOAK.test(html)) {
    warnings.push(
      "Vue is used without v-cloak, so workers briefly see raw {{ }} bindings. " +
        "Add [v-cloak] { display: none; } and v-cloak on the root element.",
    );
  }

  if (EM_DASH.test(html)) {
    warnings.push(
      "Contains an em or en dash, which renders badly inside the iframe. " +
        "Reword using colons, commas, or separate sentences.",
    );
  }

  return { errors, warnings };
};

export const describeValidationFailure = (errors: string[]): string =>
  [
    "Template rejected before it reached the API. It would render for " +
      "workers but never return an answer, so any job using it would spend " +
      "credits and collect nothing.",
    "",
    ...errors.map((issue) => `  - ${issue}`),
    "",
    "The required submit handshake is:",
    "",
    '  const values = JSON.parse(JSON.stringify({ taskTitle: this.title, answer: answer }));',
    '  parent.postMessage({ task: "submit", values: values }, "*");',
    "",
    "Call get_template_guide for the full authoring contract. To post this " +
      "HTML unchanged anyway, pass skipValidation: true.",
  ].join("\n");
