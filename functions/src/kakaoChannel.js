import { randomInt, createHash, timingSafeEqual } from 'node:crypto';
import { OUTBOX } from './kakaoOutbox.js';
import { listThreads, readThread, sendMessage, managesClub } from './messages.js';
import { limitRequests } from './legacyAuth.js';
import { upcomingSchedules, attendingIds, mySchedules } from './mySchedules.js';
import { saveParticipation, participantsOf, saveWaiting } from './participation.js';
import { dayLabel } from './kakaoReminders.js';

// 카카오톡 채널 연동.
// - 계정 연결: 웹에서 받은 6자리 번호를 채널 대화창에 "연결 123456"으로 보내면 봇 사용자 키와 회원을 잇는다.
// - 채널 대화(오픈빌더 스킬): 메시지 확인·답장, 총무 문의, 다가오는 일정, 참석 신청·취소, 내 일정.
// - 알림(오픈빌더 이벤트 API): 모임 등록·변경·취소·전날 리마인더, 1:1 메시지. 채널 친구에게만 간다.
// 설정은 Secret MOYOUNG_KAKAO_CONFIG(JSON): botId, restApiKey, skillKey, eventName, channelUrl, channelName, siteUrl.
const LINKS = 'kakao_links', CODES = '_kakaoLinkCodes';
const CODE_MS = 10 * 60000, REPLY_MS = 30 * 60000;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const isGuest = user => user?.role === 'guest' || Boolean(user?.is_guest);
const squash = value => String(value ?? '').replace(/\s+/g, '').replace(/모영$/, '');
const cut = (text, max) => text.length > max ? text.slice(0, max - 1) + '…' : text;

export function readKakaoConfig(raw) {
  try { return typeof raw === 'string' ? JSON.parse(raw || '{}') : raw || {}; } catch { return {}; }
}
const siteOf = config => String(config.siteUrl || 'https://dfmc-moyoung.com').replace(/\/$/, '');
export const publicInfo = config => ({
  enabled: Boolean(config.skillKey), notify_enabled: Boolean(config.botId && config.restApiKey),
  channel_url: typeof config.channelUrl === 'string' ? config.channelUrl : '', channel_name: config.channelName || '모영 카카오톡 채널',
});

async function linkOf(db, username) {
  const snap = await db.collection(LINKS).doc(username).get();
  return snap.exists ? snap.data() : null;
}

// ---------------------------------------------------------------------------
// 웹(로그인 회원) API: /api/kakao/status, /link-code, /settings, /unlink
// ---------------------------------------------------------------------------
export async function handleKakaoApi(db, path, method, body, user, config) {
  if (!user || isGuest(user)) fail(403, '게스트는 카카오톡 알림을 쓸 수 없습니다.');
  const username = user.username;
  if (path === '/api/kakao/status' && method === 'GET') {
    const link = await linkOf(db, username);
    return { ...publicInfo(config), linked: Boolean(link), linked_at: link?.linked_at ?? null,
      notify_schedules: link ? link.notify_schedules !== false : true, notify_messages: link ? link.notify_messages !== false : true };
  }
  if (path === '/api/kakao/link-code' && method === 'POST') {
    if (!config.skillKey) fail(503, '카카오톡 채널 연결이 아직 준비되지 않았습니다.');
    const old = await db.collection(CODES).where('username', '==', username).get();
    await Promise.all(old.docs.map(d => d.ref.delete()));
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(randomInt(100000, 1000000));
      const expiresAt = new Date(Date.now() + CODE_MS);
      const created = await db.collection(CODES).doc(code).create({ username, user_id: user.id, expiresAt }).then(() => true, error => {
        if (error.code === 6) return false;
        throw error;
      });
      if (created) return { code, expires_at: expiresAt.toISOString(), ...publicInfo(config) };
    }
    fail(503, '잠시 후 다시 시도해 주세요.');
  }
  if (path === '/api/kakao/settings' && method === 'POST') {
    const ref = db.collection(LINKS).doc(username);
    if (!(await ref.get()).exists) fail(400, '카카오톡 채널을 먼저 연결해 주세요.');
    const update = {};
    for (const key of ['notify_schedules', 'notify_messages']) if (typeof body?.[key] === 'boolean') update[key] = body[key];
    if (!Object.keys(update).length) fail(400, '변경할 알림 설정을 확인해 주세요.');
    await ref.update(update);
    return { message: '알림 설정을 저장했습니다.', ...update };
  }
  if (path === '/api/kakao/unlink' && method === 'POST') {
    await db.collection(LINKS).doc(username).delete();
    return { message: '카카오톡 연결을 해제했습니다.' };
  }
  fail(404, '요청을 찾을 수 없습니다.');
}

