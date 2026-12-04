import { runTransaction } from './adminFirestore.js';
import { parseMoyoungDate, scheduleTimes } from './dateTime.js';
import { OUTBOX, outboxEntry } from './kakaoOutbox.js';

// 참석·투표는 회원별 하위 문서에 저장해 한 일정 문서를 두고 경합하지 않는다.
// club_schedules/{id}/attendance/id_{회원ID}, club_polls/{id}/ballots/id_{회원ID}
// participation_v: 2인 문서만 하위 문서를 읽고, 이전 문서는 기존 배열을 그대로 읽는다.
const SUB = { club_schedules: 'attendance', club_polls: 'ballots' };
const FIELD = { club_schedules: 'attendees', club_polls: 'votes' };
export const PARTICIPATION_V = 2;
export const migrated = data => data?.participation_v === PARTICIPATION_V;
export const participantKey = (entry, index = 0) => entry?.user_id != null || entry?.userId != null
  ? 'id_' + String(entry.user_id ?? entry.userId)
  : entry?.user_key != null ? 'key_' + String(entry.user_key).replace(/\//g, '_') : 'legacy_' + index;
const timeOf = entry => String(entry.joined_at ?? entry.voted_at ?? '');
const sorted = list => list.sort((a, b) => timeOf(a).localeCompare(timeOf(b)));
const strip = ({ club_id: _c, parent_id: _p, ...entry }) => entry;
// 모집 인원. 비어 있거나 1 미만이면 제한 없음.
export const capacityOf = data => {
  const value = Number(data?.max_attendees ?? data?.maxAttendees);
  return Number.isInteger(value) && value > 0 ? value : null;
};

// 한 모영의 모든 참석/투표를 한 번에 읽는다(부모 id → 목록).
export async function participantsByClub(db, collectionName, clubId) {
  const snap = await db.collectionGroup(SUB[collectionName]).where('club_id', '==', Number(clubId)).get();
  const map = new Map();
  for (const d of snap.docs) {
    const entry = d.data(), key = String(entry.parent_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(strip(entry));
  }
  for (const list of map.values()) sorted(list);
  return map;
}
export const withParticipants = (collectionName, data, map) => migrated(data)
  ? { ...data, [FIELD[collectionName]]: map.get(String(data.id)) || [] } : data;

export async function participantsOf(db, collectionName, docId, data) {
  if (!migrated(data)) return Array.isArray(data?.[FIELD[collectionName]]) ? data[FIELD[collectionName]] : [];
  const snap = await db.collection(collectionName).doc(docId).collection(SUB[collectionName]).get();
  return sorted(snap.docs.map(d => strip(d.data())));
}

// 새 일정·투표는 처음부터 회원별 구조로 만든다.
export async function createWithParticipants(db, collectionName, docId, data, first = []) {
  const ref = db.collection(collectionName).doc(docId), batch = db.batch();
  const defined = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  batch.set(ref, { ...defined, [FIELD[collectionName]]: [], participation_v: PARTICIPATION_V });
  first.forEach((entry, i) => batch.set(ref.collection(SUB[collectionName]).doc(participantKey(entry, i)),
    { ...entry, club_id: Number(data.club_id), parent_id: Number(data.id) }));
  await batch.commit();
}

// 기존 배열을 하위 문서로 옮긴다. 이미 옮긴 문서는 건드리지 않아 여러 번 실행해도 안전하다.
export async function migrateParticipation(db, collectionName, docId) {
  const ref = db.collection(collectionName).doc(docId);
  return runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists() || migrated(snap.data())) return 0;
    const data = snap.data(), list = Array.isArray(data[FIELD[collectionName]]) ? data[FIELD[collectionName]] : [];
    const seen = new Set();
    list.forEach((entry, i) => {
      const key = participantKey(entry, i);
      if (seen.has(key)) return;
      seen.add(key);
      tx.set(ref.collection(SUB[collectionName]).doc(key), { ...entry, club_id: Number(data.club_id ?? data.clubId), parent_id: Number(data.id) });
    });
    // 되돌리기용으로 기존 배열은 남기고 표시만 바꾼다.
    tx.update(ref, { participation_v: PARTICIPATION_V });
    return seen.size;
  });
}

