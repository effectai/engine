import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DEFAULT_API_URL,
  consoleUrlFor,
  loadConfig,
} from "./config.js";

describe("loadConfig", () => {
  it("needs nothing but a key, and points a keyless install at the console", () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ EFFECT_API_KEY: "  " })).toThrow(
      "https://api.effect.ai/",
    );

    const config = loadConfig({ EFFECT_API_KEY: "eff_live_test" });
    expect(config.apiUrl).toBe(DEFAULT_API_URL);
    expect(config.consoleUrl).toBe("https://api.effect.ai/");
    expect(config.maxJobCostLamports).toBeUndefined();
  });

  it("lets a self-hosted deployment override the API, and trims its slash", () => {
    const config = loadConfig({
      EFFECT_API_KEY: "eff_live_test",
      EFFECT_API_URL: "https://effect.example.com/api/",
    });
    expect(config.apiUrl).toBe("https://effect.example.com/api");
    expect(config.consoleUrl).toBe("https://effect.example.com/api/");
  });

  it("derives the console URL from the API base", () => {
    expect(consoleUrlFor(DEFAULT_API_URL)).toBe(
      "https://api.effect.ai/",
    );
  });

  it("parses the spend guard as EFFECT", () => {
    const config = loadConfig({
      EFFECT_API_KEY: "eff_live_test",
      EFFECT_MAX_JOB_COST: "12.5",
    });
    expect(config.maxJobCostLamports).toBe(12_500_000n);

    expect(() =>
      loadConfig({ EFFECT_API_KEY: "k", EFFECT_MAX_JOB_COST: "12,5" }),
    ).toThrow(ConfigError);
  });
});
