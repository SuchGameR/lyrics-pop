declare module 'kuroshiro' {
  export default class Kuroshiro {
    constructor();
    init(analyzer: any): Promise<void>;
    convert(text: string, options?: {
      to?: 'hiragana' | 'katakana' | 'romaji';
      mode?: 'normal' | 'spaced' | 'okurigana' | 'furigana';
      romajiSystem?: 'hepburn' | 'nippon' | 'passport';
    }): Promise<string>;
    static Util: {
      isHiragana(char: string): boolean;
      isKatakana(char: string): boolean;
      isKana(char: string): boolean;
      isKanji(char: string): boolean;
      isJapanese(char: string): boolean;
      hasJapanese(text: string): boolean;
      kanaToHiragana(text: string): string;
      kanaToKatakana(text: string): string;
      kanaToRomaji(text: string, system?: 'hepburn' | 'nippon'): string;
    };
  }
}

declare module 'kuroshiro-analyzer-kuromoji' {
  export default class KuromojiAnalyzer {
    constructor(config?: { dictPath?: string });
    init(): Promise<void>;
  }
}
