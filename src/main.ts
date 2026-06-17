/**
 * lyrics-pop - Main Application Entry Point
 *
 * Orchestrates the 3-column lyrics editor, romaji/kana displays, rhyme detection,
 * dictionary sidebar, UI layout switches, auto Wikipedia suggestion, and tooltips.
 */
import { initKuroshiro, analyzeLine, TokenMapping } from './core/romaji';
import { detectRhymes, buildHighlightMap, getLineEndRhymePattern, getLineWordRhymePatterns, RhymeGroup } from './core/rhyme';
import { searchRhymingWords, searchWikipedia, DictEntry } from './core/dictionary';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import { save, open } from '@tauri-apps/plugin-dialog';
import { writeTextFile, readTextFile } from '@tauri-apps/plugin-fs';

// --- Application State ---
let analyzedLines: TokenMapping[][] = [];
let rhymeGroups: RhymeGroup[] = [];
let highlightMap: Map<number, Map<number, number>> = new Map();

let currentLines: string[] = [];
let cursorLineIndex = -1;
let minMoraMatch: number | 'auto' = 'auto';
let analysisMode: 'word' | 'mora' | 'plain' = 'word';

let isProcessing = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let wikiSearchTimer: ReturnType<typeof setTimeout> | null = null;
let activeTooltip: HTMLDivElement | null = null;
let tooltipLeaveTimer: ReturnType<typeof setTimeout> | null = null;

// --- DOM Elements ---
const loadingOverlay = document.getElementById('loading-overlay') as HTMLDivElement;
const lyricsInput = document.getElementById('lyrics-input') as HTMLTextAreaElement;
const lyricsDisplayOriginal = document.getElementById('lyrics-display-original') as HTMLDivElement;
const lyricsDisplayKana = document.getElementById('lyrics-display-kana') as HTMLDivElement;
const editorLayout = document.getElementById('editor-layout') as HTMLDivElement;
const editorLineNumbers = document.getElementById('editor-line-numbers') as HTMLDivElement;
const editorBgLines = document.getElementById('editor-bg-lines') as HTMLDivElement;

const rhymeSuggestions = document.getElementById('rhyme-suggestions') as HTMLDivElement;
const globalRhymeSuggestions = document.getElementById('global-rhyme-suggestions') as HTMLDivElement;
const rhymeCount = document.getElementById('rhyme-count') as HTMLSpanElement;
const rhymeColorMap = document.getElementById('rhyme-color-map') as HTMLDivElement;
const lineCountEl = document.getElementById('line-count') as HTMLSpanElement;
const charCountEl = document.getElementById('char-count') as HTMLSpanElement;

// Segmented view buttons
const btnLayoutEditor = document.getElementById('btn-layout-editor') as HTMLButtonElement;
const btnLayoutDouble = document.getElementById('btn-layout-double') as HTMLButtonElement;
const btnLayoutTriple = document.getElementById('btn-layout-triple') as HTMLButtonElement;

const analysisModeSelect = document.getElementById('analysis-mode') as HTMLSelectElement;
const rhymeLengthSelect = document.getElementById('rhyme-length') as HTMLSelectElement;

const wikiSearchInput = document.getElementById('wiki-search-input') as HTMLInputElement;
const wikiResults = document.getElementById('wiki-results') as HTMLDivElement;

const btnNew = document.getElementById('btn-new') as HTMLButtonElement;
const btnSave = document.getElementById('btn-save') as HTMLButtonElement;
const btnTplVerse = document.getElementById('btn-tpl-verse') as HTMLButtonElement;
const btnTplChorus = document.getElementById('btn-tpl-chorus') as HTMLButtonElement;
const btnOpen = document.getElementById('btn-open') as HTMLButtonElement;
const btnMinimize = document.getElementById('btn-minimize') as HTMLButtonElement;
const btnMaximize = document.getElementById('btn-maximize') as HTMLButtonElement;
const btnClose = document.getElementById('btn-close') as HTMLButtonElement;
const btnNavMenu = document.getElementById('btn-nav-menu') as HTMLButtonElement;
const navDropdownMenu = document.getElementById('nav-dropdown-menu') as HTMLDivElement;

