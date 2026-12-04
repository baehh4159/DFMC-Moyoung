import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, X, Send, ChevronRight, Search, PenSquare, Users } from 'lucide-react';
import { User, MessageThread, MessageItem, MessageClubOption } from '../types';
import { linkify } from '../utils/linkify';
import { useDraft } from '../utils/draft';

// 총무↔구성원 1:1 메시지.
// 구성원: 모영 총무에게 문의하고 자기 대화만 본다.
// 총무: 자기 모영에 온 문의를 모두 보고 답하며, 구성원을 골라 먼저 보낼 수 있다.
interface MessagesSheetProps {
  user: User;
  focusClubId?: number | null;
  // 총무가 참석자 이름을 눌러 열면 그 성도와의 대화로 바로 간다.
  focusMember?: { id: number; name: string; cell?: string };
  onClose: () => void;
  onUnreadChange?: (count: number) => void;
}

type View =
  | { name: 'list' }
  | { name: 'thread'; clubId: number; memberId?: number; title: string; sub?: string }
  | { name: 'pick-club' }
  | { name: 'pick-member'; clubId: number };

const json = async (res: Response) => {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '요청을 처리하지 못했습니다.');
  return data;
};

const timeLabel = (iso: string) => {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '';
  const diff = Date.now() - t.getTime();
  if (diff < 60000) return '방금';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전`;
  const sameDay = new Date().toDateString() === t.toDateString();
  if (sameDay) return t.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  return `${t.getMonth() + 1}.${t.getDate()}`;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' });

const threadTitle = (t: MessageThread) => t.side === 'member' ? `${t.club_name} 총무` : t.member_name;
const threadSub = (t: MessageThread) => t.side === 'member' ? (t.manager_names || '총무에게 문의') : `${t.club_name}${t.member_cell ? ` · ${t.member_cell}` : ''}`;

export const MessagesSheet: React.FC<MessagesSheetProps> = ({ user, focusClubId = null, focusMember, onClose, onUnreadChange }) => {
  const [view, setView] = useState<View>(() => focusClubId && focusMember
    ? { name: 'thread', clubId: focusClubId, memberId: focusMember.id, title: focusMember.name, sub: focusMember.cell }
    : { name: 'list' });
  const [threads, setThreads] = useState<MessageThread[] | null>(null);
  const [clubs, setClubs] = useState<MessageClubOption[]>([]);
  const [managed, setManaged] = useState<number[]>([]);
  const [filterClub, setFilterClub] = useState<number | null>(focusClubId);
  const [error, setError] = useState('');

  const loadList = useCallback(async () => {
    try {
      const data = await json(await fetch('/api/messages'));
      setThreads(data.threads || []);
      setClubs(data.clubs || []);
      setManaged(data.managed_club_ids || []);
      onUnreadChange?.(Number(data.unread) || 0);
      return data;
    } catch (e: any) {
      setError(e.message);
      setThreads([]);
      return null;
    }
  }, [onUnreadChange]);

  // 모영 화면에서 열면: 구성원은 그 모영 총무와의 대화로, 총무는 그 모영 문의함으로 바로 간다.
  useEffect(() => {
    loadList().then(data => {
      if (!data || !focusClubId || focusMember) return;
      const club = (data.clubs || []).find((c: MessageClubOption) => c.id === focusClubId);
      if (club && !club.is_manager && club.has_managers) setView({ name: 'thread', clubId: club.id, title: `${club.name} 총무`, sub: club.manager_names });
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadList, focusClubId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const back = () => { setView({ name: 'list' }); void loadList(); };

  return (
    <div className="sheet-overlay" onClick={onClose}>
      <div className="sheet" onClick={e => e.stopPropagation()} role="dialog" aria-label="메시지">
        {view.name === 'list' && (
          <ThreadList
            threads={threads}
            clubs={clubs}
            managed={managed}
            filterClub={filterClub}
            error={error}
            onFilter={setFilterClub}
            onClose={onClose}
            onOpen={t => setView({ name: 'thread', clubId: t.club_id, memberId: t.side === 'manager' ? t.member_id : undefined, title: threadTitle(t), sub: threadSub(t) })}
            onAsk={() => setView({ name: 'pick-club' })}
            onWrite={clubId => setView({ name: 'pick-member', clubId })}
          />
        )}
        {view.name === 'thread' && (
          <ThreadView user={user} clubId={view.clubId} memberId={view.memberId} title={view.title} sub={view.sub} onBack={back} onClose={onClose} />
        )}
        {view.name === 'pick-club' && (
          <ClubPicker
            clubs={clubs.filter(c => c.has_managers && !c.is_manager)}
            onBack={back}
            onPick={c => setView({ name: 'thread', clubId: c.id, title: `${c.name} 총무`, sub: c.manager_names })}
          />
        )}
        {view.name === 'pick-member' && (
          <MemberPicker
            clubId={view.clubId}
            clubName={clubs.find(c => c.id === view.clubId)?.name || ''}
            onBack={back}
            onPick={m => setView({ name: 'thread', clubId: view.clubId, memberId: m.id, title: m.name, sub: `${clubs.find(c => c.id === view.clubId)?.name || ''}${m.cell_name ? ` · ${m.cell_name}` : ''}` })}
          />
        )}
      </div>
    </div>
  );
};

const ThreadList: React.FC<{
  threads: MessageThread[] | null; clubs: MessageClubOption[]; managed: number[]; filterClub: number | null; error: string;
  onFilter: (id: number | null) => void; onClose: () => void; onOpen: (t: MessageThread) => void; onAsk: () => void; onWrite: (clubId: number) => void;
}> = ({ threads, clubs, managed, filterClub, error, onFilter, onClose, onOpen, onAsk, onWrite }) => {
  const [q, setQ] = useState('');
  const query = q.trim();
  const visible = (threads || []).filter(t => !filterClub || t.club_id === filterClub)
    .filter(t => !query || [t.member_name, t.club_name, t.member_cell, t.last_message].some(v => (v || '').includes(query)));
  const showSearch = (threads || []).length > 5;
  const inbox = visible.filter(t => t.side === 'manager');
  const mine = visible.filter(t => t.side === 'member');
  const canAsk = clubs.some(c => c.has_managers && !c.is_manager);
  const writeClub = filterClub && managed.includes(filterClub) ? filterClub : managed.length === 1 ? managed[0] : null;
  const focusName = clubs.find(c => c.id === filterClub)?.name;

  const rows = (list: MessageThread[]) => (
    <div className="group" style={{ margin: '0 12px', borderRadius: 16 }}>
      {list.map(t => (
        <button key={t.id + t.side} className="row" onClick={() => onOpen(t)}>
          <span className={`avatar lg ${t.side === 'member' ? 'muted' : ''}`} style={{ fontSize: t.side === 'member' ? 20 : 16 }}>
            {t.side === 'member' ? (t.club_icon || '모') : t.member_name.slice(0, 1)}
          </span>
          <div className="row-main">
            <div className="row-title">{threadTitle(t)}{t.side === 'manager' && <span className="chip" style={{ padding: '1px 7px', fontSize: 11 }}>{t.club_name}</span>}</div>
            <div className="row-sub" style={t.unread ? { color: 'var(--color-text-main)', fontWeight: 600 } : undefined}>
              {t.last_sender_side === t.side ? '나: ' : ''}{t.last_message || '대화를 시작해 보세요.'}
            </div>
          </div>
          <div className="row-meta">
            <span>{t.last_at ? timeLabel(t.last_at) : ''}</span>
            {t.unread > 0 && <span className="count-badge">{t.unread}</span>}
          </div>
        </button>
      ))}
    </div>
  );

  return (
    <>
      <div className="sheet-head">
        <h3>메시지{focusName && <span className="sub">{focusName}</span>}</h3>
        {filterClub && <button className="btn btn-sm btn-ghost" onClick={() => onFilter(null)}>전체 보기</button>}
        <button className="icon-btn" onClick={onClose} aria-label="닫기"><X size={20} /></button>
      </div>
      <div className="sheet-body" style={{ background: '#f6f7f9', paddingBottom: 16 }}>
        {showSearch && (
          <div className="search-box" style={{ position: 'relative' }}>
            <Search size={16} style={{ position: 'absolute', left: 14, top: 14, color: 'var(--color-text-light)' }} />
            <input className="form-input" style={{ paddingLeft: 38, background: '#fff' }} placeholder="이름, 모영, 내용 검색" value={q} onChange={e => setQ(e.target.value)} />
          </div>
        )}
        {error && <div className="auth-error" style={{ margin: 16 }}>{error}</div>}
        {threads === null ? (
          <div className="sheet-empty">불러오는 중...</div>
        ) : query && !visible.length ? (
          <div className="sheet-empty">찾는 대화가 없습니다.</div>
        ) : !visible.length ? (
          <div className="sheet-empty">
            아직 주고받은 메시지가 없습니다.<br />
            {managed.length ? '구성원에게 먼저 메시지를 보내 보세요.' : '궁금한 점은 모영 총무에게 물어보세요.'}
          </div>
        ) : (
          <>
            {inbox.length > 0 && <div className="sheet-label">받은 문의</div>}
            {inbox.length > 0 && rows(inbox)}
            {mine.length > 0 && <div className="sheet-label">{inbox.length ? '내 문의' : '총무와의 대화'}</div>}
            {mine.length > 0 && rows(mine)}
          </>
        )}
      </div>
      <div className="sheet-foot">
        <div className={`sheet-actions ${managed.length && canAsk ? '' : 'one'}`}>
          {managed.length > 0 && (
            <button className="btn btn-tonal" onClick={() => onWrite(writeClub ?? managed[0])}>
              <Users size={16} /> 구성원에게 보내기
            </button>
          )}
          {canAsk && (
            <button className={managed.length ? 'btn btn-secondary' : 'btn btn-primary'} onClick={onAsk}>
              <PenSquare size={16} /> 총무에게 문의
            </button>
          )}
        </div>
        {managed.length > 1 && !filterClub && (
          <div className="composer-hint">총무를 맡은 모영이 여러 개면 위에서 모영 문의함을 열어 보내세요.</div>
        )}
      </div>
    </>
  );
};

const ThreadView: React.FC<{ user: User; clubId: number; memberId?: number; title: string; sub?: string; onBack: () => void; onClose: () => void }> = ({ user, clubId, memberId, title, sub, onBack, onClose }) => {
  const [messages, setMessages] = useState<MessageItem[] | null>(null);
  // 상대가 아직 읽지 않은 내 메시지 수(0이면 마지막 메시지 읽음).
  const [otherUnread, setOtherUnread] = useState(0);
  // 쓰다 만 메시지는 대화방별로 임시 저장한다.
  const [text, setText] = useDraft(`msg_${clubId}_${memberId ?? 'me'}`);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // 알림 링크로 바로 열면 제목을 모르므로 대화를 불러온 뒤 채운다.
  const [head, setHead] = useState({ title, sub });
  const bodyRef = useRef<HTMLDivElement>(null);
  const path = `/api/clubs/${clubId}/messages/${memberId ?? user.id}`;

  const load = useCallback(async () => {
    try {
      const data = await json(await fetch(path));
      setMessages(data.messages || []);
      setOtherUnread(Number(data.thread?.other_unread) || 0);
      if (!title && data.thread) setHead({ title: threadTitle(data.thread), sub: threadSub(data.thread) });
      setError('');
    } catch (e: any) {
      setError(e.message);
      setMessages(prev => prev ?? []);
    }
  }, [path, title]);

  // 보고 있는 동안 상대 답장을 조용히 받아 온다.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' && !sending) void load(); }, 8000);
    return () => window.clearInterval(timer);
  }, [load, sending]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight });
  }, [messages?.length]);

  const send = async () => {
    const content = text.trim();
    if (!content || sending) return;
    const temp: MessageItem = { id: -Date.now(), sender_id: user.id, sender_name: user.name, sender_side: memberId ? 'manager' : 'member', content, created_at: new Date().toISOString(), via: 'web', pending: true };
    setMessages(prev => [...(prev || []), temp]);
    setText('');
    setSending(true);
    try {
      const data = await json(await fetch(`/api/clubs/${clubId}/messages`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memberId ? { content, member_id: memberId } : { content }),
      }));
      setMessages(prev => (prev || []).map(m => m.id === temp.id ? data.item : m));
      setOtherUnread(n => n + 1);
    } catch (e: any) {
      setMessages(prev => (prev || []).filter(m => m.id !== temp.id));
      setText(content);
      setError(e.message);
    } finally {
      setSending(false);
    }
  };

  const mySide = memberId ? 'manager' : 'member';
  const lastMine = messages && messages.length && messages[messages.length - 1].sender_side === mySide ? messages[messages.length - 1].id : null;
  const phrases = mySide === 'manager'
    ? ['확인했습니다.', '감사합니다.', '곧 연락드리겠습니다.', '모임에서 뵙겠습니다.']
    : ['감사합니다.', '확인했습니다.', '참석하겠습니다.', '이번에는 어렵습니다.'];
  let lastDay = '';

  return (
    <>
      <div className="sheet-head">
        <button className="icon-btn" onClick={onBack} aria-label="뒤로"><ArrowLeft size={20} /></button>
        <h3>{head.title || '대화'}{head.sub && <span className="sub">{head.sub}</span>}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="닫기"><X size={20} /></button>
      </div>
      <div className="sheet-body" ref={bodyRef}>
        <div className="chat">
          {messages === null && <div className="sheet-empty">불러오는 중...</div>}
          {messages?.length === 0 && (
            <div className="sheet-empty">
              {memberId ? '구성원에게 보낼 내용을 적어 주세요.' : '총무에게 궁금한 점을 남겨 주세요.\n총무들이 함께 보고 답합니다.'}
            </div>
          )}
          {messages?.map(m => {
            const day = dayLabel(m.created_at);
            const showDay = day !== lastDay;
            lastDay = day;
            // 같은 편(총무진/구성원)이 보낸 글은 오른쪽. 총무진 글에는 보낸 총무 이름을 붙인다.
            const mine = m.sender_side === mySide;
            const showName = !mine || (mySide === 'manager' && m.sender_id !== user.id);
            return (
              <React.Fragment key={m.id}>
                {showDay && <div className="chat-day">{day}</div>}
                <div className={`bubble-row ${mine ? 'mine' : ''}`} style={m.pending ? { opacity: 0.6 } : undefined}>
                  {showName && (
                    <span className="bubble-name">
                      {m.sender_name}{m.sender_side === 'manager' ? ' 총무' : ''}
                      {m.via === 'kakao' && <span className="bubble-via">카톡</span>}
                    </span>
                  )}
                  <div className="bubble-line">
                    <div className="bubble">{linkify(m.content)}</div>
                    <span className="bubble-time">
                      {m.id === lastMine && !m.pending && otherUnread === 0 && <span className="bubble-read">읽음</span>}
                      {m.pending ? '보내는 중' : clock(m.created_at)}
                    </span>
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
      <div className="sheet-foot">
        {error && <div className="auth-error" style={{ margin: '0 0 8px' }}>{error}</div>}
        {!text && (
          <div className="quick-chips phrase-chips">
            {phrases.map(p => <button key={p} type="button" className="chip chip-btn" onClick={() => setText(p)}>{p}</button>)}
          </div>
        )}
        <div className="composer">
          <textarea
            rows={1}
            value={text}
            maxLength={1000}
            placeholder="메시지 입력"
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
          />
          <button className="send-btn" onClick={() => void send()} disabled={!text.trim() || sending} aria-label="보내기">
            <Send size={18} />
          </button>
        </div>
      </div>
    </>
  );
};

const ClubPicker: React.FC<{ clubs: MessageClubOption[]; onBack: () => void; onPick: (c: MessageClubOption) => void }> = ({ clubs, onBack, onPick }) => (
  <>
    <div className="sheet-head">
      <button className="icon-btn" onClick={onBack} aria-label="뒤로"><ArrowLeft size={20} /></button>
      <h3>어느 모영에 문의할까요?</h3>
    </div>
    <div className="sheet-body" style={{ background: '#f6f7f9', padding: '12px 0' }}>
      {clubs.length === 0 ? <div className="sheet-empty">문의할 수 있는 모영이 없습니다.</div> : (
        <div className="group" style={{ margin: '0 12px', borderRadius: 16 }}>
          {clubs.map(c => (
            <button key={c.id} className="row" onClick={() => onPick(c)}>
              <span className="row-icon">{c.icon}</span>
              <div className="row-main">
                <div className="row-title">{c.name}</div>
                <div className="row-sub">총무 {c.manager_names || '-'}</div>
              </div>
              <ChevronRight size={18} className="row-chevron" />
            </button>
          ))}
        </div>
      )}
    </div>
  </>
);

const MemberPicker: React.FC<{ clubId: number; clubName: string; onBack: () => void; onPick: (m: { id: number; name: string; cell_name: string }) => void }> = ({ clubId, clubName, onBack, onPick }) => {
  const [members, setMembers] = useState<{ id: number; name: string; cell_name: string }[] | null>(null);
  const [q, setQ] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`/api/clubs/${clubId}/message-members`).then(json).then(d => setMembers(d.members || [])).catch(e => { setError(e.message); setMembers([]); });
  }, [clubId]);
  const list = useMemo(() => (members || []).filter(m => !q.trim() || m.name.includes(q.trim()) || (m.cell_name || '').includes(q.trim())).slice(0, 100), [members, q]);
  return (
    <>
      <div className="sheet-head">
        <button className="icon-btn" onClick={onBack} aria-label="뒤로"><ArrowLeft size={20} /></button>
        <h3>받는 사람<span className="sub">{clubName} 총무로 보냅니다</span></h3>
      </div>
      <div className="search-box" style={{ position: 'relative' }}>
        <Search size={16} style={{ position: 'absolute', left: 14, top: 14, color: 'var(--color-text-light)' }} />
        <input className="form-input" style={{ paddingLeft: 38 }} placeholder="이름 또는 셀 검색" value={q} onChange={e => setQ(e.target.value)} autoFocus />
      </div>
      <div className="sheet-body" style={{ padding: '8px 0 16px' }}>
        {error && <div className="auth-error" style={{ margin: 16 }}>{error}</div>}
        {members === null ? <div className="sheet-empty">불러오는 중...</div> : list.length === 0 ? <div className="sheet-empty">찾는 성도가 없습니다.</div> : (
          list.map(m => (
            <button key={m.id} className="row" onClick={() => onPick(m)}>
              <span className="avatar">{m.name.slice(0, 1)}</span>
              <div className="row-main">
                <div className="row-title">{m.name}</div>
                <div className="row-sub">{m.cell_name}</div>
              </div>
              <ChevronRight size={18} className="row-chevron" />
            </button>
          ))
        )}
      </div>
    </>
  );
};
