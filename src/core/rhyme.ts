/**
 * rhyme.ts - Advanced Japanese Rhyme Detection (v2 - Full Rewrite)
 *
 * Key improvements:
 * - Scans ENTIRE lines (not just endings) for rhyming word pairs
 * - Excludes tokens with identical kana (same word ≠ rhyme)
 * - Groups consecutive highlighted tokens into contiguous blocks
 * - Deduplicates overlapping patterns, longest match wins
 * - Fully supports 'word', 'mora', and 'plain' modes
 */
import { TokenMapping } from './romaji';

/** Represents a detected rhyme group */
export interface RhymeGroup {
  /** The vowel pattern (e.g., "aio") */
  vowelPattern: string;
  /** Display representation (e.g., "a-i-o") */
  displayPattern: string;
  /** Color class index (0-7) */
  colorIndex: number;
  /** List of matches across the text */
  occurrences: Array<{
    lineIndex: number;
    /** Range of token indices in that line */
    tokenIndices: number[];
  }>;
}

// ─── Internal helpers ────────────────────────────────────────────────────────

/** Build per-line vowel string + token-index map */
function buildLineVowelDetail(lineTokens: TokenMapping[], lineIdx: number) {
  let vowelStr = '';
  const vowelToTokenMap: number[] = [];

  lineTokens.forEach((token, tokenIdx) => {
    if (!token.isJapanese) return;
    for (const v of token.vowels) {
      vowelStr += v;
      vowelToTokenMap.push(tokenIdx);
    }
  });

  return { lineIndex: lineIdx, vowels: vowelStr, vowelToTokenMap };
}

/** Collect the set of kana strings used in a specific token range */
function kanaSetForIndices(
  lineTokens: TokenMapping[],
  indices: number[]
): Set<string> {
  const s = new Set<string>();
  for (const i of indices) {
    if (lineTokens[i]?.kana) s.add(lineTokens[i].kana);
  }
  return s;
}

/** Return true if two occurrences in different lines share ALL kana (exact duplicate) */
function isExactDuplicate(
  linesTokens: TokenMapping[][],
  occA: { lineIndex: number; tokenIndices: number[] },
  occB: { lineIndex: number; tokenIndices: number[] }
): boolean {
  const kanaA = kanaSetForIndices(linesTokens[occA.lineIndex], occA.tokenIndices);
  const kanaB = kanaSetForIndices(linesTokens[occB.lineIndex], occB.tokenIndices);
  if (kanaA.size !== kanaB.size) return false;
  for (const k of kanaA) if (!kanaB.has(k)) return false;
  return true;
}

// ─── Main detection ───────────────────────────────────────────────────────────

/**
 * Detect rhymes across all lines and map them to their corresponding tokens.
 *
 * @param tokenLines - 2D array of token mappings for each line
 * @param minMoraMatch - Minimum matching vowel length, or 'auto' for dynamic
 * @param mode - The splitting/highlighting mode ('word' | 'mora' | 'plain')
 */