// --- Initialize ---
async function init() {
  try {
    // 1. Initialize morphological analyzer
    await initKuroshiro();
    
    // Hide loader
    loadingOverlay.style.opacity = '0';
    setTimeout(() => {
      loadingOverlay.style.display = 'none';
    }, 300);
  } catch (err) {
    console.error('Kuroshiro initialization failed. Falling back to basic conversion.', err);
    loadingOverlay.innerHTML = `
      <div class="loader-content" style="color: var(--accent-red);">
        <p>辞書の読み込みに失敗しました。</p>
        <span class="loading-subtext">簡易モードで起動します</span>
        <button id="close-loader-btn" class="toolbar-btn" style="margin-top: 10px; margin-left: auto; margin-right: auto;">閉じる</button>
      </div>
    `;
    document.getElementById('close-loader-btn')?.addEventListener('click', () => {
      loadingOverlay.style.display = 'none';
    });
  }

  // 2. Event Listeners
  setupEventListeners();

  // 3. Initial processing
  processLyrics();
}

function setupEventListeners() {
  // Sync Scroll Positions using ratio-based scroll locking (GACH RESOLUTION for offsets)
  lyricsInput.addEventListener('scroll', () => {
    const scrollTop = lyricsInput.scrollTop;
    const scrollHeightSource = lyricsInput.scrollHeight - lyricsInput.clientHeight;
    
    if (scrollHeightSource <= 0) return;
    const ratio = scrollTop / scrollHeightSource;

    // 1. Line numbers scroll 1-to-1 since they match textarea dimensions
    editorLineNumbers.scrollTop = scrollTop;
    editorBgLines.scrollTop = scrollTop;

    // 2. Previews scroll proportionally based on their own heights to keep base alignment
    [lyricsDisplayOriginal, lyricsDisplayKana].forEach((display) => {
      const scrollHeightTarget = display.scrollHeight - display.clientHeight;
      display.scrollTop = ratio * scrollHeightTarget;
    });
  });

  // Track cursor position to update rhyme candidates dynamically
  lyricsInput.addEventListener('click', updateCursorLine);
  lyricsInput.addEventListener('keyup', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'].includes(e.key)) {
      updateCursorLine();
    }
  });

  // Textarea input event (Debounced)
  lyricsInput.addEventListener('input', () => {
    updateStats();
    updateLineNumbers();
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      processLyrics();
    }, 200);
  });

  // Analysis Mode Change
  analysisModeSelect.addEventListener('change', () => {
    analysisMode = analysisModeSelect.value as 'word' | 'mora' | 'plain';
    processLyrics();
  });

  // Rhyme Length Change
  rhymeLengthSelect.addEventListener('change', () => {
    const value = rhymeLengthSelect.value;
    if (value === 'auto') {
      minMoraMatch = 'auto';
    } else {
      minMoraMatch = parseInt(value, 10);
    }
    processLyrics();
  });

  // 3-Column Layout Toggles
  btnLayoutEditor.addEventListener('click', () => {
    setLayoutMode('layout-editor', btnLayoutEditor);
  });
  
  btnLayoutDouble.addEventListener('click', () => {
    setLayoutMode('layout-double', btnLayoutDouble);
  });
  
  btnLayoutTriple.addEventListener('click', () => {
    setLayoutMode('layout-triple', btnLayoutTriple);
  });

  // Wikipedia Manual Search Input
  wikiSearchInput.addEventListener('input', () => {
    if (wikiSearchTimer) clearTimeout(wikiSearchTimer);
    wikiSearchTimer = setTimeout(() => {
      performManualWikiSearch();
    }, 400);
  });

  // Template Helpers
  btnTplVerse.addEventListener('click', () => {
    insertWordAtCursor('\n[Verse]\n');
  });

  btnTplChorus.addEventListener('click', () => {
    insertWordAtCursor('\n[Chorus]\n');
  });

  // Toolbar Actions
  btnNew.addEventListener('click', () => {
    if (lyricsInput.value && !confirm('現在の歌詞を破棄して新規作成しますか？')) return;
    lyricsInput.value = '';
    processLyrics();
    updateStats();
    updateLineNumbers();
  });

  btnSave.addEventListener('click', saveLyrics);

  // Keyboard shortcut Ctrl+S
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      saveLyrics();
    }
  });

  // Window Controls
  btnMinimize.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    await webview.minimize();
  });

  btnMaximize.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    const isMaximized = await webview.isMaximized();
    if (isMaximized) {
      await webview.unmaximize();
    } else {
      await webview.maximize();
    }
  });

  btnClose.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    await webview.close();
  });

  // File Open
  btnOpen.addEventListener('click', openLyrics);

  // Navigation Menu Toggle
  btnNavMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    navDropdownMenu.classList.toggle('show');
    btnNavMenu.classList.toggle('active');
  });

  // Close nav menu when clicking outside
  document.addEventListener('click', (e) => {
    if (!btnNavMenu.contains(e.target as Node) && !navDropdownMenu.contains(e.target as Node)) {
      navDropdownMenu.classList.remove('show');
      btnNavMenu.classList.remove('active');
    }
  });

  // Close nav menu after selecting an item
  navDropdownMenu.querySelectorAll('.nav-menu-item').forEach((item) => {
    item.addEventListener('click', () => {
      navDropdownMenu.classList.remove('show');
      btnNavMenu.classList.remove('active');
    });
  });

  // Window Controls are fixed right
  btnMinimize.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    await webview.minimize();
  });

  btnMaximize.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    const isMaximized = await webview.isMaximized();
    if (isMaximized) {
      await webview.unmaximize();
    } else {
      await webview.maximize();
    }
  });

  btnClose.addEventListener('click', async () => {
    const webview = WebviewWindow.getCurrent();
    await webview.close();
  });
}