export async function saveParticipation(db, collectionName, docId, clubId, username, value) {
  if (!username) throw new Error('로그인이 필요합니다.');
  const ref = db.collection(collectionName).doc(docId);
  const [target, profile] = await Promise.all([ref.get(), db.collection('users').doc(username).get()]);
  if (!target.exists || !profile.exists) throw new Error('대상 또는 회원을 찾을 수 없습니다.');
  const data = target.data(), user = { ...profile.data(), username };
  if (user.id == null || typeof user.name !== 'string') throw new Error('회원 정보를 확인해 주세요.');
  if (Number(data.club_id ?? data.clubId) !== Number(clubId)) throw new Error('다른 모임의 항목입니다.');
  const poll = collectionName === 'club_polls';
  const deadline = poll ? parseMoyoungDate(data.closesAtMs ?? data.closes_at_ms ?? data.end_date ?? data.endDate, true)
    : scheduleTimes(data).endsAtMs;
  if (deadline === null || deadline <= Date.now() || data.is_closed || data.isClosed) throw new Error('이미 마감되었습니다.');
  if (poll && (user.role === 'guest' || user.is_guest)) throw new Error('게스트는 투표할 수 없습니다.');
  if (poll && (typeof value !== 'string' || !data.options?.includes(value))) throw new Error('선택지를 확인해 주세요.');
  if (!poll && typeof value !== 'boolean') throw new Error('참석 상태를 확인해 주세요.');
  if (!migrated(data)) await migrateParticipation(db, collectionName, docId);

  // 회원 ID가 문서 이름이라 같은 회원은 한 번만 들어간다. 다른 회원과는 부딪히지 않는다.
  const own = ref.collection(SUB[collectionName]).doc(participantKey({ user_id: user.id }));
  const entry = { user_key: username, user_id: user.id, user_name: user.name, user_cell: user.cell_name ?? '',
    club_id: Number(clubId), parent_id: Number(data.id) };
  if (poll) await own.set({ ...entry, selected_option: value, voted_at: new Date().toISOString() });
  else if (value) {
    const record = { ...entry, userId: user.id, userName: user.name, cellName: user.cell_name ?? '', joined_at: new Date().toISOString() };
    const cap = capacityOf(data);
    // 정원이 있으면 트랜잭션으로 인원을 세어 동시에 신청해도 정원을 넘지 않게 한다.
    // 대기 중이었다면 참석으로 바뀌면서 대기 기록은 지운다.
    const waiting = ref.collection(WAITLIST).doc(own.id);
    if (cap) await db.runTransaction(async tx => {
      const [mine, all] = await Promise.all([tx.get(own), tx.get(ref.collection(SUB[collectionName]))]);
      if (!mine.exists && all.size >= cap) throw Object.assign(new Error('모집 인원이 찼습니다.'), { status: 409 });
      tx.set(own, record);
      tx.delete(waiting);
    });
    else {
      const batch = db.batch();
      batch.set(own, record);
      batch.delete(waiting);
      await batch.commit();
    }
  }
  else await own.delete();
  // 이전 방식으로 저장된 같은 회원 기록(아이디 키)이 남아 있으면 정리한다.
  const legacyKey = ref.collection(SUB[collectionName]).doc('key_' + username);
  if ((await legacyKey.get()).exists) await legacyKey.delete();
  if (poll) return { message: '투표가 반영되었습니다.' };
  // 취소로 자리가 나면 대기 순서대로 참석으로 바꾼다.
  if (!value) await promoteWaitlist(db, docId);
  const attendees = await participantsOf(db, collectionName, docId, { participation_v: PARTICIPATION_V });
  return { message: value ? '참석 신청되었습니다.' : '참석이 취소되었습니다.', is_attending: value, attendees };
}

// ---------------------------------------------------------------------------
// 대기 신청: 정원이 찬 일정에 줄을 선다. club_schedules/{id}/waitlist/id_{회원ID}
// 자리가 나면(참석 취소, 정원 증가) 먼저 신청한 순서대로 참석으로 바뀌고 카카오톡으로 알린다.
// ---------------------------------------------------------------------------
export const WAITLIST = 'waitlist';

export async function waitlistOf(db, docId) {
  const snap = await db.collection('club_schedules').doc(docId).collection(WAITLIST).orderBy('joined_at').get();
  return snap.docs.map(d => strip(d.data()));
}

export async function saveWaiting(db, docId, clubId, username, waiting) {
  if (!username) throw new Error('로그인이 필요합니다.');
  const ref = db.collection('club_schedules').doc(docId);
  const [target, profile] = await Promise.all([ref.get(), db.collection('users').doc(username).get()]);
  if (!target.exists || !profile.exists) throw new Error('대상 또는 회원을 찾을 수 없습니다.');
  const data = target.data(), user = profile.data();
  if (user.id == null || typeof user.name !== 'string') throw new Error('회원 정보를 확인해 주세요.');
  if (Number(data.club_id ?? data.clubId) !== Number(clubId)) throw new Error('다른 모임의 항목입니다.');
  if (user.role === 'guest' || user.is_guest) throw Object.assign(new Error('게스트는 대기 신청을 할 수 없습니다.'), { status: 403 });
  const end = scheduleTimes(data).endsAtMs;
  if (end === null || end <= Date.now() || data.is_closed || data.isClosed) throw new Error('이미 마감되었습니다.');
  if (typeof waiting !== 'boolean') throw new Error('대기 상태를 확인해 주세요.');
  if (!migrated(data)) await migrateParticipation(db, 'club_schedules', docId);
  const key = participantKey({ user_id: user.id });
  const waitRef = ref.collection(WAITLIST).doc(key);
  if (waiting) {
    await db.runTransaction(async tx => {
      const [mine, all] = await Promise.all([tx.get(ref.collection('attendance').doc(key)), tx.get(ref.collection('attendance'))]);
      if (mine.exists) throw Object.assign(new Error('이미 참석 신청했습니다.'), { status: 409 });
      const cap = capacityOf(data);
      if (!cap || all.size < cap) throw Object.assign(new Error('자리가 있습니다. 참석 신청을 눌러 주세요.'), { status: 409 });
      tx.set(waitRef, { user_key: username, user_id: user.id, user_name: user.name, user_cell: user.cell_name ?? '',
        userId: user.id, userName: user.name, cellName: user.cell_name ?? '', club_id: Number(clubId), parent_id: Number(data.id),
        joined_at: new Date().toISOString() });
    });
    // 대기 등록과 동시에 누군가 취소했다면 바로 참석으로 바꾼다.
    await promoteWaitlist(db, docId);
  } else await waitRef.delete();
  const [waitlist, attendees] = await Promise.all([waitlistOf(db, docId), participantsOf(db, 'club_schedules', docId, { participation_v: PARTICIPATION_V })]);
  const position = waitlist.findIndex(entry => Number(entry.user_id) === Number(user.id)) + 1;
  const promoted = waiting && attendees.some(entry => Number(entry.user_id) === Number(user.id));
  return {
    message: promoted ? '자리가 나서 바로 참석 신청되었습니다.' : waiting ? `대기 ${position}번으로 신청했습니다. 자리가 나면 자동으로 참석 처리됩니다.` : '대기를 취소했습니다.',
    is_waiting: position > 0, is_attending: promoted, waitlist, attendees,
  };
}

