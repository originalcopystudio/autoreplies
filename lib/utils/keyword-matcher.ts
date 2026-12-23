/**
 * Keyword Matcher
 *
 * Matches comment text against a set of keywords with support for:
 * - Case-insensitive matching
 * - Whole-word or partial matching
 * - Multi-keyword OR logic (any match = true)
 * - Emoji and special character stripping
 * - Spacing differences: "NO CAMERA", "no-camera" and "N O C A M E R A" all
 *   match the keyword "NOCAMERA", and "moreinfo" matches "more info"
 * - Small misspellings of longer keywords in short comments ("Nomoderm" for
 *   NOMODEM); see matchesMisspelling for the limits
 *
 * Unicode note: the original implementation used ASCII `\w` and `\b`, which
 * treat every Cyrillic / CJK / accented letter as a "special character" and a
 * non-word char. That silently deleted all non-Latin comment text before
 * matching, so a Russian keyword like "Клод" could never match. Everything
 * here uses Unicode property escapes (`\p{L}` letters, `\p{N}` numbers) with the
 * `u` flag so non-Latin scripts work.
 */

export interface KeywordMatchResult {
  matched: boolean;
  matchedKeyword: string | null;
}

/**
 * Strip emojis and special characters from text, keeping only
 * letters (any script), numbers, and whitespace.
 */
export function stripSpecialCharacters(text: string): string {
  return text
    .replace(
      /[\u{1F600}-\u{1F64F}\u{1F300}-\u{1F5FF}\u{1F680}-\u{1F6FF}\u{1F1E0}-\u{1F1FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{200D}\u{20E3}]/gu,
      ""
    )
    // Keep letters (any script) and numbers; turn everything else into a space.
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Whole-word pattern for a cleaned keyword that ignores where the spaces fall.
 * People split one-word keywords ("no camera" for NOCAMERA) or join two-word
 * ones. The first and last letters must still sit on word edges, so "piano camera"
 * does not match.
 */
function spacingTolerantPattern(cleanedKeyword: string): RegExp {
  // Only letters and numbers survive cleaning, so nothing needs escaping.
  const letters = Array.from(cleanedKeyword.replace(/\s+/g, ""));
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${letters.join("\\s*")}(?![\\p{L}\\p{N}])`,
    "iu"
  );
}

/** Longest comment, in words, that is checked for misspellings. */
const MAX_WORDS_FOR_TYPOS = 4;

/** Wrong letters allowed. Short keywords stay strict: "sleep" is not SLEEPY. */
function allowedTypos(keywordLength: number): number {
  if (keywordLength < 7) return 0;
  return keywordLength < 10 ? 1 : 2;
}

/** Edit distance where swapping two neighbouring letters counts as one edit. */
function editDistance(a: string[], b: string[]): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * Whether a short comment contains a near miss of the keyword. Long comments
 * are conversation rather than someone typing the keyword, so they are skipped.
 * Neighbouring words are also tried joined ("no moderm"), but then the first
 * letter must be right, so "on camera" is not read as NOCAMERA.
 */
function matchesMisspelling(cleanedText: string, cleanedKeyword: string): boolean {
  const keyword = Array.from(cleanedKeyword.replace(/\s+/g, ""));
  const limit = allowedTypos(keyword.length);
  const words = cleanedText.split(" ");
  if (limit === 0 || words.length > MAX_WORDS_FOR_TYPOS) return false;

  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= words.length; end++) {
      const candidate = Array.from(words.slice(start, end).join(""));
      if (Math.abs(candidate.length - keyword.length) > limit) continue;
      if (end - start > 1 && candidate[0] !== keyword[0]) continue;
      if (editDistance(candidate, keyword) <= limit) return true;
    }
  }
  return false;
}

/**
 * Check if a comment text matches any of the given keywords.
 *
 * @param commentText - The raw comment text to check
 * @param keywords - Array of keywords to match against
 * @param wholeWordMatch - If true, keyword must be a standalone word.
 *                         If false, partial matches are allowed (e.g. "linking" matches "link")
 * @returns Match result with the first matched keyword (if any)
 */
export function matchKeywords(
  commentText: string,
  keywords: string[],
  wholeWordMatch: boolean = true
): KeywordMatchResult {
  if (!commentText || keywords.length === 0) {
    return { matched: false, matchedKeyword: null };
  }

  const cleanedText = stripSpecialCharacters(commentText).toLowerCase();

  if (!cleanedText) {
    return { matched: false, matchedKeyword: null };
  }

  for (const keyword of keywords) {
    const cleanedKeyword = stripSpecialCharacters(keyword).toLowerCase();

    if (!cleanedKeyword) continue;

    if (wholeWordMatch) {
      const escapedKeyword = cleanedKeyword.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );
      // Unicode-aware "whole word": the keyword must not be flanked by another
      // letter or number. Lookarounds replace ASCII `\b`, which never fires
      // between two non-Latin characters.
      const regex = new RegExp(
        `(?<![\\p{L}\\p{N}])${escapedKeyword}(?![\\p{L}\\p{N}])`,
        "iu"
      );
      if (regex.test(cleanedText)) {
        return { matched: true, matchedKeyword: keyword };
      }
    } else {
      if (cleanedText.includes(cleanedKeyword)) {
        return { matched: true, matchedKeyword: keyword };
      }
    }
  }

  // Nothing matched as written: try again ignoring spacing. This runs second so
  // an exact keyword always wins when a campaign has several.
  for (const keyword of keywords) {
    const cleanedKeyword = stripSpecialCharacters(keyword).toLowerCase();
    if (!cleanedKeyword) continue;
    if (spacingTolerantPattern(cleanedKeyword).test(cleanedText)) {
      return { matched: true, matchedKeyword: keyword };
    }
  }

  // Last resort: a small misspelling.
  for (const keyword of keywords) {
    const cleanedKeyword = stripSpecialCharacters(keyword).toLowerCase();
    if (!cleanedKeyword) continue;
    if (matchesMisspelling(cleanedText, cleanedKeyword)) {
      return { matched: true, matchedKeyword: keyword };
    }
  }

  return { matched: false, matchedKeyword: null };
}
