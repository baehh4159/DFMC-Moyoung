// 글자 크기(이 기기에만 저장). 화면 전체를 비율로 키워 인라인 크기 지정도 함께 커진다.
export type FontScale = 'normal' | 'large' | 'xlarge';
const KEY = 'moyoung_font_scale';
const RATIO: Record<FontScale, number> = { normal: 1, large: 1.12, xlarge: 1.25 };

export function getFontScale(): FontScale {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'large' || value === 'xlarge' ? value : 'normal';
  } catch {
    return 'normal';
  }
}

export function applyFontScale(scale: FontScale = getFontScale()) {
  const root = document.documentElement;
  root.dataset.fontScale = scale;
  root.style.setProperty('--font-scale', String(RATIO[scale]));
}

export function setFontScale(scale: FontScale) {
  try { localStorage.setItem(KEY, scale); } catch {}
  applyFontScale(scale);
}
