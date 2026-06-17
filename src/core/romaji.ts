/**
 * romaji.ts - Japanese Morphological Analysis & Romaji Conversion (Tauri/Rust Backend)
 *
 * Uses Tauri Rust backend (Lindera) for high-precision Japanese
 * morphological analysis and word segmentation.
 * Performs romaji and vowel extraction in the frontend.
 */
import { invoke } from '@tauri-apps/api/core';
import * as wanakana from 'wanakana';

export interface TokenMapping {
  original: string;
  kana: string;
  romaji: string;
  vowels: string;
  isJapanese: boolean;
  pos?: string;
}

// Global initialization flag
let isInitialized = false;

/**
 * Initialize backend analysis (Lindera in Rust is ready immediately, 
 * this just marks it ready in the frontend state).
 */
export async function initKuroshiro(): Promise<void> {
  if (isInitialized) return;
  
  try {
    // Ping the backend to ensure it's responsive (optional, but good for validation)
    await invoke('analyze_text', { text: '初期化テスト' });
    isInitialized = true;
    console.log('✅ Tauri/Lindera analyzer initialized successfully');
  } catch (err) {
    console.error('❌ Failed to connect to Tauri backend analyzer', err);
    throw new Error('Dictionary load failed');
  }
}

export function isKuroshiroReady(): boolean {
  return isInitialized;
}

/** Expose a dummy for compatibility */
export function getAnalyzerInstance(): any {
  return null;
}

/**
 * Resolves long vowels in romaji by replacing hyphens with the previous vowel character.
 * e.g., "ko-ru" -> "kooru", "shi-to" -> "shiito"
 */
function resolveRomajiLongVowels(romaji: string): string {
  let result = '';
  const vowels = 'aiueo';
  for (let i = 0; i < romaji.length; i++) {
    const char = romaji[i];
    if (char === '-' || char === 'ー') {
      let prevVowel = 'o'; // fallback
      for (let j = i - 1; j >= 0; j--) {
        if (vowels.includes(romaji[j].toLowerCase())) {
          prevVowel = romaji[j];
          break;
        }
      }
      result += prevVowel;
    } else {
      result += char;
    }
  }
  return result;
}

/**
 * Clean and extract vowels from romaji
 */
export function extractVowels(romaji: string): string {
  const vowels = 'aiueo';
  return romaji
    .toLowerCase()
    .split('')
    .filter(c => vowels.includes(c))
    .join('');
}

/**
 * Transliterate Japanese Kana to Romaji (Hepburn)
 */
export function kanaToRomaji(kana: string): string {
  let romaji = wanakana.toRomaji(kana);
  return resolveRomajiLongVowels(romaji);
}

/**
 * Converts a text containing kanji into kana first, then to romaji.
 */
export async function convertKanjiToKanaThenRomaji(text: string): Promise<{ kana: string, romaji: string }> {
  try {
    const tokens = await invoke<any[]>('analyze_text', { text });
    let fullKana = '';
    
    for (const t of tokens) {
      if (t.is_japanese) {
        fullKana += wanakana.toHiragana(t.kana);
      } else {
        fullKana += t.original;
      }
    }
    
    let romaji = wanakana.toRomaji(fullKana);
    romaji = resolveRomajiLongVowels(romaji);

    return { kana: fullKana, romaji };
  } catch (err) {
    console.error('Fallback convert', err);
    return { kana: text, romaji: text };
  }
}

/**
 * Proportional redistribution of Kana to Kanji letters.
 */
function distributeKanaToLetters(original: string, kana: string): Array<{original: string, kana: string}> {
  const result: Array<{original: string, kana: string}> = [];
  const len = original.length;

  if (len <= 0) return [];
  if (len === 1 || kana.length === 1) {
    return [{ original, kana }];
  }

  for (let i = 0; i < len; i++) {
    const start = Math.floor((i / len) * kana.length);
    const end = Math.floor(((i + 1) / len) * kana.length);
    let subKana = kana.substring(start, end);

    if (!subKana && i === len - 1) {
      subKana = kana[kana.length - 1];
    } else if (!subKana) {
      subKana = kana[0];
    }

    result.push({
      original: original[i],
      kana: subKana
    });
  }

  return result;
}

