// 카카오톡 채널 알림 대기열. API는 기록만 하고, 발송은 deliverKakaoOutbox 트리거가 맡는다.
// 응답을 늦추지 않고, 발송 실패가 일정 저장·메시지 전송을 되돌리지 않게 한다.
export const OUTBOX = '_kakaoOutbox';
const KEEP_MS = 30 * 86400000;

// Firestore에 undefined를 쓰지 않도록 빈 값은 빼고 기록한다.
export function outboxEntry(fields) {
  const now = new Date();
  const clean = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  return { ...clean, status: 'pending', created_at: now.toISOString(), expiresAt: new Date(now.getTime() + KEEP_MS) };
}
