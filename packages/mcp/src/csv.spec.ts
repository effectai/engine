import { describe, expect, it } from "vitest";
import { rowsToCsv } from "./csv.js";

describe("rowsToCsv", () => {
  it("serializes rows with a quoted header union", () => {
    const csv = rowsToCsv([
      { product: "Mug", price: 4.5 },
      { product: "Chair", color: "red" },
    ]);
    expect(csv.split("\n")).toEqual([
      '"product","price","color"',
      '"Mug","4.5",""',
      '"Chair","","red"',
    ]);
  });

  it("escapes quotes, commas and newlines inside cells", () => {
    const csv = rowsToCsv([{ text: 'say "hi", twice\nplease' }]);
    expect(csv).toBe('"text"\n"say ""hi"", twice\nplease"');
  });

  it("keeps booleans and preserves empty strings", () => {
    const csv = rowsToCsv([{ flag: false, note: "" }]);
    expect(csv.split("\n")[1]).toBe('"false",""');
  });

  it("rejects an empty row list", () => {
    expect(() => rowsToCsv([])).toThrow();
  });
});
