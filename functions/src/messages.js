import { FieldValue } from 'firebase-admin/firestore';
import { OUTBOX, outboxEntry } from './kakaoOutbox.js';
import { participantsOf } from './participation.js';

// 총무↔구성원 1:1 대화. 대화방은 모영×구성원마다 하나이며, 그 모영 총무진이 함께 보고 답한다.
// club_threads/{모영ID}_{구성원ID}, 메시지는 club_threads/{id}/messages/{메시지ID}
// 구성원은 자기 대화만, 총무(manager_ids에 있는 회원)는 자기 모영 대화 전체를 본다.
// 전체·서버 관리자라도 총무 명단에 없으면 남의 대화를 읽지 않는다.
export const MAX_MESSAGE = 1000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const isGuest = user => user?.role === 'guest' || Boolean(user?.is_guest);
const managerIdsOf = club => {
  const ids = club?.manager_ids ?? club?.managerIds;
  return Array.isArray(ids) ? ids.map(String) : [];
};
export const managesClub = (club, user) => Boolean(user) && !isGuest(user) && managerIdsOf(club).includes(String(user.id));
export const threadIdOf = (clubId, memberId) => `${Number(clubId)}_${Number(memberId)}`;
const preview = text => text.length > 80 ? text.slice(0, 80) + '…' : text;

function cleanContent(value) {
  const text = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
  if (!text) fail(400, '보낼 내용을 입력해 주세요.');
  if (text.length > MAX_MESSAGE) fail(400, `메시지는 ${MAX_MESSAGE}자까지 보낼 수 있습니다.`);
  return text;
}

async function clubOf(db, clubId) {
  const snap = await db.collection('clubs').doc(String(Number(clubId))).get();
  if (!snap.exists) fail(404, '모영을 찾을 수 없습니다.');
  return snap.data();
}

async function memberById(db, memberId) {
  const id = Number(memberId);
  if (!Number.isFinite(id)) fail(400, '대상 성도를 확인해 주세요.');
  const snap = await db.collection('users').where('id', '==', id).limit(1).get();
  const member = snap.docs[0]?.data();
  if (!member || member.disabled || isGuest(member)) fail(404, '대상 성도를 찾을 수 없습니다.');
  return member;
}

// 보는 사람 기준 대화 요약. side: 내가 이 대화에서 구성원인지 총무인지.
const summarize = (data, side, club) => ({
  id: threadIdOf(data.club_id, data.member_id),
  club_id: Number(data.club_id), club_name: club?.name ?? data.club_name ?? '', club_icon: club?.icon ?? '', manager_names: club?.manager_names ?? '',
  member_id: Number(data.member_id), member_name: data.member_name ?? '', member_cell: data.member_cell ?? '',
  last_message: data.last_message ?? '', last_at: data.last_at ?? data.created_at ?? '', last_sender_side: data.last_sender_side ?? '',
  side, unread: Number(side === 'member' ? data.member_unread : data.manager_unread) || 0,
  // 상대가 아직 읽지 않은 내 메시지 수. 0이면 내 마지막 메시지를 읽은 것이다.
  other_unread: Number(side === 'member' ? data.manager_unread : data.member_unread) || 0,
});