// ---------------------------------------------------------------------------
// 채널 대화창(오픈빌더 스킬). 폴백 블록에 스킬을 연결해 모든 입력을 받는다. 5초 안에 답해야 한다.
// ---------------------------------------------------------------------------
const quick = labels => labels.slice(0, 10).map(item => typeof item === 'string'
  ? { label: cut(item, 14), action: 'message', messageText: item }
  : { label: cut(item.label, 14), action: 'message', messageText: item.text });
export const skillText = (text, replies = []) => ({ version: '2.0', template: {
  outputs: [{ simpleText: { text: cut(text, 1000) } }], ...(replies.length ? { quickReplies: quick(replies) } : {}) } });
const MENU = ['메시지', '문의', '일정', '내 일정', '투표', '공지', '도움말'];
const HELP = [
  '모영 카카오톡 채널입니다.',
  '· 메시지: 받은 1:1 메시지 보기',
  '· 문의: 모영 총무에게 문의하기',
  '· 일정: 다가오는 모임 보기',
  '· 참석 1 / 참석 취소 1: 목록 번호로 신청·취소',
  '· 대기 1 / 대기 취소 1: 정원이 찬 모임 대기',
  '· 내 일정: 신청한 모임 보기',
  '· 투표: 진행 중인 투표, "투표 1"로 선택지 보고 투표',
  '· 공지: 최신 교회 공지',
  '· 알림 끄기 / 알림 켜기',
  '· 연결 해제',
].join('\n');

const sameKey = (a, b) => {
  const left = Buffer.from(String(a || '')), right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
};

async function linkByBotKey(db, botUserKey) {
  const snap = await db.collection(LINKS).where('bot_user_key', '==', botUserKey).limit(1).get();
  return snap.docs[0] ?? null;
}

async function connect(db, code, botUserKey, plusfriendUserKey) {
  const ref = db.collection(CODES).doc(code);
  const result = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const data = snap.data();
    if (!data || data.expiresAt.toMillis() <= Date.now()) return null;
    tx.delete(ref);
    return data;
  });
  if (!result) return skillText('연결 번호가 맞지 않거나 만료되었습니다. 모영 > 내 정보 > 카카오톡 알림에서 새 번호를 받아 주세요.');
  const profile = await db.collection('users').doc(result.username).get();
  if (!profile.exists || profile.data().disabled || isGuest(profile.data())) return skillText('연결할 회원을 찾을 수 없습니다.');
  // 카카오 계정 하나는 회원 하나에만 연결한다.
  const others = await db.collection(LINKS).where('bot_user_key', '==', botUserKey).get();
  const batch = db.batch();
  others.docs.filter(d => d.id !== result.username).forEach(d => batch.delete(d.ref));
  batch.set(db.collection(LINKS).doc(result.username), {
    username: result.username, user_id: profile.data().id, bot_user_key: botUserKey, plusfriend_user_key: plusfriendUserKey || '',
    linked_at: new Date().toISOString(), notify_schedules: true, notify_messages: true, reply_to: null, last_list: [],
  });
  await batch.commit();
  return skillText(`${profile.data().name}님, 모영 계정과 연결되었습니다. 새 모임과 1:1 메시지를 이 대화방으로 알려 드립니다.`, MENU);
}

const sideLabel = (thread) => thread.side === 'member'
  ? `${thread.club_name} 총무`
  : `${thread.member_name}${thread.member_cell ? `(${thread.member_cell})` : ''}`;

