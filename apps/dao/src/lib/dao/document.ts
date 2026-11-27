// The text of a proposal. The chain stores a title and one link. Everything
// else a voter reads (summary, description, discussion link) lives in one
// document, stored by content ID so it cannot change after people vote.

import type { AppConfig } from "../../config";

export type ProposalDocument = {
  /** One line for lists. */
  summary: string;
  /** Where stakers talk about the proposal. */
  discussionUrl: string;
  /** Markdown. */
  description: string;
  /** For a proposal without actions: who carries it out, and what happens. */
  offChain: { executor: string; outcome: string } | null;
};

const DOCUMENT_FORMAT = "effect-dao-proposal/1";
const IPFS_SCHEME = "ipfs://";
const FETCH_TIMEOUT_MILLISECONDS = 15_000;
/** Larger documents are not rendered. A description is text, not a download. */
const MAX_DOCUMENT_BYTES = 1_000_000;

export const emptyDocument = (): ProposalDocument => ({
  summary: "",
  discussionUrl: "",
  description: "",
  offChain: null,
});

export const serializeDocument = (document: ProposalDocument) =>
  JSON.stringify({ format: DOCUMENT_FORMAT, ...document }, null, 2);

const readText = (value: unknown) => (typeof value === "string" ? value : "");

/**
 * Reads a stored document. Text that is not in the app's format is shown as
 * the description, so a proposal created with the command line and a plain
 * markdown link still reads well.
 */
export const parseDocument = (text: string): ProposalDocument => {
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as { format?: unknown }).format === DOCUMENT_FORMAT
    ) {
      const fields = parsed as Record<string, unknown>;
      const offChain = fields.offChain as Record<string, unknown> | null | undefined;
      return {
        summary: readText(fields.summary),
        discussionUrl: readText(fields.discussionUrl),
        description: readText(fields.description),
        offChain: offChain
          ? { executor: readText(offChain.executor), outcome: readText(offChain.outcome) }
          : null,
      };
    }
  } catch {
    // Not JSON, so plain text.
  }
  return { ...emptyDocument(), description: text };
};

/** Only http and https links are followed or shown as links. */
export const isWebUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

/** The URL a description link can be read at, or null if it is not a link. */
export const resolveContentUrl = (link: string, config: AppConfig) => {
  const trimmedLink = link.trim();
  if (trimmedLink.startsWith(IPFS_SCHEME)) {
    return `${config.description.gatewayUrl}${trimmedLink.slice(IPFS_SCHEME.length)}`;
  }
  return isWebUrl(trimmedLink) ? trimmedLink : null;
};

export const toContentLink = (contentId: string) => `${IPFS_SCHEME}${contentId}`;

/**
 * Stores a file and returns its content ID. The service answers one JSON
 * object per stored file, and the last line is the file itself.
 */
export const uploadContent = async (
  config: AppConfig,
  content: Blob,
  fileName: string,
): Promise<string> => {
  const form = new FormData();
  // The field name the team uses with curl. The service accepts any name.
  form.append("path", content, fileName);
  const response = await fetch(config.description.uploadUrl, {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    throw new Error(`The storage service answered ${response.status}.`);
  }
  const lines = (await response.text()).trim().split("\n");
  const stored: unknown = JSON.parse(lines[lines.length - 1] ?? "null");
  const contentId = (stored as { Hash?: unknown } | null)?.Hash;
  if (typeof contentId !== "string" || contentId === "") {
    throw new Error("The storage service did not return a content ID.");
  }
  return contentId;
};

export const uploadDocument = async (config: AppConfig, document: ProposalDocument) =>
  toContentLink(
    await uploadContent(
      config,
      new Blob([serializeDocument(document)], { type: "application/json" }),
      "proposal.json",
    ),
  );

export const fetchDocument = async (
  config: AppConfig,
  descriptionLink: string,
): Promise<ProposalDocument> => {
  const url = resolveContentUrl(descriptionLink, config);
  if (!url) throw new Error("The description link is not a web or IPFS link.");
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MILLISECONDS),
  });
  if (!response.ok) throw new Error(`The description answered ${response.status}.`);
  const text = await response.text();
  if (text.length > MAX_DOCUMENT_BYTES) {
    throw new Error("The description is too large to show.");
  }
  return parseDocument(text);
};
