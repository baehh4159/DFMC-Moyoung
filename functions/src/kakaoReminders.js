import { OUTBOX, outboxEntry } from './kakaoOutbox.js';
import { participantsOf } from './participation.js';

// 모임 리마인더: 시작 24시간 안으로 들어온 일정의 참석 신청자에게 카카오톡으로 한 번 알린다.
// 매시간 실행한다. _kakaoReminders/{일정문서}_{시작시각}을 먼저 만들어 같은 일정·시각에는 한 번만 보낸다.
// 일시가 바뀌면 시작 시각이 달라지므로 새 일시로 다시 알린다.
export const REMINDERS = '_kakaoReminders';
const LEAD_MS = 24 * 3600000, MIN_MS = 30 * 60000;
const kstHour = now => new Date(now + 9 * 3600000).getUTCHours();
// 밤 10시~아침 8시에는 보내지 않고 다음 실행으로 미룬다.
export const isQuietHour = (now = Date.now()) => kstHour(now) >= 22 || kstHour(now) < 8;

export async function queueReminders(db, now = Date.now()) {
  const snap = await db.collection('club_schedules')
    .where('startsAtMs', '>', now + MIN_MS).where('startsAtMs', '<=', now + LEAD_MS).get();
  let queued = 0;
  for (const d of snap.docs) {
    const s = d.data();
    const mark = db.collection(REMINDERS).doc(`${d.id}_${s.startsAtMs}`);
    if ((await mark.get()).exists) continue;
    const attendees = await participantsOf(db, 'club_schedules', d.id, s);
    const ids = [...new Set(attendees.map(a => Number(a.user_id ?? a.userId)).filter(Number.isFinite))];
    // 아직 신청자가 없으면 표시를 남기지 않아 나중에 신청한 사람도 받는다.
    if (!ids.length) continue;
    const batch = db.batch();
    batch.create(mark, { schedule_id: Number(s.id), club_id: Number(s.club_id ?? s.clubId), queued_at: new Date(now).toISOString(),
      expiresAt: new Date(Number(s.startsAtMs) + 86400000) });
    batch.set(db.collection(OUTBOX).doc(), outboxEntry({
      type: 'schedule', action: 'reminder', club_id: Number(s.club_id ?? s.clubId), schedule_id: Number(s.id),
      title: s.title ?? '', event_date: s.event_date ?? '', location: s.location ?? '', fee_info: s.fee_info ?? '',
      starts_at_ms: Number(s.startsAtMs), attendee_ids: ids,
    }));
    // 다른 실행이 먼저 표시를 만들었으면 batch 전체가 실패하므로 두 번 보내지 않는다.
    const created = await batch.commit().then(() => true, error => {
      if (error.code === 6) return false;
      throw error;
    });
    if (created) queued++;
  }
  return { checked: snap.size, queued };
}

// 알림 제목에 쓸 '오늘'/'내일'. 보내는 시각 기준(한국 시간).
export function dayLabel(startsAtMs, now = Date.now()) {
  const day = ms => Math.floor((ms + 9 * 3600000) / 86400000);
  const diff = day(Number(startsAtMs)) - day(now);
  return diff <= 0 ? '오늘' : diff === 1 ? '내일' : '곧';
}