async function showThreads(db, linkRef, user) {
  const { threads } = await listThreads(db, user);
  if (!threads.length) return skillText('아직 주고받은 메시지가 없습니다. 총무에게 물어볼 것이 있으면 "문의"를 눌러 주세요.', ['문의', '일정']);
  const top = [...threads].sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0)).slice(0, 5);
  await linkRef.update({ last_list: top.map(t => ({ club_id: t.club_id, member_id: t.member_id, side: t.side })) });
  const lines = top.map((t, i) => `${i + 1}. [${t.club_name}] ${sideLabel(t)}${t.unread ? ` · 새 메시지 ${t.unread}` : ''}\n   ${cut(t.last_message || '', 40)}`);
  return skillText(['메시지함', ...lines, '', '번호를 누르면 대화를 엽니다.'].join('\n'), [...top.map((_, i) => `대화 ${i + 1}`), '문의']);
}

async function openThread(db, linkRef, user, target) {
  const { thread, messages } = await readThread(db, user, target.club_id, target.side === 'manager' ? target.member_id : undefined);
  await linkRef.update({ reply_to: { club_id: thread.club_id, member_id: thread.member_id, side: thread.side, until: Date.now() + REPLY_MS } });
  const recent = messages.slice(-5).map(m => `${m.sender_side === 'manager' ? `${m.sender_name}(총무)` : m.sender_name}: ${cut(m.content, 120)}`);
  const title = thread.side === 'member' ? `[${thread.club_name}] 총무와의 대화` : `[${thread.club_name}] ${sideLabel(thread)}`;
  return skillText([title, ...(recent.length ? recent : ['아직 메시지가 없습니다.']), '', '이 대화방에 바로 입력하면 보내집니다(30분).'].join('\n'), ['대화 닫기', '메시지']);
}

const scheduleLine = (s, i, extra = '') => `${i + 1}. [${s.club_name}] ${s.title}${extra}\n   ${s.event_date}${s.location ? ` · ${s.location}` : ''}`;

// 다가오는 모임. 홈과 같이 모영마다 가장 임박한 1개만 보여 주고, 번호로 참석 신청할 수 있게 목록을 기억한다.
async function upcoming(db, linkRef, user) {
  const all = await upcomingSchedules(db);
  const byClub = new Map();
  for (const entry of all) if (!byClub.has(entry.item.club_id)) byClub.set(entry.item.club_id, entry);
  const list = [...byClub.values()].slice(0, 5);
  if (!list.length) return skillText('지금 모집 중인 모임이 없습니다.', MENU);
  const [mine, counts] = await Promise.all([
    attendingIds(db, user, list.map(entry => entry.doc)),
    Promise.all(list.map(entry => participantsOf(db, 'club_schedules', entry.doc.id, entry.doc.data()).then(a => a.length))),
  ]);
  await linkRef.update({ last_schedules: list.map(entry => ({ club_id: entry.item.club_id, schedule_id: entry.item.id })) });
  const lines = list.map((entry, i) => {
    const s = entry.item, count = `${counts[i]}${s.max_attendees ? `/${s.max_attendees}` : ''}명`;
    return scheduleLine(s, i, ` (${count}${mine.has(entry.doc.id) ? ' · 신청함' : ''})`);
  });
  const full = (entry, i) => entry.item.max_attendees && counts[i] >= Number(entry.item.max_attendees);
  const replies = list.map((entry, i) => mine.has(entry.doc.id) ? `참석 취소 ${i + 1}` : full(entry, i) ? `대기 ${i + 1}` : `참석 ${i + 1}`);
  return skillText(['다가오는 모임', ...lines, '', '"참석 1"처럼 번호를 보내면 신청됩니다.'].join('\n'), [...replies, '내 일정']);
}