function setLayoutMode(className: 'layout-editor' | 'layout-double' | 'layout-triple', activeBtn: HTMLButtonElement) {
  editorLayout.classList.remove('layout-editor', 'layout-double', 'layout-triple');
  editorLayout.classList.add(className);

  [btnLayoutEditor, btnLayoutDouble, btnLayoutTriple].forEach((btn) => {
    btn.classList.remove('active');
  });
  activeBtn.classList.add('active');
}

// --- Core Rhyme processing ---
async function processLyrics() {
  if (isProcessing) return;
  isProcessing = true;

  const text = lyricsInput.value;
  currentLines = text.split('\n');

  try {
    // 1. Analyze every line Morphologically
    const linePromises = currentLines.map(line => analyzeLine(line, analysisMode));
    analyzedLines = await Promise.all(linePromises);

    // 2. Detect rhymes on the analyzed tokens
    rhymeGroups = detectRhymes(analyzedLines, minMoraMatch, analysisMode);
    
    // 3. Build identical highlight color mappings
    highlightMap = buildHighlightMap(rhymeGroups);

    // 4. Render displays for both panes
    renderOriginalPane();
    renderKanaPane();

    // 5. Setup Interactive Hovers
    setupRhymeHoverEvents();

    // Reapply current line highlight
    applyCurrentLineHighlight();

    // 6. Update Sidebar widgets
    updateRhymeSuggestions();
    updateGlobalRhymeSuggestions(); // NEW Global suggestions
    updateRhymeColorMap();
    updateAutoWikiSuggestions();
  } catch (err) {
    console.error('Error during lyric processing:', err);
  } finally {
    isProcessing = false;
  }
}

/**
 * Build HTML for a single preview line, grouping consecutive highlighted
 * tokens of the same rhyme-group into a wrapping <span class="rhyme-block">.
 */
