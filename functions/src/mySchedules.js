import { migrated } from './participation.js';

// 앞으로의 일정과 내 참석 여부. 홈 '내 모임', 카카오톡 채널 '일정'·'내 일정'이 함께 쓴다.
// 다가오는 일정은 수십 개 수준이라 일정마다 내 참석 문서만 골라 읽는다(컬렉션 그룹 색인 없이).
const sameMember = (entry, user) => {
  const key = entry?.user_key ?? entry?.userKey;
  if (key != null) return String(key) === String(user.username);
  const id = entry?.user_id ?? entry?.userId;
  return id != null && String(id) === String(user.id);
};

export async function upcomingSchedules(db, now = Date.now()) {
  const [schedules, clubs] = await Promise.all([
    db.collection('club_schedules').where('endsAtMs', '>', now).get(),
    db.collection('clubs').get(),
  ]);
  const clubMap = new Map(clubs.docs.map(d => [String(d.data().id ?? d.id), d.data()]));
  return schedules.docs.filter(d => clubMap.has(String(d.data().club_id ?? d.data().clubId))).map(d => {
    const s = d.data(), club = clubMap.get(String(s.club_id ?? s.clubId));
    return { doc: d, item: {
      id: Number(s.id), club_id: Number(s.club_id ?? s.clubId), club_name: club?.name ?? '', club_icon: club?.icon ?? '',
      title: s.title ?? '', event_date: s.event_date ?? '', location: s.location ?? '', fee_info: s.fee_info ?? '',
      max_attendees: s.max_attendees ?? null, startsAtMs: Number(s.startsAtMs), endsAtMs: Number(s.endsAtMs),
    } };
  }).sort((a, b) => a.item.startsAtMs - b.item.startsAtMs);
}

// 주어진 일정 중 내가 참석 신청한 일정 문서 id.
export async function attendingIds(db, user, docs) {
  const result = new Set();
  if (!user || user.id == null) return result;
  const fresh = docs.filter(d => migrated(d.data()));
  const refs = fresh.flatMap(d => [d.ref.collection('attendance').doc('id_' + user.id), d.ref.collection('attendance').doc('key_' + String(user.username ?? '').replace(/\//g, '_'))]);
  const owns = refs.length ? await db.getAll(...refs) : [];
  fresh.forEach((d, i) => { if (owns[i * 2].exists || owns[i * 2 + 1].exists) result.add(d.id); });
  for (const d of docs) {
    if (migrated(d.data())) continue;
    const list = d.data().attendees;
    if (Array.isArray(list) && list.some(entry => sameMember(entry, user))) result.add(d.id);
  }
  return result;
}

export async function mySchedules(db, user, now = Date.now()) {
  const list = await upcomingSchedules(db, now);
  const mine = await attendingIds(db, user, list.map(entry => entry.doc));
  return list.filter(entry => mine.has(entry.doc.id)).map(entry => entry.item);
}
