/**
 * dictionary.ts - Wikipedia-based dictionary module
 *
 * Searches Wikipedia for words that match given vowel patterns.
 * Uses the Wikipedia API for real-time search.
 */
import * as wanakana from 'wanakana';
import { extractVowels, kanaToRomaji, isKuroshiroReady } from './romaji';

/** Dictionary entry */
export interface DictEntry {
  /** The word/title */
  word: string;
  /** Romaji reading (if available) */
  romaji: string;
  /** Vowel pattern */
  vowels: string;
}

/** Cache for API results */
const searchCache = new Map<string, DictEntry[]>();

/** Built-in rhyme word database */
const BUILT_IN_WORDS: string[] = [
  'さくら', 'そら', 'うみ', 'かぜ', 'はな', 'ゆめ', 'ほし', 'ひかり',
  'やま', 'かわ', 'まち', 'もり', 'あさ', 'いま', 'なみだ', 'ことば',
  'ちから', 'すがた', 'かたち', 'からだ', 'わたし', 'あなた', 'みんな',
  'きずな', 'とびら', 'うたかた', 'しずく',
  'ひとり', 'こころ', 'つき', 'あき', 'ゆき', 'あめ', 'こえ',
  'ゆうき', 'きせき', 'やさしい', 'かなしい', 'うれしい', 'たのしい',
  'つよい', 'よわい', 'あたらしい', 'ふるい', 'うつくしい',
  'きもち', 'ひびき', 'いのち', 'みち', 'おもい',
  'みらい', 'せかい', 'じゆう', 'きぼう', 'うんめい',
  'やくそく', 'えいえん', 'さいご', 'はじまり', 'おわり',
  'たたかう', 'うたう', 'わらう', 'あるく', 'はしる',
  'とぶ', 'おどる', 'さけぶ', 'ねむる', 'めざめる',
  'おもいで', 'けしき', 'ともだち', 'かぞく',
  'き記憶', 'しあわせ', 'さびしさ', 'あたたかさ',
  'まほう', 'たいよう', 'にじ', 'くも', 'つばさ',
  'ともしび', 'かがやき', 'ささやき', 'ときめき',
  'さよなら', 'ありがとう', 'おはよう', 'おやすみ',
  'がんばる', 'つづける', 'しんじる', 'まもる', 'つたえる',
  'ふりむく', 'みあげる', 'かけだす', 'ちかづく', 'あゆむ',
  'ふれあう', 'よりそう', 'つながる', 'ひろがる', 'かがやく',
  'ひとつ', 'ふたつ', 'みっつ', 'じかん', 'ばしょ',
  'こたえ', 'なぞ', 'かぎ', 'とびら', 'まど',
  'あした', 'きのう', 'きょう', 'あさって', 'むかし',
  'はるか', 'ずっと', 'いつか', 'いつも', 'ときどき',
  'プライド', 'ストーリー', 'メロディー', 'リズム', 'ハーモニー',
  'ステージ', 'スポットライト', 'マイク', 'ギター', 'ドラム',
  'ビート', 'フロウ', 'ライム', 'バース', 'フック'
];

/** Pre-computed built-in entries */
let builtInEntries: DictEntry[] | null = null;

function getBuiltInEntries(): DictEntry[] {
  if (builtInEntries) return builtInEntries;

  builtInEntries = BUILT_IN_WORDS.map(word => {
    // Built-in words are pure kana, safe to convert directly via wanakana
    const romaji = kanaToRomaji(word);
    return {
      word,
      romaji,
      vowels: extractVowels(romaji)
    };
  });

  return builtInEntries;
}

/**
 * Helper: Convert any word (with potential Kanji) to its vowels
 * Uses Kuroshiro to convert Kanji to Kana first if initialized.
 */
async function convertWordToVowels(word: string): Promise<{ romaji: string, vowels: string }> {
  let kana = word;
  if (isKuroshiroReady()) {
    try {
      const res = await wanakana.toHiragana(word);
      kana = res;
    } catch {
      kana = wanakana.toHiragana(word);
    }
  } else {
    kana = wanakana.toHiragana(word);
  }

  const romaji = wanakana.toRomaji(kana);
  return {
    romaji,
    vowels: extractVowels(romaji)
  };
}

/**
 * Search for words that rhyme with a given vowel pattern.
 */
export async function searchRhymingWords(
  vowelPattern: string,
  limit: number = 20
): Promise<DictEntry[]> {
  if (!vowelPattern || vowelPattern.length < 2) return [];

  const cacheKey = `rhyme:${vowelPattern}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey)!;
  }

  const builtIn = getBuiltInEntries();
  const matches = builtIn.filter(entry => {
    if (entry.vowels.length < vowelPattern.length) return false;
    const ending = entry.vowels.slice(-vowelPattern.length);
    return ending === vowelPattern;
  });

  matches.sort((a, b) => a.word.length - b.word.length);
  const result = matches.slice(0, limit);
  searchCache.set(cacheKey, result);

  return result;
}

/**
 * Search Wikipedia for words matching a query.
 */
export async function searchWikipedia(query: string, limit: number = 15): Promise<DictEntry[]> {
  if (!query || query.length < 1) return [];

  const cacheKey = `wiki:${query}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey)!;
  }

  try {
    const url = `https://ja.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=${limit}&namespace=0&format=json&origin=*`;

    const response = await fetch(url);
    if (!response.ok) throw new Error(`Wikipedia API error: ${response.status}`);

    const data = await response.json();
    const titles: string[] = data[1] || [];

    const entries: DictEntry[] = [];
    for (const title of titles) {
      // Ignore titles with punctuation or parentheses
      if (/[()（）\-_\d]/.test(title)) continue;
      const { romaji, vowels } = await convertWordToVowels(title);
      entries.push({
        word: title,
        romaji,
        vowels
      });
    }

    searchCache.set(cacheKey, entries);
    return entries;
  } catch (error) {
    console.warn('Wikipedia search failed:', error);
    return [];
  }
}
