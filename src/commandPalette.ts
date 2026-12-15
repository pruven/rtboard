// Fuzzy filtering for the command palette.
//
// Matching is per whitespace-separated token: every token in the query must
// match the command's title (or keywords) as a subsequence. That makes
// "toggle theme", "dark", "tg theme" and "zm in" all find the intended
// command, while "zoom in" does not match "Zoom out" (there is no "i").
// Scoring prefers exact substrings, then word-boundary and contiguous
// subsequence matches, so the best command lands first and Enter runs it
// without hunting.

export type SearchableCommand = {
  title: string;
  keywords?: string;
};

const wordStart = (text: string, i: number) =>
  i === 0 || /[\s\-:(/]/.test(text[i - 1]);

/** Score one token against one lowercased text, or null when it cannot match. */
function tokenScore(token: string, text: string): number | null {
  if (!token || !text) return null;
  if (text === token) return 1000;
  const at = text.indexOf(token);
  if (at === 0) return 800 - Math.min(text.length - token.length, 100);
  if (at > 0) return 600 + (wordStart(text, at) ? 60 : 0) - Math.min(at, 100);
  // Subsequence: walk the text once, rewarding word starts and runs of
  // consecutive characters, and penalising the gaps inside the span.
  let ti = 0;
  let score = 0;
  let spanStart = -1;
  let spanEnd = -1;
  let prevMatched = false;
  for (let i = 0; i < text.length && ti < token.length; i++) {
    if (text[i] !== token[ti]) {
      prevMatched = false;
      continue;
    }
    if (spanStart === -1) spanStart = i;
    spanEnd = i;
    score += 10;
    if (wordStart(text, i)) score += 15;
    if (prevMatched) score += 10;
    prevMatched = true;
    ti++;
  }
  if (ti < token.length) return null;
  const gaps = spanEnd - spanStart + 1 - token.length;
  return Math.max(1, score - gaps * 2);
}

/**
 * Score a query against a command. Returns null when any token fails to
 * match the title or keywords. An empty query scores every command 0, so
 * the palette shows the full list in its original order.
 */
export function scoreCommand<T extends SearchableCommand>(
  query: string,
  command: T,
): number | null {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return 0;
  const title = command.title.toLowerCase();
  const keywords = (command.keywords || "").toLowerCase();
  let total = 0;
  for (const token of tokens) {
    const inTitle = tokenScore(token, title);
    const inKeywords = keywords ? tokenScore(token, keywords) : null;
    if (inTitle === null && inKeywords === null) return null;
    // A keyword hit is a weaker signal than the same hit in the title, but
    // still outranks a scattered subsequence match in the title.
    const keywordScore = inKeywords === null ? null : inKeywords * 0.45;
    total += Math.max(inTitle ?? -1, keywordScore ?? -1);
  }
  // Slight preference for shorter titles among equally strong matches.
  return total - Math.min(title.length, 100) * 0.01;
}

/** Commands matching `query`, best first. Ties keep the original order. */
export function filterCommands<T extends SearchableCommand>(
  commands: readonly T[],
  query: string,
): T[] {
  if (!query.trim()) return [...commands];
  return commands
    .map((command, index) => ({
      command,
      index,
      score: scoreCommand(query, command),
    }))
    .filter(
      (entry): entry is { command: T; index: number; score: number } =>
        entry.score !== null,
    )
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.command);
}