// 빈자리만큼 대기자를 참석으로 옮긴다. 정원이 없어졌으면 모두 옮긴다. 옮긴 사람에게는 카카오톡으로 알린다.
export async function promoteWaitlist(db, docId) {
  const ref = db.collection('club_schedules').doc(docId);
  // 대부분의 취소는 대기자가 없으므로 먼저 한 건만 확인하고, 있을 때만 트랜잭션으로 인원을 센다.
  if ((await ref.collection(WAITLIST).limit(1).get()).empty) return [];
  const moved = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data();
    const end = scheduleTimes(data).endsAtMs;
    if (end === null || end <= Date.now() || data.is_closed || data.isClosed) return null;
    const [attending, waiting] = await Promise.all([tx.get(ref.collection('attendance')), tx.get(ref.collection(WAITLIST).orderBy('joined_at').limit(100))]);
    if (waiting.empty) return null;
    const cap = capacityOf(data);
    const free = cap ? cap - attending.size : waiting.size;
    if (free <= 0) return null;
    const now = new Date().toISOString();
    const list = waiting.docs.slice(0, free);
    list.forEach(d => {
      tx.set(ref.collection('attendance').doc(d.id), { ...d.data(), joined_at: now, from_waitlist: true });
      tx.delete(d.ref);
    });
    return { data, entries: list.map(d => d.data()) };
  });
  if (!moved) return [];
  const ids = moved.entries.map(entry => Number(entry.user_id ?? entry.userId)).filter(Number.isFinite);
  if (ids.length) {
    const s = moved.data;
    await db.collection(OUTBOX).add(outboxEntry({
      type: 'schedule', action: 'promoted', club_id: Number(s.club_id ?? s.clubId), schedule_id: Number(s.id),
      title: s.title ?? '', event_date: s.event_date ?? '', location: s.location ?? '', fee_info: s.fee_info ?? '', attendee_ids: ids,
    }));
  }
  return moved.entries;
}

// 참석 한마디(예: "차량 2명 가능", "30분 늦어요"). 내 참석 기록의 note만 바꿔 신청 순서는 그대로 둔다.
export const NOTE_MAX = 40;
export async function saveAttendNote(db, docId, clubId, username, note) {
  if (!username) throw new Error('로그인이 필요합니다.');
  if (typeof note !== 'string') throw new Error('한마디를 확인해 주세요.');
  const text = note.replace(/\s+/g, ' ').trim();
  if (text.length > NOTE_MAX) throw new Error(`한마디는 ${NOTE_MAX}자까지 쓸 수 있습니다.`);
  const ref = db.collection('club_schedules').doc(docId);
  const [target, profile] = await Promise.all([ref.get(), db.collection('users').doc(username).get()]);
  if (!target.exists || !profile.exists) throw new Error('대상 또는 회원을 찾을 수 없습니다.');
  const data = target.data(), user = profile.data();
  if (Number(data.club_id ?? data.clubId) !== Number(clubId)) throw new Error('다른 모임의 항목입니다.');
  const end = scheduleTimes(data).endsAtMs;
  if (end === null || end <= Date.now()) throw new Error('이미 끝난 모임입니다.');
  if (!migrated(data)) await migrateParticipation(db, 'club_schedules', docId);
  const own = ref.collection('attendance').doc(participantKey({ user_id: user.id }));
  await db.runTransaction(async tx => {
    const mine = await tx.get(own);
    if (!mine.exists) throw Object.assign(new Error('참석 신청 후 남길 수 있습니다.'), { status: 409 });
    tx.update(own, { note: text });
  });
  const attendees = await participantsOf(db, 'club_schedules', docId, { participation_v: PARTICIPATION_V });
  return { message: text ? '한마디를 남겼습니다.' : '한마디를 지웠습니다.', note: text, attendees };
}
