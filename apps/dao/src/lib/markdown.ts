// Markdown to safe HTML. Descriptions are written by anyone who pays the fee,
// so the output is sanitized and every link opens in a new tab.

import DOMPurify from "dompurify";
import { marked } from "marked";

const IPFS_SCHEME = "ipfs://";

/** Images and links may point at stored content by its ID. */
const resolveStoredContent = (html: string, gatewayUrl: string) =>
  html.replaceAll(`"${IPFS_SCHEME}`, `"${gatewayUrl}`);

DOMPurify.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("target", "_blank");
    node.setAttribute("rel", "noopener noreferrer");
  }
  if (node.tagName === "IMG") {
    node.setAttribute("loading", "lazy");
  }
});

export const renderMarkdown = (markdown: string, gatewayUrl: string) =>
  DOMPurify.sanitize(
    resolveStoredContent(
      marked.parse(markdown, { async: false, gfm: true }) as string,
      gatewayUrl,
    ),
    { USE_PROFILES: { html: true } },
  );

export const countWords = (text: string) =>
  text.trim() === "" ? 0 : text.trim().split(/\s+/).length;