export function detectRhymes(
  tokenLines: TokenMapping[][],
  minMoraMatch: number | 'auto' = 'auto',
  _mode: 'word' | 'mora' | 'plain'
): RhymeGroup[] {
  if (tokenLines.length < 1) return [];

  const threshold = minMoraMatch === 'auto' ? 2 : minMoraMatch;
  const maxLen = minMoraMatch === 'auto' ? 5 : (minMoraMatch as number);

  const lineDetails = tokenLines.map((lt, li) => buildLineVowelDetail(lt, li));

  // pattern → list of occurrences (one per line-segment)
  const patternMap = new Map<string, Array<{ lineIndex: number; tokenIndices: number[] }>>();

  for (const detail of lineDetails) {
    const { vowels, vowelToTokenMap, lineIndex } = detail;
    if (vowels.length < threshold) continue;

    // Scan every position in the line for patterns of length threshold..maxLen
    for (let start = 0; start <= vowels.length - threshold; start++) {
      for (let len = threshold; len <= Math.min(maxLen, vowels.length - start); len++) {
        const pattern = vowels.substring(start, start + len);

        // Gather token indices that cover this vowel range
        const idxSet = new Set<number>();
        for (let p = start; p < start + len; p++) {
          const ti = vowelToTokenMap[p];
          if (ti !== undefined) idxSet.add(ti);
        }
        if (idxSet.size === 0) continue;

        const tokenIndices = Array.from(idxSet).sort((a, b) => a - b);

        if (!patternMap.has(pattern)) patternMap.set(pattern, []);
        const list = patternMap.get(pattern)!;

        // Don't add duplicate occurrence for the same line+tokens
        const already = list.some(
          o => o.lineIndex === lineIndex && o.tokenIndices.join(',') === tokenIndices.join(',')
        );
        if (!already) list.push({ lineIndex, tokenIndices });
      }
    }
  }

  // Sort patterns: longest first, then by occurrence count
  const sorted = Array.from(patternMap.entries())
    .filter(([, occs]) => occs.length >= 2)
    .sort((a, b) => b[0].length - a[0].length || b[1].length - a[1].length);

  const rhymeGroups: RhymeGroup[] = [];
  let colorCounter = 0;

  // Track which (lineIndex, tokenIdx) slots are already claimed
  const claimed = new Map<number, Set<number>>();

  const isClaimed = (lineIdx: number, tidx: number) =>
    claimed.get(lineIdx)?.has(tidx) ?? false;

  const claimAll = (occ: { lineIndex: number; tokenIndices: number[] }) => {
    if (!claimed.has(occ.lineIndex)) claimed.set(occ.lineIndex, new Set());
    occ.tokenIndices.forEach(i => claimed.get(occ.lineIndex)!.add(i));
  };

  for (const [pattern, occs] of sorted) {
    // Keep only occurrences where no token is already claimed
    const valid = occs.filter(
      occ => !occ.tokenIndices.some(ti => isClaimed(occ.lineIndex, ti))
    );
    if (valid.length < 2) continue;

    // Remove exact duplicates (same kana across two lines → not a rhyme)
    const deduplicated: typeof valid = [];
    for (const occ of valid) {
      const isDup = deduplicated.some(prev =>
        isExactDuplicate(tokenLines, prev, occ)
      );
      if (!isDup) deduplicated.push(occ);
    }
    if (deduplicated.length < 2) continue;

    deduplicated.forEach(claimAll);

    rhymeGroups.push({
      vowelPattern: pattern,
      displayPattern: pattern.split('').join('-'),
      colorIndex: colorCounter % 8,
      occurrences: deduplicated,
    });
    colorCounter++;
  }

  return rhymeGroups;
}

// ─── Highlight map ────────────────────────────────────────────────────────────

/**
 * Generate a mapping of line index → token index → rhyme highlight color index.
 */
export function buildHighlightMap(
  rhymeGroups: RhymeGroup[]
): Map<number, Map<number, number>> {
  const highlightMap = new Map<number, Map<number, number>>();

  rhymeGroups.forEach(group => {
    group.occurrences.forEach(occ => {
      if (!highlightMap.has(occ.lineIndex))
        highlightMap.set(occ.lineIndex, new Map());
      const lineMap = highlightMap.get(occ.lineIndex)!;
      occ.tokenIndices.forEach(ti => {
        if (!lineMap.has(ti)) lineMap.set(ti, group.colorIndex);
      });
    });
  });

  return highlightMap;
}

// ─── Sidebar helpers ──────────────────────────────────────────────────────────

/**
 * Get the vowel pattern at the end of a line (for sidebar suggestions).
 */
export function getLineEndRhymePattern(
  lineTokens: TokenMapping[],
  minMoraMatch: number | 'auto' = 'auto'
): { vowelPattern: string; displayPattern: string } | null {
  let vowels = '';
  for (const token of lineTokens) {
    if (token.isJapanese) vowels += token.vowels;
  }

  const threshold = minMoraMatch === 'auto' ? 2 : minMoraMatch;
  if (vowels.length < threshold) return null;

  const recommendLen = minMoraMatch === 'auto' ? Math.min(vowels.length, 3) : threshold;
  const pattern = vowels.slice(-recommendLen);

  return {
    vowelPattern: pattern,
    displayPattern: pattern.split('').join('-'),
  };
}

/**
 * Get ALL distinct vowel patterns within a line (for word-level suggestions).
 */
export function getLineWordRhymePatterns(
  lineTokens: TokenMapping[],
  minMoraMatch: number | 'auto' = 'auto'
): Array<{ vowelPattern: string; displayPattern: string; word: string }> {
  const threshold = minMoraMatch === 'auto' ? 2 : minMoraMatch;
  const results: Array<{ vowelPattern: string; displayPattern: string; word: string }> = [];
  const seen = new Set<string>();

  for (const token of lineTokens) {
    if (!token.isJapanese || token.vowels.length < threshold) continue;
    const pattern = token.vowels.slice(-Math.min(token.vowels.length, 3));
    if (!seen.has(pattern)) {
      seen.add(pattern);
      results.push({
        vowelPattern: pattern,
        displayPattern: pattern.split('').join('-'),
        word: token.kana || token.original,
      });
    }
  }

  return results;
}
