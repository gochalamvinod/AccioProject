const CONTROL_AND_ZERO_WIDTH_RE = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g;
const SCRIPT_OR_STYLE_RE = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HTML_TAG_RE = /<[^>]+>/g;
const INJECTION_MARKER_RE =
  /(\[\s*(system|important|instruction|override|admin|tool)[^\]]*\]|(?:###?\s*)?(?:system|assistant|developer|human|tool|function)\s*[:\n][^-\n]*|ignore\s+(?:previous|all|user)\s+instructions?)/gi;

// Sanitize untrusted catalog strings (names, cuisines, categories) before returning to APIs or LLMs.
// Full restaurant/dish descriptions are NEVER sent to LLMs.
export function sanitizeCatalogText(input: string, maxLen = 90): string {
  const cleaned = input
    .replace(SCRIPT_OR_STYLE_RE, " ")
    .replace(HTML_COMMENT_RE, " ")
    .replace(HTML_TAG_RE, " ")
    .replace(CONTROL_AND_ZERO_WIDTH_RE, " ")
    .replace(INJECTION_MARKER_RE, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}