function renderLineHtml(
  tokens: TokenMapping[],
  lineIdx: number,
  useKana: boolean
): string {
  const lineHighlights = highlightMap.get(lineIdx);
  let html = '';
  let i = 0;

  while (i < tokens.length) {
    const token = tokens[i];
    if (token.original === '') { i++; continue; }

    const colorIdx = lineHighlights?.get(i);

    if (colorIdx !== undefined) {
      // Find the contiguous run of tokens with the same colorIdx
      let j = i;
      while (
        j < tokens.length &&
        lineHighlights?.get(j) === colorIdx
      ) { j++; }

      const groupData = `data-rhyme-group="${colorIdx}" data-line-idx="${lineIdx}" data-token-idx="${i}"`;
      html += `<span class="rhyme-block rhyme-group-${colorIdx}" ${groupData}>`;

      for (let k = i; k < j; k++) {
        const t = tokens[k];
        if (t.original === '') continue;
        const text = useKana ? (t.isJapanese ? t.kana : t.original) : t.original;
        if (t.isJapanese) {
          html += `<ruby><span class="char-normal">${escapeHtml(text)}</span><rt>${escapeHtml(t.romaji)}</rt></ruby>`;
        } else {
          html += `<ruby><span class="char-normal">${escapeHtml(t.original)}</span><rt>&nbsp;</rt></ruby>`;
        }
      }

      html += `</span>`;
      i = j;
    } else {
      // Non-highlighted token
      const text = useKana ? (token.isJapanese ? token.kana : token.original) : token.original;
      if (token.isJapanese) {
        html += `<ruby><span class="char-normal">${escapeHtml(text)}</span><rt>${escapeHtml(token.romaji)}</rt></ruby>`;
      } else {
        html += `<ruby><span class="char-normal">${escapeHtml(token.original)}</span><rt>&nbsp;</rt></ruby>`;
      }
      i++;
    }
  }

  return html;
}

/**
 * Render Left Pane: Original text preview
 */
function renderOriginalPane() {
  let html = '';
  for (let lineIdx = 0; lineIdx < analyzedLines.length; lineIdx++) {
    const tokens = analyzedLines[lineIdx];
    if (tokens.length === 0) { html += '<span class="line">\n</span>'; continue; }
    html += `<span class="line">${renderLineHtml(tokens, lineIdx, false)}\n</span>`;
  }
  lyricsDisplayOriginal.innerHTML = html;
}

/**
 * Render Right Pane: Non-destructive hiragana text preview
 */
function renderKanaPane() {
  let html = '';
  for (let lineIdx = 0; lineIdx < analyzedLines.length; lineIdx++) {
    const tokens = analyzedLines[lineIdx];
    if (tokens.length === 0) { html += '<span class="line">\n</span>'; continue; }
    html += `<span class="line">${renderLineHtml(tokens, lineIdx, true)}\n</span>`;
  }
  lyricsDisplayKana.innerHTML = html;
}

// --- Interactive Tooltip & Jump Engine ---
function setupRhymeHoverEvents() {
  // Now hooking onto .rhyme-block (contiguous group wrappers)
  const highlights = document.querySelectorAll('.rhyme-block');

  highlights.forEach((element) => {
    const el = element as HTMLElement;

    el.addEventListener('mouseenter', () => {
      if (tooltipLeaveTimer) clearTimeout(tooltipLeaveTimer);

      const groupIdx = parseInt(el.dataset.rhymeGroup || '', 10);
      const currentLineIdx = parseInt(el.dataset.lineIdx || '', 10);
      if (isNaN(groupIdx)) return;

      showRhymeTooltip(el, groupIdx, currentLineIdx);
    });

    el.addEventListener('mouseleave', () => {
      scheduleTooltipRemoval();
    });
  });
}

