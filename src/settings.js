// Layout & print settings with defaults.

export const TRIMS = {
  a5: { label: 'A5 (148 × 210 mm)', w: 148, h: 210 },
  digest: { label: 'Digest 5.5 × 8.5 in', w: 139.7, h: 215.9 },
  trade6x9: { label: 'Trade 6 × 9 in', w: 152.4, h: 228.6 },
  pocket: { label: 'Pocket 4.25 × 6.87 in', w: 108, h: 174.5 },
  a6: { label: 'A6 (105 × 148 mm)', w: 105, h: 148 },
  custom: { label: 'Custom…', w: null, h: null },
};

export const SHEETS = {
  letter: { label: 'US Letter (11 × 8.5 in)', w: 279.4, h: 215.9 },
  a4: { label: 'A4 (297 × 210 mm)', w: 297, h: 210 },
  legal: { label: 'US Legal (14 × 8.5 in)', w: 355.6, h: 215.9 },
  tabloid: { label: 'Tabloid (17 × 11 in)', w: 431.8, h: 279.4 },
  a3: { label: 'A3 (420 × 297 mm)', w: 420, h: 297 },
};

export const FONTS = [
  { family: 'EB Garamond', files: ['EBGaramond-Regular.otf', 'EBGaramond-Italic.otf', 'EBGaramond-Bold.otf', 'EBGaramond-BoldItalic.otf', 'EBGaramond-SemiBold.otf'] },
  { family: 'Libertinus Serif', files: ['LibertinusSerif-Regular.otf', 'LibertinusSerif-Italic.otf', 'LibertinusSerif-Bold.otf', 'LibertinusSerif-BoldItalic.otf', 'LibertinusSerif-Semibold.otf', 'LibertinusSerif-SemiboldItalic.otf'] },
  { family: 'Crimson Text', files: ['CrimsonText-Regular.ttf', 'CrimsonText-Italic.ttf', 'CrimsonText-Bold.ttf', 'CrimsonText-BoldItalic.ttf', 'CrimsonText-SemiBold.ttf'] },
];
export const ALL_FONT_FILES = FONTS.flatMap(f => f.files);

export function defaultSettings() {
  return {
    // book
    title: '', subtitle: '', author: '', colophon: '',
    // page
    trim: 'digest', trimW: 139.7, trimH: 215.9,
    mInside: 20, mOutside: 15, mTop: 18, mBottom: 22,
    // type
    font: 'EB Garamond', capFont: 'EB Garamond', fontSize: 11, leading: 0.62,
    justify: true, hyphenate: true, oldstyle: true, indent: 'indent',
    smartQuotes: true, smartDashes: true,
    // chapters
    chapterRecto: true, chapterStyle: 'classic', sink: 22,
    dropCap: 'drop', dropLines: 3, leadSmallCaps: 3,
    sceneBreak: '⁂',
    // furniture
    runningHeads: true, folio: 'bottom-center',
    halfTitle: true, titlePage: true, toc: true, tocTitle: 'Contents',
    // images
    imageFloat: true, sourceDpi: 110, plateThreshold: 0.6, maxInlineHeight: 0.5,
    imgTrim: true, imgEnhance: true, imgGray: false, imgUpscale: true, targetDpi: 300,
    // print / imposition
    blankFront: 0, blankBack: 0,
    output: 'signatures', sigPages: 16, shortLast: true,
    sheet: 'letter', creep: 0, rotateBacks: false, foldMarks: true, collation: true,
    split: 'combined', scaleToFit: false,
  };
}

/** Fill derived fields (trim size from preset). */
export function resolveSettings(s) {
  const t = TRIMS[s.trim];
  return t && t.w ? { ...s, trimW: t.w, trimH: t.h } : { ...s };
}