/**
 * Splits morphological word tokens into individual mora-based tokens.
 */
function splitToMoraTokens(wordTokens: TokenMapping[]): TokenMapping[] {
  const moraTokens: TokenMapping[] = [];

  for (const token of wordTokens) {
    if (!token.isJapanese) {
      moraTokens.push(token);
      continue;
    }

    const orig = token.original;
    const kana = token.kana;

    if (orig.length === kana.length) {
      for (let i = 0; i < orig.length; i++) {
        let romaji = wanakana.toRomaji(kana[i]);
        if (orig[i] === 'は' && kana[i] === 'は') {
          romaji = 'wa';
        } else if (orig[i] === 'へ' && kana[i] === 'へ') {
          romaji = 'e';
        } else if (orig[i] === 'を' && kana[i] === 'を') {
          romaji = 'o';
        }
        romaji = resolveRomajiLongVowels(romaji);

        moraTokens.push({
          original: orig[i],
          kana: kana[i],
          romaji,
          vowels: extractVowels(romaji),
          isJapanese: true,
          pos: token.pos
        });
      }
    } else {
      const letterMaps = distributeKanaToLetters(orig, kana);

      for (const map of letterMaps) {
        let romaji = wanakana.toRomaji(map.kana);
        if (map.original === 'は' && map.kana === 'は') {
          romaji = 'wa';
        } else if (map.original === 'へ' && map.kana === 'へ') {
          romaji = 'e';
        } else if (map.original === 'を' && map.kana === 'を') {
          romaji = 'o';
        }
        romaji = resolveRomajiLongVowels(romaji);

        moraTokens.push({
          original: map.original,
          kana: map.kana,
          romaji,
          vowels: extractVowels(romaji),
          isJapanese: true,
          pos: token.pos
        });
      }
    }
  }

  return moraTokens;
}

/**
 * Perform morphological analysis on a line of lyrics using Rust backend.
 */
export async function analyzeLine(
  line: string,
  mode: 'word' | 'mora' | 'plain'
): Promise<TokenMapping[]> {
  const trimmed = line.trim();
  if (!trimmed) return [];

  const segments = line.split(/(\s+)/); 
  const allMappings: TokenMapping[] = [];

  for (const seg of segments) {
    if (!seg) continue;

    if (/^\s+$/.test(seg)) {
      allMappings.push({
        original: seg,
        kana: seg,
        romaji: seg,
        vowels: '',
        isJapanese: false
      });
      continue;
    }

    try {
      const tokens = await invoke<any[]>('analyze_text', { text: seg });
      const mappings: TokenMapping[] = [];

      for (const t of tokens) {
        const original = t.original;
        const isJapanese = wanakana.isJapanese(original) || t.is_japanese;
        let kana = t.kana;
        let romaji = '';

        if (isJapanese) {
          kana = wanakana.toHiragana(kana);
          if (original === 'は' && kana === 'は') {
            romaji = 'wa';
          } else if (original === 'へ' && kana === 'へ') {
            romaji = 'e';
          } else if (original === 'を' && kana === 'を') {
            romaji = 'o';
          } else {
            romaji = wanakana.toRomaji(kana);
          }
          romaji = resolveRomajiLongVowels(romaji);
        } else {
          kana = original;
          romaji = original;
        }

        mappings.push({
          original,
          kana,
          romaji,
          vowels: isJapanese ? extractVowels(romaji) : '',
          isJapanese
        });
      }

      if (mode === 'mora' || mode === 'plain') {
        allMappings.push(...splitToMoraTokens(mappings));
      } else {
        allMappings.push(...mappings);
      }

    } catch (err) {
      console.warn('Error during Tauri analyze, falling back text:', err);
      // Raw fallback
      allMappings.push({
        original: seg,
        kana: seg,
        romaji: seg,
        vowels: '',
        isJapanese: false
      });
    }
  }

  return allMappings;
}