function showRhymeTooltip(targetEl: HTMLElement, groupIdx: number, sourceLineIdx: number) {
  if (activeTooltip) {
    activeTooltip.remove();
    activeTooltip = null;
  }

  const group = rhymeGroups.find(g => g.colorIndex === groupIdx);
  if (!group) return;

  const tooltip = document.createElement('div');
  tooltip.className = 'rhyme-tooltip';

  const colorVars = [
    '--color-1', '--color-2', '--color-3', '--color-4',
    '--color-5', '--color-6', '--color-7', '--color-8'
  ];
  const colorVar = colorVars[group.colorIndex];

  let bodyHtml = '';

  group.occurrences.forEach((occ) => {
    const lineText = currentLines[occ.lineIndex]?.trim() || '';
    if (!lineText) return;

    const isCurrent = occ.lineIndex === sourceLineIdx;
    const currentIndicator = isCurrent ? '<span style="font-size: 8px; color: var(--text-dim);">(現在地)</span>' : '';

    bodyHtml += `
      <div class="tooltip-item">
        <span class="tooltip-item-text" title="${escapeHtml(lineText)}">
          <strong>L${occ.lineIndex + 1}:</strong> ${escapeHtml(lineText)} ${currentIndicator}
        </span>
        <button class="tooltip-jump-btn" data-target-line="${occ.lineIndex}">
          <span>ジャンプ</span>
          <svg width="8" height="8" viewBox="0 0 8 8" fill="none"><path d="M1 4h6M4 1l3 3-3 3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </div>
    `;
  });

  tooltip.innerHTML = `
    <div class="tooltip-header">
      <span class="tooltip-title" style="color: var(${colorVar})">韻の同期箇所</span>
      <span class="tooltip-vowel" style="color: var(${colorVar})">${group.displayPattern}</span>
    </div>
    <div class="tooltip-body">
      ${bodyHtml}
    </div>
  `;

  document.body.appendChild(tooltip);
  activeTooltip = tooltip;

  const rect = targetEl.getBoundingClientRect();
  const scrollY = window.scrollY || window.pageYOffset;
  const scrollX = window.scrollX || window.pageXOffset;

  let tooltipLeft = rect.left + rect.width / 2 - tooltip.offsetWidth / 2 + scrollX;
  let tooltipTop = rect.top - tooltip.offsetHeight - 8 + scrollY;

  if (tooltipLeft < 10) tooltipLeft = 10;
  if (tooltipTop < 10) tooltipTop = rect.bottom + 8 + scrollY;

  tooltip.style.left = `${tooltipLeft}px`;
  tooltip.style.top = `${tooltipTop}px`;

  tooltip.addEventListener('mouseenter', () => {
    if (tooltipLeaveTimer) clearTimeout(tooltipLeaveTimer);
  });

  tooltip.addEventListener('mouseleave', () => {
    scheduleTooltipRemoval();
  });

  const jumpButtons = tooltip.querySelectorAll('.tooltip-jump-btn');
  jumpButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetLine = parseInt((btn as HTMLElement).dataset.targetLine || '', 10);
      if (!isNaN(targetLine)) {
        jumpToLine(targetLine);
      }
    });
  });
}

function scheduleTooltipRemoval() {
  if (tooltipLeaveTimer) clearTimeout(tooltipLeaveTimer);
  tooltipLeaveTimer = setTimeout(() => {
    if (activeTooltip) {
      activeTooltip.remove();
      activeTooltip = null;
    }
  }, 300);
}

function jumpToLine(targetLineIdx: number) {
  const lines = lyricsDisplayOriginal.querySelectorAll('.line');
  const targetLineEl = lines[targetLineIdx] as HTMLElement;

  if (targetLineEl) {
    const targetScrollTop = targetLineEl.offsetTop - 60;
    
    lyricsInput.scrollTo({
      top: targetScrollTop,
      behavior: 'smooth'
    });

    targetLineEl.style.transition = 'background-color 0.2s';
    targetLineEl.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
    setTimeout(() => {
      targetLineEl.style.backgroundColor = 'transparent';
    }, 800);
  }
}

// --- Cursor Positioning ---
function updateCursorLine() {
  const pos = lyricsInput.selectionStart;
  const textBefore = lyricsInput.value.substring(0, pos);
  const newLineIdx = textBefore.split('\n').length - 1;

  if (newLineIdx !== cursorLineIndex) {
    cursorLineIndex = newLineIdx;
    applyCurrentLineHighlight();
    updateRhymeSuggestions();
    updateAutoWikiSuggestions();
  }
}

/**
 * Apply a thin highlight background to the current line across all 3 columns.
 */
function applyCurrentLineHighlight() {
  // 1. Remove all old highlights
  const oldHighlights = document.querySelectorAll('.current-line-highlight');
  oldHighlights.forEach(el => {
    el.classList.remove('current-line-highlight');
  });

  if (cursorLineIndex < 0) return;

  // 2. Highlight editor background line
  const bgLines = editorBgLines.querySelectorAll('.bg-line');
  if (bgLines[cursorLineIndex]) {
    bgLines[cursorLineIndex].classList.add('current-line-highlight');
  }

  // 3. Highlight original preview line
  const origLines = lyricsDisplayOriginal.querySelectorAll('.line');
  if (origLines[cursorLineIndex]) {
    origLines[cursorLineIndex].classList.add('current-line-highlight');
  }

  // 4. Highlight kana preview line
  const kanaLines = lyricsDisplayKana.querySelectorAll('.line');
  if (kanaLines[cursorLineIndex]) {
    kanaLines[cursorLineIndex].classList.add('current-line-highlight');
  }
}