// 진행 중인 투표. 마감이 가까운 순으로 5개, 번호로 선택지를 열고 "투표 1-2"처럼 바로 투표한다.
const kstLabel = ms => {
  const d = new Date(Number(ms) + 9 * 3600000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
const myBallot = (entries, user) => entries.find(e => String(e.user_id ?? e.userId) === String(user.id)
  || (e.user_key != null && String(e.user_key) === String(user.username)));

async function openPolls(db, linkRef, user, now = Date.now()) {
  const [snap, clubs] = await Promise.all([db.collection('club_polls').where('closesAtMs', '>', now).get(), db.collection('clubs').get()]);
  const clubMap = new Map(clubs.docs.map(d => [String(d.data().id ?? d.id), d.data()]));
  const list = snap.docs.filter(d => !d.data().is_closed && clubMap.has(String(d.data().club_id ?? d.data().clubId)))
    .sort((a, b) => a.data().closesAtMs - b.data().closesAtMs).slice(0, 5);
  if (!list.length) return skillText('지금 진행 중인 투표가 없습니다.', MENU);
  const ballots = await Promise.all(list.map(d => participantsOf(db, 'club_polls', d.id, d.data())));
  await linkRef.update({ last_polls: list.map(d => ({ club_id: Number(d.data().club_id ?? d.data().clubId), poll_id: Number(d.data().id) })) });
  const lines = list.map((d, i) => {
    const p = d.data(), club = clubMap.get(String(p.club_id ?? p.clubId));
    return `${i + 1}. [${club?.name ?? '모영'}] ${p.title ?? ''} (${ballots[i].length}명 참여${myBallot(ballots[i], user) ? ' · 투표함' : ''})\n   마감 ${kstLabel(p.closesAtMs)}`;
  });
  return skillText(['진행 중인 투표', ...lines, '', '"투표 1"처럼 번호를 보내면 선택지를 볼 수 있습니다.'].join('\n'), [...list.map((_, i) => `투표 ${i + 1}`), '일정']);
}

async function pollTarget(db, link, index) {
  const target = (link.last_polls || [])[index - 1];
  if (!target) return null;
  const snap = await db.collection('club_polls').doc(`poll_${target.poll_id}`).get();
  return snap.exists ? { target, poll: snap.data(), id: snap.id } : null;
}

async function showPoll(db, link, user, index) {
  const found = await pollTarget(db, link, index);
  if (!found) return skillText('투표 번호를 찾을 수 없습니다. "투표"를 다시 눌러 주세요.', ['투표']);
  const { poll, id } = found, options = Array.isArray(poll.options) ? poll.options : [];
  const ballots = await participantsOf(db, 'club_polls', id, poll);
  const mine = myBallot(ballots, user);
  const count = option => ballots.filter(b => (b.selected_option ?? b.selectedOption) === option).length;
  const lines = options.map((o, j) => `${j + 1}) ${o} (${count(o)}명)${mine && (mine.selected_option ?? mine.selectedOption) === o ? ' - 내 선택' : ''}`);
  return skillText([poll.title ?? '', poll.description ? cut(String(poll.description), 200) : null, `마감 ${kstLabel(poll.closesAtMs)}`, '', ...lines, '',
    '아래 선택지를 누르면 투표됩니다. 다시 누르면 바꿀 수 있습니다.'].filter(line => line !== null).join('\n'),
    [...options.slice(0, 9).map((o, j) => ({ label: o, text: `투표 ${index}-${j + 1}` })), '투표']);
}

async function vote(db, link, user, index, optionIndex) {
  const found = await pollTarget(db, link, index);
  if (!found) return skillText('투표 번호를 찾을 수 없습니다. "투표"를 다시 눌러 주세요.', ['투표']);
  const option = (found.poll.options || [])[optionIndex - 1];
  if (!option) return skillText('선택지 번호를 찾을 수 없습니다.', [`투표 ${index}`]);
  try {
    await saveParticipation(db, 'club_polls', found.id, found.target.club_id, user.username, option);
    return skillText(`"${option}"에 투표했습니다.\n${found.poll.title ?? ''}`, [`투표 ${index}`, '투표', '일정']);
  } catch (error) {
    if (/[가-힣]/.test(String(error?.message))) return skillText(error.message, ['투표']);
    throw error;
  }
}

// 홈 화면과 같은 기준의 최신 교회 공지 1개(숨김 처리한 공지 제외).
async function latestNotice(db, config) {
  const notice = (await db.collection('notices').get()).docs.map(d => d.data())
    .filter(n => n.is_active === undefined || n.is_active === 1)
    .map(n => ({ ...n, at: new Date(n.created_at || 0).getTime() || Number(n.id) || 0 }))
    .sort((a, b) => b.at - a.at)[0];
  if (!notice) return skillText('지금 올라온 교회 공지가 없습니다.', MENU);
  return skillText([`[교회 공지] ${notice.title ?? ''}`, '', cut(String(notice.content ?? ''), 700), notice.author_name ? `- ${notice.author_name}` : null, '', siteOf(config)]
    .filter(line => line !== null).join('\n'), ['일정', '내 일정']);
}

async function myList(db, linkRef, user) {
  const list = (await mySchedules(db, user)).slice(0, 9);
  if (!list.length) return skillText('신청한 모임이 없습니다. "일정"에서 다가오는 모임을 확인해 보세요.', ['일정']);
  await linkRef.update({ last_schedules: list.map(s => ({ club_id: s.club_id, schedule_id: s.id })) });
  return skillText(['신청한 모임', ...list.map((s, i) => scheduleLine(s, i)), '', '취소하려면 "참석 취소 1"처럼 보내 주세요.'].join('\n'),
    [...list.slice(0, 5).map((_, i) => `참석 취소 ${i + 1}`), '일정']);
}

async function attend(db, link, user, index, value) {
  const target = (link.last_schedules || [])[index - 1];
  if (!target) return skillText('모임 번호를 찾을 수 없습니다. "일정"을 다시 눌러 주세요.', ['일정', '내 일정']);
  try {
    const result = await saveParticipation(db, 'club_schedules', `sched_${target.schedule_id}`, target.club_id, user.username, value);
    const snap = await db.collection('club_schedules').doc(`sched_${target.schedule_id}`).get();
    const s = snap.data() ?? {};
    const count = `${result.attendees?.length ?? 0}${s.max_attendees ? `/${s.max_attendees}` : ''}명`;
    return skillText(`${value ? '참석 신청했습니다' : '참석을 취소했습니다'}.\n${s.title ?? ''}\n${s.event_date ?? ''}\n현재 ${count}`, ['내 일정', '일정']);
  } catch (error) {
    // 참석 저장의 오류 문구(마감, 정원 초과 등)는 그대로 보여 준다. 정원이 찼으면 대기를 권한다.
    if (error?.status === 409 && value) return skillText(`${error.message} "대기 ${index}"를 보내면 자리가 날 때 자동으로 신청됩니다.`, [`대기 ${index}`, '일정']);
    if (/[가-힣]/.test(String(error?.message))) return skillText(error.message, ['일정', '내 일정']);
    throw error;
  }
}

async function waitFor(db, link, user, index, value) {
  const target = (link.last_schedules || [])[index - 1];
  if (!target) return skillText('모임 번호를 찾을 수 없습니다. "일정"을 다시 눌러 주세요.', ['일정', '내 일정']);
  try {
    const result = await saveWaiting(db, `sched_${target.schedule_id}`, target.club_id, user.username, value);
    return skillText(result.message, result.is_attending ? ['내 일정', '일정'] : value ? [`대기 취소 ${index}`, '일정'] : ['일정']);
  } catch (error) {
    if (/[가-힣]/.test(String(error?.message))) return skillText(error.message, ['일정', '내 일정']);
    throw error;
  }
}

export async function handleKakaoSkill(db, body, config, providedKey) {
  if (!config.skillKey) fail(503, '카카오톡 채널 연동이 설정되지 않았습니다.');
  if (!sameKey(providedKey, config.skillKey)) fail(403, '허용되지 않은 요청입니다.');
  const request = body?.userRequest ?? {};
  const botUserKey = String(request.user?.id ?? '');
  if (!botUserKey || botUserKey.length > 100) fail(400, '사용자 정보를 확인할 수 없습니다.');
  const plusfriendUserKey = String(request.user?.properties?.plusfriendUserKey ?? '');
  try {
    await limitRequests(db, 'kakao:' + createHash('sha256').update(botUserKey).digest('hex'), 60, 60000);
    return await converse(db, request, config, botUserKey, plusfriendUserKey);
  } catch (error) {
    // 스킬은 항상 말풍선으로 답한다. 업무 오류 문구만 보여 주고 나머지는 감춘다.
    if (error?.status && error.status < 500) return skillText(error.message, MENU);
    console.error('Kakao skill error', error);
    return skillText('잠시 후 다시 시도해 주세요.', MENU);
  }
}

async function converse(db, request, config, botUserKey, plusfriendUserKey) {
  const raw = String(request.utterance ?? '').trim();
  const said = raw.replace(/\s+/g, ' ');
  const connectMatch = said.match(/^연결\s?(\d{6})$/);
  if (connectMatch) return connect(db, connectMatch[1], botUserKey, plusfriendUserKey);
  const linkDoc = await linkByBotKey(db, botUserKey);
  if (!linkDoc) return skillText('먼저 모영 계정을 연결해 주세요.\n모영 웹 > 내 정보 > 카카오톡 알림에서 연결 번호를 받은 뒤 "연결 123456"처럼 보내 주세요.'
    + `\n${siteOf(config)}`);
  const link = linkDoc.data();
  const profile = await db.collection('users').doc(link.username).get();
  const user = profile.exists ? { ...profile.data(), username: profile.id } : null;
  if (!user || user.disabled || isGuest(user) || user.id !== link.user_id) {
    await linkDoc.ref.delete();
    return skillText('연결된 회원 정보를 찾을 수 없어 연결을 해제했습니다. 다시 연결해 주세요.');
  }
  const send = async (target, content) => {
    await sendMessage(db, user, target.club_id, { content, member_id: target.side === 'manager' ? target.member_id : undefined }, 'kakao');
    await linkDoc.ref.update({ reply_to: { ...target, until: Date.now() + REPLY_MS } });
    const club = (await db.collection('clubs').doc(String(target.club_id)).get()).data();
    const to = target.side === 'manager' ? '구성원에게' : `${club?.name ?? ''} 총무에게`;
    return skillText(`${to} 보냈습니다. 이어서 입력하면 같은 대화로 보내집니다.`, ['대화 닫기', '메시지']);
  };

  if (['도움말', '시작', '메뉴', '처음으로'].includes(said)) return skillText(HELP, MENU);
  if (['공지', '교회 공지', '공지사항'].includes(said)) return await latestNotice(db, config);
  if (['투표', '투표 목록'].includes(said)) return await openPolls(db, linkDoc.ref, user);
  const voteMatch = said.match(/^투표\s?(\d)-(\d{1,2})$/);
  if (voteMatch) return await vote(db, link, user, Number(voteMatch[1]), Number(voteMatch[2]));
  const pollMatch = said.match(/^투표\s?(\d)$/);
  if (pollMatch) return await showPoll(db, link, user, Number(pollMatch[1]));
  if (['메시지', '메시지함', '받은 메시지'].includes(said)) return await showThreads(db, linkDoc.ref, user);
  const open = said.match(/^대화\s?(\d)$/);
  if (open) {
    const target = (link.last_list || [])[Number(open[1]) - 1];
    if (!target) return skillText('대화 번호를 찾을 수 없습니다. "메시지"를 다시 눌러 주세요.', ['메시지']);
    return await openThread(db, linkDoc.ref, user, target);
  }
  if (said === '대화 닫기') {
    await linkDoc.ref.update({ reply_to: null });
    return skillText('대화를 닫았습니다.', MENU);
  }
  const reply = raw.match(/^답장\s+([\s\S]+)$/);
  if (reply) {
    if (!link.reply_to) return skillText('답장할 대화가 없습니다. "메시지"에서 대화를 먼저 열어 주세요.', ['메시지']);
    return await send(link.reply_to, reply[1]);
  }
  if (said === '문의') {
    const clubs = (await db.collection('clubs').get()).docs.map(d => d.data())
      .filter(c => Array.isArray(c.manager_ids ?? c.managerIds) && (c.manager_ids ?? c.managerIds).length && !managesClub(c, user))
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ko'));
    if (!clubs.length) return skillText('문의할 수 있는 모영이 없습니다.', MENU);
    return skillText('어느 모영 총무에게 문의할까요?', clubs.map(c => ({ label: c.name, text: `문의 ${c.name}` })));
  }
  const ask = said.match(/^문의 (.+)$/);
  if (ask) {
    const club = (await db.collection('clubs').get()).docs.map(d => d.data()).find(c => squash(c.name) === squash(ask[1]));
    if (!club) return skillText('모영 이름을 찾을 수 없습니다. "문의"를 눌러 목록에서 골라 주세요.', ['문의']);
    if (managesClub(club, user)) return skillText('내가 총무인 모영입니다. "메시지"에서 받은 문의를 확인해 주세요.', ['메시지']);
    return await openThread(db, linkDoc.ref, user, { club_id: Number(club.id), member_id: Number(user.id), side: 'member' });
  }
  if (['일정', '모임', '다가오는 모임'].includes(said)) return await upcoming(db, linkDoc.ref, user);
  if (['내 일정', '내일정', '신청한 모임', '내 모임'].includes(said)) return await myList(db, linkDoc.ref, user);
  const attendMatch = said.match(/^(참석 취소|취소|참석)\s?(\d)$/);
  if (attendMatch) return await attend(db, link, user, Number(attendMatch[2]), attendMatch[1] === '참석');
  const waitMatch = said.match(/^(대기 취소|대기)\s?(\d)$/);
  if (waitMatch) return await waitFor(db, link, user, Number(waitMatch[2]), waitMatch[1] === '대기');
  if (said === '알림 끄기' || said === '알림 켜기') {
    const on = said === '알림 켜기';
    await linkDoc.ref.update({ notify_schedules: on, notify_messages: on });
    return skillText(on ? '모임·메시지 알림을 켰습니다.' : '모임·메시지 알림을 껐습니다. 다시 받으려면 "알림 켜기"를 보내 주세요.', MENU);
  }
  if (said === '연결 해제') {
    await linkDoc.ref.delete();
    return skillText('모영 계정 연결을 해제했습니다.');
  }
  // 대화를 연 뒤 30분 안의 일반 입력은 그 대화로 보낸다.
  if (raw && link.reply_to && Number(link.reply_to.until) > Date.now()) return await send(link.reply_to, raw);
  return skillText(HELP, MENU);
}

// ---------------------------------------------------------------------------
// 알림 발송(이벤트 API). 대기열 문서 하나를 한 번만 처리한다.
// ---------------------------------------------------------------------------
// 이벤트 블록의 응답은 관리자센터에서 {{#current.event.data.title}}, text, link로 만든다. 값은 모두 문자열이다.
export function eventApiSender(config, fetchImpl = fetch) {
  if (!config.botId || !config.restApiKey) return null;
  return async (botUserKeys, data) => {
    let sent = 0, failed = 0;
    for (let i = 0; i < botUserKeys.length; i += 100) {
      const chunk = botUserKeys.slice(i, i + 100);
      try {
        const response = await fetchImpl(`https://bot-api.kakao.com/v2/bots/${encodeURIComponent(config.botId).replace(/%21/g, '!')}/talk`, {
          method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `KakaoAK ${config.restApiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: { name: config.eventName || 'moyoung_notice', data }, user: chunk.map(id => ({ type: 'botUserKey', id })) }),
        });
        const result = await response.json().catch(() => ({}));
        if (response.ok && result.status === 'SUCCESS') sent += chunk.length;
        else {
          failed += chunk.length;
          console.error('Kakao event failed', response.status, result.status, String(result.message ?? '').slice(0, 200));
        }
      } catch (error) {
        failed += chunk.length;
        console.error('Kakao event error', error?.message);
      }
    }
    return { sent, failed };
  };
}

async function linksByUserIds(db, ids, flag) {
  const unique = [...new Set(ids.map(Number).filter(Number.isFinite))];
  const snaps = await Promise.all(Array.from({ length: Math.ceil(unique.length / 30) }, (_, i) =>
    db.collection(LINKS).where('user_id', 'in', unique.slice(i * 30, i * 30 + 30)).get()));
  return snaps.flatMap(s => s.docs).filter(d => d.data()[flag] !== false && d.data().bot_user_key);
}

function scheduleNotice(item, club, config) {
  const name = club?.name ?? '모영';
  const title = { created: `[${name}] 새 모임`, updated: `[${name}] 모임 변경`, cancelled: `[${name}] 모임 취소`,
    reminder: `[${name}] ${dayLabel(item.starts_at_ms)} 모임`, promoted: `[${name}] 참석 확정` }[item.action] ?? `[${name}] 모임 안내`;
  const lines = [item.title, `일시: ${item.event_date}`];
  if (item.location) lines.push(`장소: ${item.location}`);
  if (item.fee_info) lines.push(`회비: ${item.fee_info}`);
  if (item.max_attendees) lines.push(`모집: ${item.max_attendees}명`);
  if (item.action === 'created' && item.repeat_count > 1) lines.push(`매주 같은 시간 ${item.repeat_count}회 열립니다.`);
  if (item.action === 'updated' && item.changes?.length) lines.push(`변경: ${item.changes.join(', ')}`);
  if (item.action === 'cancelled') lines.push('신청하신 모임이 취소되었습니다.');
  if (item.action === 'reminder') lines.push('신청하신 모임을 잊지 마세요. 못 오시면 "내 일정"에서 취소해 주세요.');
  if (item.action === 'promoted') lines.push('대기하신 모임에 자리가 나서 참석으로 신청되었습니다. 못 오시면 취소해 주세요.');
  // 취소된 일정은 카드가 없으므로 모영 화면으로, 나머지는 그 일정 카드로 바로 연다.
  const focus = item.action !== 'cancelled' && item.schedule_id ? `&schedule=${item.schedule_id}` : '';
  return { title, text: cut(lines.join('\n'), 380), link: `${siteOf(config)}/?club=${item.club_id}${focus}` };
}

export async function deliverOutbox(db, id, { send, config = {} }) {
  const ref = db.collection(OUTBOX).doc(id);
  const item = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().status !== 'pending') return null;
    tx.update(ref, { status: 'sending', started_at: new Date().toISOString() });
    return snap.data();
  });
  if (!item) return null;
  const finish = fields => ref.update({ ...fields, finished_at: new Date().toISOString() }).then(() => fields);
  try {
    if (!send) return await finish({ status: 'skipped', reason: 'not_configured' });
    const club = item.club_id != null ? (await db.collection('clubs').doc(String(item.club_id)).get()).data() : null;
    let links = [], data;
    if (item.type === 'schedule') {
      // 취소·리마인더·대기 승격은 해당 신청자에게만, 등록·변경은 모임 알림을 켠 모두에게.
      links = ['cancelled', 'reminder', 'promoted'].includes(item.action)
        ? await linksByUserIds(db, item.attendee_ids || [], 'notify_schedules')
        : (await db.collection(LINKS).where('notify_schedules', '==', true).get()).docs;
      data = scheduleNotice(item, club, config);
    } else if (item.type === 'message') {
      const toMember = item.sender_side === 'manager';
      const ids = toMember ? [item.member_id] : (club?.manager_ids ?? club?.managerIds ?? []);
      links = await linksByUserIds(db, ids, 'notify_messages');
      const from = toMember ? `${item.sender_name}(총무)` : `${item.sender_name}${item.sender_cell ? `(${item.sender_cell})` : ''}`;
      data = { title: toMember ? `[${club?.name ?? '모영'}] 총무 메시지` : `[${club?.name ?? '모영'}] 새 문의`,
        text: cut(`${from}: ${item.content ?? ''}\n\n이 대화방에 바로 입력하면 답장됩니다(30분).`, 380), link: `${siteOf(config)}/?club=${item.club_id}&msg=${toMember ? 'me' : item.member_id}` };
      // 알림을 받은 사람이 곧바로 답장할 수 있게 대화 대상을 맞춘다.
      const until = Date.now() + REPLY_MS;
      await Promise.all(links.map(d => d.ref.update({ reply_to: { club_id: Number(item.club_id), member_id: Number(item.member_id),
        side: toMember ? 'member' : 'manager', until } })));
    } else if (item.type === 'notice') {
      // 교회 공지: 관리자가 보내기로 고른 공지만, 모임 알림을 켠 모두에게.
      links = (await db.collection(LINKS).where('notify_schedules', '==', true).get()).docs;
      data = { title: cut(`[교회 공지] ${item.title ?? ''}`, 60), text: cut(String(item.content ?? '') || String(item.title ?? ''), 380), link: siteOf(config) };
    } else return await finish({ status: 'skipped', reason: 'unknown_type' });
    const keys = [...new Set(links.filter(d => Number(d.data().user_id) !== Number(item.actor_id ?? item.sender_id)).map(d => d.data().bot_user_key))];
    if (!keys.length) return await finish({ status: 'skipped', reason: 'no_recipients' });
    const result = await send(keys, data);
    return await finish({ status: result.failed && !result.sent ? 'failed' : 'sent', sent: result.sent, failed: result.failed });
  } catch (error) {
    console.error('Kakao outbox error', id, error?.message);
    return finish({ status: 'failed', error: String(error?.message ?? '').slice(0, 200) });
  }
}
