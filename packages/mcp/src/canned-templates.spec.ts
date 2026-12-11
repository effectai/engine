import { describe, expect, it } from "vitest";
import { LABEL_TEMPLATE, SURVEY_TEMPLATE } from "./canned-templates.js";
import { buildLabelRows, buildSurveyData } from "./tools/composite.js";

const platformEscape = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

const evaluateInjectedLiteral = (payloadJson: string): unknown => {
  const injected = platformEscape(payloadJson);
  const literalValue = JSON.parse(`"${injected}"`);
  return JSON.parse(literalValue);
};

describe.each([
  ["survey", SURVEY_TEMPLATE],
  ["label", LABEL_TEMPLATE],
])("%s template", (_templateKind, template) => {
  it("exposes exactly one field: payload", () => {
    const fields = template.html.match(/\$\{([^}]+)\}/g) ?? [];
    expect(fields).toEqual(["${payload}"]);
  });

  it("follows the platform submit and instruction conventions", () => {
    expect(template.html).toContain('task: "submit"');
    expect(template.html).toContain("task-instructions");
    expect(template.html).toContain("[v-cloak]");
    expect(template.html).not.toContain("—");
    expect(template.html).not.toContain("`");
  });
});

describe("payload injection round trip", () => {
  it("survives quotes, newlines, backslashes and unicode in survey data", () => {
    const data = buildSurveyData({
      question: 'Rate "quality"\nof this C:\\path item \u{1F600}',
      choices: ['opt "A"', "opt\nB"],
      context: "line1\nline2",
    });
    expect(evaluateInjectedLiteral(data.payload)).toEqual({
      question: 'Rate "quality"\nof this C:\\path item \u{1F600}',
      choices: ['opt "A"', "opt\nB"],
      context: "line1\nline2",
    });
  });

  it("survives quotes, newlines and mixed value types in label rows", () => {
    const rows = buildLabelRows({
      items: [{ text: 'she said "hi"', score: 3, ok: true }],
      instructions: "Check the\ntext",
      choices: ["good", "bad"],
    });
    expect(rows).toHaveLength(1);
    expect(evaluateInjectedLiteral(rows[0].payload)).toEqual({
      instructions: "Check the\ntext",
      choices: ["good", "bad"],
      item: { text: 'she said "hi"', score: 3, ok: true },
    });
  });

  it("never lets agent text close the template's script element", () => {
    const hostile = "</script><img src=x onerror=alert(1)><!--";
    const survey = buildSurveyData({ question: hostile, context: hostile });
    const [labelRow] = buildLabelRows({
      items: [{ text: hostile }],
      instructions: hostile,
    });

    for (const payload of [survey.payload, labelRow.payload])
      expect(platformEscape(payload)).not.toContain("<");
    expect(evaluateInjectedLiteral(survey.payload)).toMatchObject({
      question: hostile,
      context: hostile,
    });
    expect(evaluateInjectedLiteral(labelRow.payload)).toMatchObject({
      instructions: hostile,
      item: { text: hostile },
    });
  });
});
