// 홈 화면에 추가. 안드로이드 크롬은 설치 창을 띄우고, 아이폰 사파리는 방법을 안내한다.
// 설치 창 이벤트는 앱이 뜨자마자 한 번 오므로 main.tsx에서 미리 받아 둔다.
let deferred: any = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

export function watchInstallPrompt() {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    deferred = event;
    notify();
  });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}

export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isInAppBrowser = () => /KAKAOTALK|NAVER|Instagram|FBAN|FBAV|Line\//i.test(navigator.userAgent);
export const canPromptInstall = () => Boolean(deferred);

export async function promptInstall() {
  if (!deferred) return 'unavailable';
  const event = deferred;
  deferred = null;
  event.prompt();
  const choice = await event.userChoice.catch(() => null);
  notify();
  return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
}

export function onInstallChange(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