// --- Sidebar: Cursor line suggestions (word-level patterns) ---
async function updateRhymeSuggestions() {
  const currentTokens = analyzedLines[cursorLineIndex];
  if (!currentTokens || currentTokens.length === 0) {
    rhymeSuggestions.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">✍️</span>
        <p>歌詞を入力すると候補が表示されます</p>
      </div>
    `;
    return;
  }

  // Get all word-level patterns from this line (not just line-end)
  const wordPatterns = getLineWordRhymePatterns(currentTokens, minMoraMatch);
  if (wordPatterns.length === 0) {
    rhymeSuggestions.innerHTML = `
      <div class="empty-state small">
        <p>韻の条件を満たす単語が検出できませんでした。</p>
      </div>
    `;
    return;
  }

  const colorVars = ['--color-1','--color-2','--color-3','--color-4','--color-5','--color-6','--color-7','--color-8'];
  let html = '';

  for (let pi = 0; pi < Math.min(wordPatterns.length, 5); pi++) {
    const { vowelPattern, displayPattern, word } = wordPatterns[pi];
    const colorVar = colorVars[pi % 8];
    const matches = await searchRhymingWords(vowelPattern, 6);

    if (matches.length === 0) continue;

    html += `<div class="rhyme-section-label" style="color:var(${colorVar})">◆ 「${escapeHtml(word)}」→ ${displayPattern}</div>`;
    for (const match of matches) {
      const displayVowels = match.vowels.slice(-vowelPattern.length).split('').join('-');
      html += `
        <div class="rhyme-item" data-word="${escapeHtml(match.word)}">
          <div>
            <span class="rhyme-item-word">${escapeHtml(match.word)}</span>
            <span class="rhyme-item-reading">${escapeHtml(match.word !== match.romaji ? match.romaji : '')}</span>
          </div>
          <span class="rhyme-item-vowels" style="color:var(${colorVar})">${displayVowels}</span>
        </div>
      `;
    }
  }

  if (!html) {
    rhymeSuggestions.innerHTML = `<div class="empty-state small"><p>候補が見つかりませんでした。</p></div>`;
    return;
  }

  rhymeSuggestions.innerHTML = html;

  const items = rhymeSuggestions.querySelectorAll('.rhyme-item');
  items.forEach(item => {
    item.addEventListener('click', () => {
      const word = (item as HTMLElement).dataset.word;
      if (word) insertWordAtCursor(word);
    });
  });
}

// --- Sidebar: Global Lyric suggestions (NEW GACH-SPEC FEATURE) ---
async function updateGlobalRhymeSuggestions() {
  if (rhymeGroups.length === 0) {
    globalRhymeSuggestions.innerHTML = `
      <div class="empty-state">
        <span class="empty-icon">✨</span>
        <p>歌詞から韻を検出してサジェストを自動生成します</p>
      </div>
    `;
    return;
  }

  // Gather matching suggestions for all active rhyme patterns
  let html = '';
  const colorVars = [
    '--color-1', '--color-2', '--color-3', '--color-4',
    '--color-5', '--color-6', '--color-7', '--color-8'
  ];

  // We search for suggestions matching up to 4 active patterns to keep sidebar fast
  const limitPatterns = rhymeGroups.slice(0, 4);

  for (const group of limitPatterns) {
    const pattern = group.vowelPattern;
    const colorVar = colorVars[group.colorIndex];
    const matches = await searchRhymingWords(pattern, 3); // Top 3 matches per group

    if (matches.length > 0) {
      html += `<div style="margin-top: 8px; margin-bottom: 4px; font-size: 10px; font-weight: bold; color: var(${colorVar}); text-transform: uppercase;">◆ ${group.displayPattern} 系列</div>`;
      for (const match of matches) {
        html += `
          <div class="rhyme-item" data-word="${escapeHtml(match.word)}" style="padding: 6px 10px; margin-bottom: 3px;">
            <div>
              <span class="rhyme-item-word" style="font-size: 11px;">${escapeHtml(match.word)}</span>
            </div>
            <span class="rhyme-item-vowels" style="font-size: 8px; color: var(${colorVar});">${pattern.split('').join('-')}</span>
          </div>
        `;
      }
    }
  }

  if (!html) {
    globalRhymeSuggestions.innerHTML = `
      <div class="empty-state small">
        <p>全体の韻に合うサジェストが生成されませんでした。</p>
      </div>
    `;
    return;
  }

  globalRhymeSuggestions.innerHTML = html;

  const items = globalRhymeSuggestions.querySelectorAll('.rhyme-item');
  items.forEach(item => {
    item.addEventListener('click', () => {
      const word = (item as HTMLElement).dataset.word;
      if (word) insertWordAtCursor(word);
    });
  });
}

// --- Wikipedia Auto Suggestions ---
async function updateAutoWikiSuggestions() {
  const currentTokens = analyzedLines[cursorLineIndex];
  if (!currentTokens || currentTokens.length === 0) return;

  const patternInfo = getLineEndRhymePattern(currentTokens, minMoraMatch);
  if (!patternInfo) return;

  const pattern = patternInfo.vowelPattern;
  const matches = await searchRhymingWords(pattern, 15);
  let results: DictEntry[] = [];

  try {
    const vowelKeys: Record<string, string> = { 'a': 'ア', 'i': 'イ', 'u': 'ウ', 'e': 'エ', 'o': 'オ' };
    const initialVowel = pattern[0];
    const initialKana = vowelKeys[initialVowel] || 'ア';

    results = await searchWikipedia(initialKana, 15);
    results = results.filter(entry => {
      if (entry.vowels.length < pattern.length) return false;
      const ending = entry.vowels.slice(-pattern.length);
      return ending === pattern;
    });

    if (results.length === 0) {
      results = matches;
    }
  } catch {
    results = matches;
  }

  if (results.length === 0) {
    wikiResults.innerHTML = `
      <div class="empty-state small">
        <p>自動韻サジェスト候補がありません。</p>
      </div>
    `;
    return;
  }

  let html = '';
  for (const result of results) {
    const displayVowels = result.vowels.slice(-pattern.length).split('').join('-');
    html += `
      <div class="wiki-result-item" data-word="${escapeHtml(result.word)}">
        <div>
          <span class="wiki-result-title">${escapeHtml(result.word)}</span>
        </div>
        <span class="wiki-result-vowels">${displayVowels}</span>
      </div>
    `;
  }

  wikiResults.innerHTML = html;

  const items = wikiResults.querySelectorAll('.wiki-result-item');
  items.forEach(item => {
    item.addEventListener('click', () => {
      const word = (item as HTMLElement).dataset.word;
      if (word) insertWordAtCursor(word);
    });
  });
}

// --- Wikipedia Manual search ---
async function performManualWikiSearch() {
  const query = wikiSearchInput.value.trim();

  if (!query) {
    updateAutoWikiSuggestions();
    return;
  }

  wikiResults.innerHTML = `
    <div class="empty-state small">
      <div class="loading-spinner"></div>
    </div>
  `;

  let results: DictEntry[] = [];
  const isVowelPattern = /^[aiueo\-\s]+$/i.test(query);

  if (isVowelPattern) {
    const pattern = query.replace(/[\-\s]/g, '').toLowerCase();
    results = await searchRhymingWords(pattern, 15);
  } else {
    results = await searchWikipedia(query, 12);
  }

  if (results.length === 0) {
    wikiResults.innerHTML = `
      <div class="empty-state small">
        <p>一致する言葉がありませんでした。</p>
      </div>
    `;
    return;
  }

  let html = '';
  for (const result of results) {
    const displayVowels = result.vowels.slice(-4).split('').join('-');
    html += `
      <div class="wiki-result-item" data-word="${escapeHtml(result.word)}">
        <div>
          <span class="wiki-result-title">${escapeHtml(result.word)}</span>
        </div>
        <span class="wiki-result-vowels">${displayVowels}</span>
      </div>
    `;
  }

  wikiResults.innerHTML = html;

  const items = wikiResults.querySelectorAll('.wiki-result-item');
  items.forEach(item => {
    item.addEventListener('click', () => {
      const word = (item as HTMLElement).dataset.word;
      if (word) insertWordAtCursor(word);
    });
  });
}

// --- Line numbers rendering ---
function updateLineNumbers() {
  const text = lyricsInput.value;
  const linesCount = text.split('\n').length;
  
  let html = '';
  for (let i = 1; i <= linesCount; i++) {
    html += `<div>${i}</div>`;
  }
  editorLineNumbers.innerHTML = html;

  // Update background lines
  let bgHtml = '';
  for (let i = 0; i < linesCount; i++) {
    bgHtml += `<div class="bg-line" data-line-idx="${i}"></div>`;
  }
  editorBgLines.innerHTML = bgHtml;

  applyCurrentLineHighlight();
}

// --- Rhyme Color Map widget ---
function updateRhymeColorMap() {
  if (rhymeGroups.length === 0) {
    rhymeColorMap.innerHTML = `
      <div class="empty-state small">
        <p>同じ母音のパターンが見つかるとここに一覧表示されます。</p>
      </div>
    `;
    rhymeCount.textContent = '0';
    return;
  }

  const colorVars = [
    '--color-1', '--color-2', '--color-3', '--color-4',
    '--color-5', '--color-6', '--color-7', '--color-8'
  ];

  let totalRhymesCount = 0;
  let html = '';

  for (const group of rhymeGroups) {
    const colorVar = colorVars[group.colorIndex];
    const lineIndices = Array.from(new Set(group.occurrences.map(o => o.lineIndex)));
    const lineNumbers = lineIndices.map(idx => idx + 1).join(', ');
    totalRhymesCount += group.occurrences.length;

    html += `
      <div class="color-map-item">
        <span class="color-dot" style="background: var(${colorVar});"></span>
        <span class="color-map-vowels" style="color: var(${colorVar})">${group.displayPattern}</span>
        <span class="color-map-lines">L${lineNumbers}</span>
      </div>
    `;
  }

  rhymeColorMap.innerHTML = html;
  rhymeCount.textContent = String(totalRhymesCount);
}

// --- Auxiliary Helpers ---
function insertWordAtCursor(word: string) {
  const pos = lyricsInput.selectionStart;
  const before = lyricsInput.value.substring(0, pos);
  const after = lyricsInput.value.substring(pos);
  
  lyricsInput.value = before + word + after;
  lyricsInput.selectionStart = lyricsInput.selectionEnd = pos + word.length;
  lyricsInput.focus();
  
  processLyrics();
  updateStats();
  updateLineNumbers();
}

function updateStats() {
  const text = lyricsInput.value;
  const lines = text.split('\n');
  const nonEmptyLines = lines.filter(l => l.trim().length > 0);
  const chars = text.replace(/\s/g, '').length;

  lineCountEl.textContent = `${nonEmptyLines.length} 行`;
  charCountEl.textContent = `${chars} 文字`;
}

// Save lyrics file
async function saveLyrics() {
  const text = lyricsInput.value;
  try {
    const filePath = await save({
      defaultPath: 'lyrics.txt',
      filters: [{
        name: 'Text',
        extensions: ['txt']
      }]
    });
    if (filePath) {
      await writeTextFile(filePath, text);
      console.log('Lyrics saved to:', filePath);
    }
  } catch (err) {
    console.error('Failed to save file:', err);
    // Fallback to browser download
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'lyrics.txt';
    a.click();
    URL.revokeObjectURL(url);
  }
}

async function openLyrics() {
  try {
    const selected = await open({
      multiple: false,
      filters: [{
        name: 'Text',
        extensions: ['txt']
      }]
    });
    if (selected && typeof selected === 'string') {
      const content = await readTextFile(selected);
      lyricsInput.value = content;
      processLyrics();
      updateStats();
      updateLineNumbers();
    }
  } catch (err) {
    console.error('Failed to open file:', err);
  }
}

function escapeHtml(text: string): string {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// --- Start ---
document.addEventListener('DOMContentLoaded', () => {
  init();
  updateLineNumbers();
});















