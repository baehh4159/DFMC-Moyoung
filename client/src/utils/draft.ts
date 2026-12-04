import { useEffect, useState } from 'react';
import { accountCache } from '../firebase/accountCache';

// 쓰다 만 글을 계정별로 잠깐 저장해 두었다가 다시 열면 채운다. 비우면 지운다.
// 키는 dfmc_..._cache 형식이라 로그아웃하면 계정 저장본과 함께 지워진다.
export function useDraft(key: string): [string, (value: string) => void] {
  const storageKey = `dfmc_draft_cache_${key}`;
  const [value, setValue] = useState(() => {
    try { return accountCache.getItem(storageKey) || ''; } catch { return ''; }
  });
  useEffect(() => {
    // 보낸 뒤 비운 값은 바로 지운다(곧바로 화면을 떠나도 남지 않게). 입력 중에는 잠깐 모아서 저장한다.
    if (!value.trim()) {
      try { accountCache.removeItem(storageKey); } catch {}
      return;
    }
    const timer = window.setTimeout(() => {
      try { accountCache.setItem(storageKey, value); } catch {}
    }, 400);
    return () => window.clearTimeout(timer);
  }, [storageKey, value]);
  return [value, setValue];
}
