import { describe, expect, it } from "vitest";
import { SURVEY_TEMPLATE } from "./canned-templates.js";
import {
  TEMPLATE_GUIDE,
  describeValidationFailure,
  validateTemplateHtml,
} from "./template-guide.js";

const wellFormed = `<style>[v-cloak] { display: none; }</style>
<div id="app" v-cloak>
  <button @click.prevent="uploadAndSubmit">Submit</button>
  <script type="module">
    import { createApp } from "https://unpkg.com/vue@3/dist/vue.esm-browser.js";
    createApp({
      mounted() {
        window.top.postMessage(
          { type: "task-instructions", instructions: "<p>Do the task.</p>" }, "*");
      },
      methods: {
        uploadAndSubmit() {
          parent.postMessage(
            { task: "submit", values: { taskTitle: "Rank", answer: "left" } }, "*");
        }
      }
    }).mount("#app");
  </script>
</div>`;

describe("validateTemplateHtml", () => {
  it("accepts a template that follows the contract", () => {
    const { errors, warnings } = validateTemplateHtml(wellFormed);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("accepts the canned templates the composite tools ship", () => {
    expect(validateTemplateHtml(SURVEY_TEMPLATE.html).errors).toEqual([]);
  });

  it("rejects a plain form with no postMessage at all", () => {
    const formOnly = `<div id="app"><form action="/submit" method="post">
      <input name="answer" /><button type="submit">Submit</button></form></div>`;
    const { errors } = validateTemplateHtml(formOnly);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("No postMessage call found");
  });

  it("rejects a template that posts messages but never the submit trigger", () => {
    const instructionsOnly = `<div id="app"><script>
      window.top.postMessage({ type: "task-instructions", instructions: "x" }, "*");
      parent.postMessage({ task: "done", values: {} }, "*");
    </script></div>`;
    const { errors } = validateTemplateHtml(instructionsOnly);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('task: "submit"');
  });

  it("accepts single quotes and a quoted key on the submit trigger", () => {
    for (const variant of [
      `postMessage({ task: 'submit', values: {} }, "*")`,
      `postMessage({ "task": "submit", "values": {} }, "*")`,
      `postMessage({task:"submit",values:{}}, "*")`,
    ]) {
      expect(validateTemplateHtml(variant).errors).toEqual([]);
    }
  });

  it("warns about a missing instructions panel without failing", () => {
    const noInstructions = `<div id="app" v-cloak><script>
      parent.postMessage({ task: "submit", values: {} }, "*");</script></div>`;
    const { errors, warnings } = validateTemplateHtml(noInstructions);
    expect(errors).toEqual([]);
    expect(warnings.some((note) => note.includes("task-instructions"))).toBe(
      true,
    );
  });

  it("warns when Vue is used without v-cloak", () => {
    const noCloak = wellFormed.replace(/ v-cloak/g, "").replace(/\[v-cloak\]/, "[x]");
    const { errors, warnings } = validateTemplateHtml(noCloak);
    expect(errors).toEqual([]);
    expect(warnings.some((note) => note.includes("v-cloak"))).toBe(true);
  });

  it("warns about em dashes in visible text", () => {
    const withDash = wellFormed.replace("Submit", "Submit — when ready");
    const { warnings } = validateTemplateHtml(withDash);
    expect(warnings.some((note) => note.includes("em or en dash"))).toBe(true);
  });

  it("warns when submit posts a reactive array or object", () => {
    const postsProxy = wellFormed.replace(
      `values: { taskTitle: "Rank", answer: "left" }`,
      `values: { taskTitle: "Rank", answer: this.selections }`,
    ).replace("createApp({", "createApp({ data() { return { selections: [] }; },");
    const { errors, warnings } = validateTemplateHtml(postsProxy);
    expect(errors).toEqual([]);
    expect(warnings.some((note) => note.includes("DataCloneError"))).toBe(true);
    expect(warnings.some((note) => note.includes("this.selections"))).toBe(true);
  });

  it("stays quiet when the reactive answer is serialised first", () => {
    const serialised = `<div id="app" v-cloak><script>
      createApp({ data() { return { selections: [] }; },
        methods: { uploadAndSubmit() {
          const values = JSON.parse(JSON.stringify({ answer: this.selections }));
          parent.postMessage({ task: "submit", values: values }, "*");
        } } }).mount("#app");
      window.top.postMessage({ type: "task-instructions", instructions: "x" }, "*");
    </script></div>`;
    expect(
      validateTemplateHtml(serialised).warnings.some((note) =>
        note.includes("DataCloneError"),
      ),
    ).toBe(false);
  });

  it("finds a proxy value late in a long submit payload", () => {
    const longPayload = `<div id="app" v-cloak><script>
      createApp({ data() { return { title: "t", videoUrl: "u", poses: [] }; },
        methods: { uploadAndSubmit() {
          parent.postMessage(
            {
              task: "submit",
              values: {
                taskTitle: this.title,
                answer: {
                  video_url: this.videoUrl,
                  coordinate_space:
                    "normalized 0 to 1 relative to the video player box, origin top left",
                  side_convention: "image relative, left means left side of the screen",
                  poses: this.poses
                }
              }
            },
            "*"
          );
        } } }).mount("#app");
      window.top.postMessage({ type: "task-instructions", instructions: "x" }, "*");
    </script></div>`;
    const { warnings } = validateTemplateHtml(longPayload);
    expect(warnings.some((note) => note.includes("this.poses"))).toBe(true);
  });

  it("ignores collections that are never posted", () => {
    const choicesOnly = wellFormed.replace(
      "createApp({",
      `createApp({ data() { return { choices: ["Yes", "No"], answer: "" }; },`,
    );
    expect(
      validateTemplateHtml(choicesOnly).warnings.some((note) =>
        note.includes("DataCloneError"),
      ),
    ).toBe(false);
  });

  it("warns about a missing mount point", () => {
    const noMount = `<div><script>
      parent.postMessage({ task: "submit", values: {} }, "*");</script></div>`;
    const { warnings } = validateTemplateHtml(noMount);
    expect(warnings.some((note) => note.includes('id="app"'))).toBe(true);
  });
});

describe("describeValidationFailure", () => {
  it("shows the correct handshake and the skipValidation escape hatch", () => {
    const message = describeValidationFailure(["No postMessage call found."]);
    expect(message).toContain('task: "submit"');
    expect(message).toContain("get_template_guide");
    expect(message).toContain("skipValidation: true");
  });
});

describe("TEMPLATE_GUIDE", () => {
  it("documents the submit handshake and keeps field tokens unexpanded", () => {
    expect(TEMPLATE_GUIDE).toContain('task: "submit"');
    expect(TEMPLATE_GUIDE).toContain("${image_url}");
    expect(TEMPLATE_GUIDE).not.toContain("undefined");
  });

  it("carries an example that passes its own validator", () => {
    expect(validateTemplateHtml(TEMPLATE_GUIDE).errors).toEqual([]);
  });
});