// 내 대화 목록. 구성원으로서의 대화 + 내가 총무인 모영의 대화.
export async function listThreads(db, user) {
  if (!user || isGuest(user)) fail(403, '게스트는 메시지를 사용할 수 없습니다.');
  // 모영 목록은 홈과 같이 작다. 총무 ID가 숫자·문자 어느 쪽으로 저장돼 있어도 찾도록 전체 목록에서 고른다.
  const [mine, allClubs] = await Promise.all([
    db.collection('club_threads').where('member_id', '==', Number(user.id)).get(),
    db.collection('clubs').get(),
  ]);
  const clubMap = new Map(allClubs.docs.map(d => [String(d.data().id ?? d.id), d.data()]));
  const managedIds = allClubs.docs.filter(d => managesClub(d.data(), user)).map(d => Number(d.data().id ?? d.id));
  const inbox = await Promise.all(managedIds.map(id => db.collection('club_threads').where('club_id', '==', id).get()));
  const threads = [
    // 내가 총무가 된 모영의 예전 문의는 문의함 쪽에서 본다.
    ...mine.docs.filter(d => !managedIds.includes(Number(d.data().club_id))).map(d => summarize(d.data(), 'member', clubMap.get(String(d.data().club_id)))),
    ...inbox.flatMap(snap => snap.docs.map(d => summarize(d.data(), 'manager', clubMap.get(String(d.data().club_id))))),
  ].sort((a, b) => String(b.last_at).localeCompare(String(a.last_at)));
  // 새 문의를 시작할 수 있는 모영: 총무가 있고 내가 총무가 아닌 곳.
  const clubs = [...clubMap.values()].map(c => ({ id: Number(c.id), name: c.name ?? '', icon: c.icon ?? '',
    manager_names: c.manager_names ?? '', has_managers: managerIdsOf(c).length > 0, is_manager: managedIds.includes(Number(c.id)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  return { threads, unread: threads.reduce((sum, t) => sum + t.unread, 0), clubs, managed_club_ids: managedIds };
}

export async function unreadCount(db, user) {
  if (!user || isGuest(user)) return { unread: 0 };
  const { unread } = await listThreads(db, user);
  return { unread };
}

// 대화 상대와 권한을 정한다. 총무는 자기 모영의 어떤 구성원과도, 구성원은 자기 대화만.
async function resolveThread(db, user, clubId, memberId, sending = false) {
  if (!user || isGuest(user)) fail(403, '게스트는 메시지를 사용할 수 없습니다.');
  const club = await clubOf(db, clubId);
  const asManager = managesClub(club, user);
  const targetId = memberId === undefined || memberId === null || memberId === '' ? Number(user.id) : Number(memberId);
  if (targetId === Number(user.id)) {
    if (asManager) fail(400, '총무는 자기 모영 문의함에서 구성원을 골라 보내 주세요.');
    if (sending && !managerIdsOf(club).length) fail(400, '이 모영에는 아직 총무가 없습니다.');
    return { club, side: 'member', member: user };
  }
  if (!asManager) fail(403, '자기 대화만 볼 수 있습니다.');
  const member = await memberById(db, targetId);
  if (managerIdsOf(club).includes(String(member.id))) fail(400, '같은 모영 총무끼리는 메시지를 보낼 수 없습니다.');
  return { club, side: 'manager', member };
}

export async function readThread(db, user, clubId, memberId, { markRead = true } = {}) {
  const { club, side, member } = await resolveThread(db, user, clubId, memberId);
  const ref = db.collection('club_threads').doc(threadIdOf(clubId, member.id));
  const [snap, messages] = await Promise.all([ref.get(), ref.collection('messages').orderBy('created_at', 'desc').limit(100).get()]);
  const unreadField = side === 'member' ? 'member_unread' : 'manager_unread';
  if (markRead && snap.exists && Number(snap.data()[unreadField]) > 0) await ref.update({ [unreadField]: 0 });
  const data = snap.exists ? snap.data() : { club_id: Number(clubId), member_id: Number(member.id), member_name: member.name, member_cell: member.cell_name ?? '' };
  return {
    thread: summarize({ ...data, [unreadField]: 0 }, side, club),
    messages: messages.docs.map(d => d.data()).reverse(),
  };
}

// 대화 요약·메시지·카카오톡 알림 대기열을 한 batch에 담는다.
function addMessage(db, batch, user, clubId, side, member, content, via) {
  const ref = db.collection('club_threads').doc(threadIdOf(clubId, member.id));
  const now = new Date().toISOString();
  const message = {
    id: Date.now() * 1000 + Math.floor(Math.random() * 1000), club_id: Number(clubId), member_id: Number(member.id),
    sender_id: Number(user.id), sender_name: user.name ?? '', sender_side: side, content, via, created_at: now,
  };
  batch.set(ref, {
    club_id: Number(clubId), member_id: Number(member.id), member_name: member.name ?? '', member_cell: member.cell_name ?? '',
    last_message: preview(content), last_at: now, last_sender_side: side, updated_at: now,
    [side === 'member' ? 'manager_unread' : 'member_unread']: FieldValue.increment(1),
    [side === 'member' ? 'member_unread' : 'manager_unread']: 0,
  }, { merge: true });
  batch.set(ref.collection('messages').doc(String(message.id)), message);
  batch.set(db.collection(OUTBOX).doc(), outboxEntry({ type: 'message', club_id: Number(clubId), member_id: Number(member.id),
    message_id: message.id, sender_id: Number(user.id), sender_name: user.name ?? '', sender_cell: user.cell_name ?? '',
    sender_side: side, content: content.slice(0, 300) }));
  return message;
}

// 메시지를 보내고 대화 요약·안 읽은 수를 함께 갱신한다. 카카오톡 알림은 발송 대기열에 남긴다.
export async function sendMessage(db, user, clubId, body = {}, via = 'web') {
  const content = cleanContent(body.content ?? body.message);
  const { side, member } = await resolveThread(db, user, clubId, body.member_id ?? body.memberId, true);
  const batch = db.batch();
  const message = addMessage(db, batch, user, clubId, side, member, content, via);
  await batch.commit();
  return { message: '메시지를 보냈습니다.', item: message };
}

// 총무가 한 일정의 참석자들에게 같은 내용을 1:1 메시지로 보낸다(장소 변경, 준비물 안내 등).
// 게스트·비활성 회원·같은 모영 총무는 빼고, 받는 사람마다 각자의 대화방에 남긴다.
export async function messageAttendees(db, user, clubId, scheduleId, body = {}) {
  const text = cleanContent(body.content ?? body.message);
  const club = await clubOf(db, clubId);
  if (!managesClub(club, user)) fail(403, '모영 총무만 참석자에게 메시지를 보낼 수 있습니다.');
  const docId = `sched_${Number(scheduleId)}`;
  const snap = await db.collection('club_schedules').doc(docId).get();
  if (!snap.exists || Number(snap.data().club_id ?? snap.data().clubId) !== Number(clubId)) fail(404, '일정을 찾을 수 없습니다.');
  const schedule = snap.data();
  const attendees = await participantsOf(db, 'club_schedules', docId, schedule);
  const ids = [...new Set(attendees.map(a => Number(a.user_id ?? a.userId)).filter(Number.isFinite))];
  const managers = managerIdsOf(club);
  const users = (await Promise.all(Array.from({ length: Math.ceil(ids.length / 30) }, (_, i) =>
    db.collection('users').where('id', 'in', ids.slice(i * 30, i * 30 + 30)).get()))).flatMap(s => s.docs.map(d => d.data()));
  const targets = users.filter(u => !isGuest(u) && !u.disabled && !managers.includes(String(u.id)) && Number(u.id) !== Number(user.id));
  if (!targets.length) fail(400, '메시지를 받을 참석자가 없습니다.');
  const content = cleanContent(`[${schedule.title ?? '모임'}] ${text}`.slice(0, MAX_MESSAGE));
  // batch 하나에 최대 500건. 한 사람당 3건(대화방·메시지·알림)이라 150명씩 나눈다.
  for (let i = 0; i < targets.length; i += 150) {
    const batch = db.batch();
    targets.slice(i, i + 150).forEach(member => addMessage(db, batch, user, clubId, 'manager', member, content, 'web'));
    await batch.commit();
  }
  return { message: `참석자 ${targets.length}명에게 보냈습니다.`, sent: targets.length, skipped: ids.length - targets.length };
}

// 총무가 새 메시지를 보낼 수 있는 구성원 목록(게스트·비활성·같은 모영 총무 제외).
export async function messageTargets(db, user, clubId) {
  const club = await clubOf(db, clubId);
  if (!managesClub(club, user)) fail(403, '모영 총무 권한이 필요합니다.');
  const managers = managerIdsOf(club);
  const users = await db.collection('users').get();
  return { members: users.docs.map(d => d.data())
    .filter(u => !isGuest(u) && !u.disabled && u.id != null && !managers.includes(String(u.id)))
    .map(u => ({ id: u.id, name: u.name ?? '', cell_name: u.cell_name ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ko')) };
}
