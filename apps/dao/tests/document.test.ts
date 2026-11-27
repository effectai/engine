import { afterEach, describe, expect, it, vi } from "vitest";

import { type AppConfig, parseAppConfig } from "../src/config";
import {
  isWebUrl,
  parseDocument,
  type ProposalDocument,
  resolveContentUrl,
  serializeDocument,
  toContentLink,
  uploadContent,
} from "../src/lib/dao/document";

const getConfig = (): AppConfig => {
  const result = parseAppConfig({
    VITE_DAO_CLUSTER: "devnet",
    VITE_DAO_RPC_URL: "https://api.devnet.solana.com",
    VITE_DAO_GOVERNANCE_PROGRAM: "GovER5Lthms3bLBqWub97yVrMmEogzX7xNjdXpPPCVZw",
    VITE_DAO_STAKE_VOTER_PROGRAM: "CpQnhEjkJN4Fosun6cF2LepWo79Gv65VoTBqWgaD5XA5",
    VITE_DAO_STAKING_PROGRAM: "GZbiSokbU4D18nkp3f9k2cwKFgc5oTBhoZBa5v9138qc",
    VITE_DAO_REALM: "2Yva2KwjKVdgofDaVBiYBnTMbDcYGhynSA4ooNV7nxUZ",
    VITE_DAO_GOVERNING_TOKEN_MINT: "Hu9EHn7JemvffY6XZSwgxqmLD92bkzNsnWJxkMLTVobK",
  });
  if (!result.ok) throw new Error(result.problems.join(" "));
  return result.config;
};

const DOCUMENT: ProposalDocument = {
  summary: "Pay a contributor.",
  discussionUrl: "https://discord.com/invite/effectnetwork",
  description: "## Summary\nSend 1,500 EFFECT.",
  offChain: { executor: "The core team", outcome: "A report is published." },
};

afterEach(() => vi.unstubAllGlobals());

describe("proposal document", () => {
  it("reads back what it wrote", () => {
    expect(parseDocument(serializeDocument(DOCUMENT))).toEqual(DOCUMENT);
    expect(parseDocument(serializeDocument({ ...DOCUMENT, offChain: null })).offChain).toBeNull();
  });

  it("shows plain markdown as the description", () => {
    expect(parseDocument("# A proposal\nWritten by hand.")).toEqual({
      summary: "",
      discussionUrl: "",
      description: "# A proposal\nWritten by hand.",
      offChain: null,
    });
  });

  it("shows JSON in another format as the description", () => {
    const otherJson = JSON.stringify({ summary: "Not ours" });
    expect(parseDocument(otherJson).description).toBe(otherJson);
    expect(parseDocument(otherJson).summary).toBe("");
  });

  it("ignores fields of the wrong kind", () => {
    const stored = JSON.stringify({ format: "effect-dao-proposal/1", summary: 5, description: "Text" });
    expect(parseDocument(stored)).toEqual({
      summary: "",
      discussionUrl: "",
      description: "Text",
      offChain: null,
    });
  });
});

describe("description links", () => {
  it("only follows http and https links", () => {
    expect(isWebUrl("https://effect.ai/a.md")).toBe(true);
    expect(isWebUrl("http://localhost:5183/a.json")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("not a link")).toBe(false);
  });

  it("reads a content ID through the configured gateway", () => {
    const config = getConfig();
    expect(toContentLink("QmExample")).toBe("ipfs://QmExample");
    expect(resolveContentUrl("ipfs://QmExample", config)).toBe("https://ipfs.effect.ai/ipfs/QmExample");
    expect(resolveContentUrl(" https://effect.ai/a.md ", config)).toBe("https://effect.ai/a.md");
    expect(resolveContentUrl("javascript:alert(1)", config)).toBeNull();
  });
});

describe("storing a file", () => {
  it("posts the file in a field named path and returns the content ID", async () => {
    const fetchMock = vi.fn(async () => new Response('{"Name":"proposal.json","Hash":"QmStored","Size":"12"}\n'));
    vi.stubGlobal("fetch", fetchMock);

    const contentId = await uploadContent(getConfig(), new Blob(["{}"]), "proposal.json");

    expect(contentId).toBe("QmStored");
    const [url, request] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ipfs.effect.ai/api/v0/add?pin=true");
    expect(request.method).toBe("POST");
    expect((request.body as FormData).get("path")).toBeInstanceOf(Blob);
  });

  it("takes the last line when the service answers one line per file", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('{"Hash":"QmFolder"}\n{"Hash":"QmFile"}\n')));
    expect(await uploadContent(getConfig(), new Blob(["{}"]), "proposal.json")).toBe("QmFile");
  });

  it("fails when the service refuses or returns no content ID", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    await expect(uploadContent(getConfig(), new Blob(["{}"]), "proposal.json")).rejects.toThrow(
      "The storage service answered 500.",
    );
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    await expect(uploadContent(getConfig(), new Blob(["{}"]), "proposal.json")).rejects.toThrow(
      "The storage service did not return a content ID.",
    );
  });
});
