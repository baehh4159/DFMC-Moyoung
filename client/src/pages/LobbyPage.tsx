import { accountCache, cacheForAccount } from '../firebase/accountCache';
import { SiteQrOverlay } from '../components/SiteQrOverlay';
import { hasPendingMutations } from '../firebase/apiInterceptor';
import React, { useState, useEffect, useRef } from 'react';
import { User, Club, Notice, ScheduleHighlight, PopupItem, CellItem, WelcomeSettings } from '../types';
import { PopupModal } from '../components/PopupModal';
import { CellUpdateModal } from '../components/CellUpdateModal';
import { SignupConsent, FULL_CONSENTS } from '../components/SignupConsent';
import { Megaphone, Users, Calendar, Clock, MapPin, ChevronRight, ChevronDown, ChevronUp, Sparkles, Check, X, User as UserIcon, RefreshCw, Wallet, Star, Search } from 'lucide-react';
import { mapUrl, describeEventDate } from '../utils/scheduleTools';
import { MySchedule } from '../types';

interface LobbyPageProps {
  user: User | null;
  onUpdateUser: (updated: Partial<User>) => void;
  onNavigateClub: (clubId: number, initialTab?: 'talk' | 'polls' | 'posts' | 'schedules' | 'photos') => void;
  onRequireLogin?: () => void;
  onLoginSuccess?: (user: User, token: string) => void;
}

const getInitialLobbyCache = () => {
  try {
    const cached = accountCache.getItem('dfmc_lobby_cache');
    if (!cached) return null;
    return JSON.parse(cached);
  } catch {
    return null;
  }
};

export const LobbyPage: React.FC<LobbyPageProps> = ({ user, onUpdateUser, onNavigateClub, onRequireLogin, onLoginSuccess }) => {
  const accountCache = cacheForAccount(user?.username || 'anonymous');
  const [initialCache] = useState(() => getInitialLobbyCache());
  const [notice, setNotice] = useState<Notice | null>(() => initialCache?.notice || null);
  const [schedules, setSchedules] = useState<ScheduleHighlight[]>(() => {
    if (!initialCache) return [];
    const rawSchedules: ScheduleHighlight[] = initialCache.schedules || initialCache.highlightedSchedules || [];
    const clubMap = new Map<string, ScheduleHighlight>();
    rawSchedules.forEach((s) => {
      const key = String(s.club_id);
      if (!clubMap.has(key)) clubMap.set(key, s);
    });
    return Array.from(clubMap.values());
  });
  const [clubs, setClubs] = useState<Club[]>(() => initialCache?.clubs || []);
  const [popup, setPopup] = useState<PopupItem | null>(() => initialCache?.popup || null);
  const [cells, setCells] = useState<CellItem[]>(() => initialCache?.cells || []);
  const [welcome, setWelcome] = useState<WelcomeSettings | null>(() => initialCache?.welcome || initialCache?.welcomeMessage || null);
  const [showPopup, setShowPopup] = useState(false);
  const [noticeExpanded, setNoticeExpanded] = useState(false);
  const [loading, setLoading] = useState<boolean>(() => !initialCache);
  const [loadingAttendId, setLoadingAttendId] = useState<number | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // 내가 신청한 앞으로의 모임(모영 구분 없이 전부). 저장본으로 먼저 보여 주고 새로 받는다.
  const [mySchedules, setMySchedules] = useState<MySchedule[]>(() => {
    try { return JSON.parse(accountCache.getItem('dfmc_my_schedules_cache') || '[]'); } catch { return []; }
  });
  // 즐겨찾는 모영은 목록 맨 위에. 이 기기·계정에만 저장한다.
  const [favorites, setFavorites] = useState<number[]>(() => {
    try { return JSON.parse(accountCache.getItem('dfmc_favorite_clubs_cache') || '[]'); } catch { return []; }
  });
  const [clubQuery, setClubQuery] = useState('');

  // Auth / Login Modal on direct attend click (Member login with guest login option)
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'member' | 'guest'>('member');
  const [loginUsername, setLoginUsername] = useState('');
  const [loginName, setLoginName] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [guestName, setGuestName] = useState('');
  const [guestAcquaintance, setGuestAcquaintance] = useState('');
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestError, setGuestError] = useState('');
  const [pendingSchedForGuest, setPendingSchedForGuest] = useState<ScheduleHighlight | null>(null);

  // 홈 아래 전체 화면 QR 페이지가 당길 때 홈을 살짝 끌어올린다.
  const lobbyRootRef = useRef<HTMLDivElement>(null);

  const loadingAttendRef = useRef<number | null>(null);
  loadingAttendRef.current = loadingAttendId;

  const flashToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const loadMySchedules = () => {
    if (!user) return;
    fetch('/api/me/schedules')
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (!data || !Array.isArray(data.schedules)) return;
        setMySchedules(data.schedules);
        accountCache.setItem('dfmc_my_schedules_cache', JSON.stringify(data.schedules));
      })
      .catch(() => {});
  };

  const toggleFavorite = (clubId: number) => {
    setFavorites(prev => {
      const next = prev.includes(clubId) ? prev.filter(id => id !== clubId) : [...prev, clubId];
      accountCache.setItem('dfmc_favorite_clubs_cache', JSON.stringify(next));
      return next;
    });
  };

  useEffect(() => {
    if (loadingAttendId !== null) return;
    try {
      const cache = cacheForAccount(user?.username || 'anonymous');
      const previous = cache.getItem('dfmc_lobby_cache');
      if (previous) cache.setItem('dfmc_lobby_cache', JSON.stringify({ ...JSON.parse(previous), schedules, highlightedSchedules: schedules }));
    } catch {}
  }, [schedules, loadingAttendId, user?.username]);

  const handleToggleLobbyAttend = async (sched: ScheduleHighlight) => {
    if (loadingAttendId !== null) return;
    const token = accountCache.getItem('dfmc_token');
    setLoadingAttendId(sched.id);

    const willAttend = !sched.is_attending;
    // Optimistic attendance update in lobby state
    setSchedules(prev => prev.map(s => {
      if (s.id !== sched.id) return s;
      return {
        ...s,
        is_attending: willAttend,
        attendees_count: Math.max(0, s.attendees_count + (willAttend ? 1 : -1))
      };
    }));

    try {
      const res = await fetch(`/api/clubs/${sched.club_id}/schedules/${sched.id}/attend`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ attending: willAttend })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      // 취소하면 대기자가 자동으로 들어올 수 있어 서버 인원으로 맞춘다.
      if (Array.isArray(data.attendees)) setSchedules(prev => prev.map(s => s.id === sched.id ? { ...s, attendees_count: data.attendees.length,
        ...(willAttend ? {} : { waitlist_count: Math.max(0, (s.waitlist_count || 0) - Math.max(0, data.attendees.length - (s.attendees_count))) }) } : s));
      flashToast(data.message || (willAttend ? '참석 신청했습니다.' : '참석이 취소되었습니다.'));
      loadMySchedules();
    } catch (err: any) {
      // Rollback on error
      setSchedules(prev => prev.map(s => {
        if (s.id !== sched.id) return s;
        return {
          ...s,
          is_attending: !willAttend,
          attendees_count: Math.max(0, s.attendees_count + (!willAttend ? 1 : -1))
        };
      }));
      flashToast(err.message || '참석 처리에 실패했습니다.');
    } finally {
      setLoadingAttendId(null);
    }
  };

  // 정원이 찬 모임 대기 신청·취소(회원만). 자리가 나면 서버가 순서대로 참석 처리한다.
  const handleToggleLobbyWait = async (sched: ScheduleHighlight) => {
    if (loadingAttendId !== null) return;
    const token = accountCache.getItem('dfmc_token');
    const waiting = !sched.my_waitlist_position;
    const before = sched;
    setLoadingAttendId(sched.id);
    setSchedules(prev => prev.map(s => s.id === sched.id ? { ...s, my_waitlist_position: waiting ? (s.waitlist_count || 0) + 1 : 0,
      waitlist_count: Math.max(0, (s.waitlist_count || 0) + (waiting ? 1 : -1)) } : s));
    try {
      const res = await fetch(`/api/clubs/${sched.club_id}/schedules/${sched.id}/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ waiting })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const list = Array.isArray(data.waitlist) ? data.waitlist : [];
      const position = list.findIndex((w: any) => String(w.user_id ?? w.userId) === String(user?.id)) + 1;
      setSchedules(prev => prev.map(s => s.id === sched.id ? { ...s, my_waitlist_position: position, waitlist_count: list.length,
        is_attending: Boolean(data.is_attending), attendees_count: Array.isArray(data.attendees) ? data.attendees.length : s.attendees_count } : s));
      flashToast(data.message);
      if (data.is_attending) loadMySchedules();
    } catch (err: any) {
      setSchedules(prev => prev.map(s => s.id === sched.id ? before : s));
      flashToast(err.message || '대기 신청에 실패했습니다.');
    } finally {
      setLoadingAttendId(null);
    }
  };

  const handleAttendButtonClick = (sched: ScheduleHighlight) => {
    if (!user) {
      setPendingSchedForGuest(sched);
      setAuthModalMode('member');
      setLoginUsername('');
      setLoginName('');
      setLoginError('');
      setGuestName('');
      setGuestAcquaintance('');
      setGuestError('');
      setShowAuthModal(true);
      return;
    }
    handleToggleLobbyAttend(sched);
  };

  const handleMemberLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginUsername.trim()) {
      setLoginError('아이디를 입력해 주세요.');
      return;
    }
    if (!loginName.trim()) {
      setLoginError('성도 실명을 입력해 주세요.');
      return;
    }
    setLoginLoading(true);
    setLoginError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: loginUsername.trim(),
          name: loginName.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '로그인에 실패했습니다.');

      if (data.requires2FA || data.requires2fa) {
        setShowAuthModal(false);
        onRequireLogin?.();
        return;
      }

      if (data.user && data.token) {
        accountCache.setItem('dfmc_token', data.token);
        accountCache.setItem('dfmc_user', JSON.stringify(data.user));
        onLoginSuccess?.(data.user, data.token);
        setShowAuthModal(false);

        // If there was a pending schedule, immediately attend it
        if (pendingSchedForGuest) {
          flashToast(`${data.user.name}님 환영합니다! 일정 참석을 등록합니다.`);
          const targetSched = pendingSchedForGuest;
          setPendingSchedForGuest(null);
          setTimeout(() => {
            handleToggleLobbyAttend(targetSched);
          }, 150);
        }
      }
    } catch (err: any) {
      setLoginError(err.message);
    } finally {
      setLoginLoading(false);
    }
  };

  const handleGuestModalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestName.trim()) {
      setGuestError('이름을 입력해 주세요.');
      return;
    }
    if (!guestAcquaintance.trim()) {
      setGuestError('교회 지인(인도자) 이름을 입력해 주세요.');
      return;
    }
    setGuestLoading(true);
    setGuestError('');

    try {
      const res = await fetch('/api/auth/guest-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: guestName.trim(),
          acquaintance_name: guestAcquaintance.trim(),
          consents: FULL_CONSENTS,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '게스트 접속에 실패했습니다.');

      accountCache.setItem('dfmc_token', data.token);
      accountCache.setItem('dfmc_user', JSON.stringify(data.user));
      onLoginSuccess?.(data.user, data.token);
      setShowAuthModal(false);

      // If there was a pending schedule, immediately attend it
      if (pendingSchedForGuest) {
        flashToast(`${data.user.name}님 환영합니다! 일정 참석을 등록합니다.`);
        const targetSched = pendingSchedForGuest;
        setPendingSchedForGuest(null);
        setTimeout(() => {
          handleToggleLobbyAttend(targetSched);
        }, 150);
      }
    } catch (err: any) {
      setGuestError(err.message);
    } finally {
      setGuestLoading(false);
    }
  };

  const handleClubScheduleClick = (clubId: number, scheduleId?: number) => {
    if (!user) {
      alert('로그인이 필요합니다.');
      onRequireLogin?.();
      return;
    }
    if (user.role === 'guest') {
      alert('게스트 모드입니다.');
      return;
    }
    // 모영 화면이 그 일정 카드로 바로 이동하도록 남긴다.
    if (scheduleId) { try { sessionStorage.setItem('moyoung_focus_schedule', String(scheduleId)); } catch {} }
    onNavigateClub(clubId, 'schedules');
  };

  const handleClubClick = (club: Club) => {
    if (!user) {
      alert('로그인이 필요합니다.');
      onRequireLogin?.();
      return;
    }
    if (user.role === 'guest') {
      alert('게스트 모드입니다.');
      return;
    }
    onNavigateClub(club.id, 'talk');
  };

  // Fetch lobby data
  useEffect(() => {
    const token = accountCache.getItem('dfmc_token');

    const cached = accountCache.getItem('dfmc_lobby_cache');
    if (cached) {
      try {
        const data = JSON.parse(cached);
        setNotice(data.notice || null);
        const rawSchedules: ScheduleHighlight[] = data.schedules || data.highlightedSchedules || [];
        const clubMap = new Map<string, ScheduleHighlight>();
        rawSchedules.forEach((s) => {
          const key = String(s.club_id);
          if (!clubMap.has(key)) clubMap.set(key, s);
        });
        setSchedules(Array.from(clubMap.values()));
        setClubs(data.clubs || []);
        setCells(data.cells || []);
        setWelcome(data.welcome || data.welcomeMessage || null);
      } catch (e) { }
    }

    // 처음 열 때, 앱으로 돌아올 때, 보고 있는 동안 30초마다 조용히 새로 받는다(다른 사람의 변경 반영).
    let first = true;
    const refresh = () => {
      if (loadingAttendRef.current !== null || hasPendingMutations()) return;
      const isFirst = first;
      first = false;
      fetch('/api/lobby/data', {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    })
      .then((res) => { if (!res.ok) throw new Error('lobby ' + res.status); return res.json(); })
      .then((data) => {
        if (loadingAttendRef.current !== null || hasPendingMutations()) return;
        accountCache.setItem('dfmc_lobby_cache', JSON.stringify(data));
        setNotice(data.notice || null);
        const rawSchedules: ScheduleHighlight[] = data.schedules || data.highlightedSchedules || [];
        const clubMap = new Map<string, ScheduleHighlight>();
        rawSchedules.forEach((s) => {
          const key = String(s.club_id);
          if (!clubMap.has(key)) clubMap.set(key, s);
        });
        setSchedules(Array.from(clubMap.values()));
        setClubs(data.clubs || []);
        setCells(data.cells || []);
        setWelcome(data.welcome || data.welcomeMessage || null);

        // Check if popup should show
        if (isFirst && data.popup) {
          setPopup(data.popup);
          const hideDate = accountCache.getItem('dfmc_hide_popup_date');
          const todayStr = new Date().toISOString().split('T')[0];
          if (hideDate !== todayStr) {
            setShowPopup(true);
          }
        }
      })
      .catch((err) => console.error('Failed to load lobby data:', err))
      .finally(() => setLoading(false));
    };
    refresh();
    loadMySchedules();
    const onVisible = () => { if (document.visibilityState === 'visible') { refresh(); loadMySchedules(); } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    const timer = window.setInterval(onVisible, 30 * 1000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.clearInterval(timer);
    };
  }, []);

  // 즐겨찾기 먼저, 검색어가 있으면 이름·소개에서 찾는다.
  const query = clubQuery.trim();
  const sortedClubs = clubs
    .filter(c => !query || `${c.name} ${c.description || ''}`.includes(query))
    .map((c, i) => ({ c, i, fav: favorites.includes(Number(c.id)) }))
    .sort((a, b) => Number(b.fav) - Number(a.fav) || a.i - b.i)
    .map(x => x.c);

  return (
    <div ref={lobbyRootRef} className="home">
      {toastMessage && <div className="toast">{toastMessage}</div>}

      {/* 1. Cell Update Modal (Only for regular members if reorganized) */}
      {user && user.role === 'member' && user.cell_verified === 0 && (
        <CellUpdateModal
          user={user}
          cells={cells}
          onCellUpdated={(newCell) => {
            onUpdateUser({ cell_name: newCell, cell_verified: 1 });
          }}
        />
      )}

      {/* 2. Active Popup Modal */}
      {showPopup && popup && (
        <PopupModal popup={popup} onClose={() => setShowPopup(false)} />
      )}

      {/* 3. Welcome */}
      <section className="home-hello">
        {welcome?.welcome_tagline && (
          <div className="home-tag">
            <Sparkles size={14} color="var(--color-accent)" />
            <span>{welcome.welcome_tagline}</span>
          </div>
        )}
        <h2 className="home-title">
          {user ? <><em>{user.name}</em>님,<br />환영합니다</> : <>모영에 오신 것을<br />환영합니다</>}
        </h2>
        <p className="home-desc">
          {welcome?.welcome_message || '둔산제일교회 성도님들과 함께하는 모영 교제에 초대합니다.'}
        </p>
        {(user || (welcome?.is_targeted && welcome?.group_name)) && (
          <div className="home-cell">
            {user && <span className="chip">{user.cell_name}</span>}
            {welcome?.is_targeted && welcome?.group_name && <span className="chip primary">{welcome.group_name}</span>}
          </div>
        )}
      </section>

      {/* 오늘 신청한 모임: 시작까지 남은 시간과 장소를 맨 위에 */}
      {user && mySchedules.filter(item => ['오늘', '진행 중'].includes(describeEventDate(item.event_date)?.dday || '')).slice(0, 2).map(item => {
        const left = Number(item.startsAtMs) - Date.now();
        const status = left <= 0 ? '진행 중' : left < 3600000 ? `${Math.max(1, Math.round(left / 60000))}분 뒤 시작` : `${Math.floor(left / 3600000)}시간 뒤 시작`;
        const when = describeEventDate(item.event_date);
        return (
          <div key={`today-${item.id}`} className="today-card" role="button" tabIndex={0} onClick={() => handleClubScheduleClick(item.club_id, item.id)}>
            <div className="today-label"><span>오늘 모임</span><span className="today-status">{status}</span></div>
            <div className="today-title">{item.title}</div>
            <div className="today-meta">{item.club_name} · {when?.time?.replace(/^\d+월 \d+일 /, '') || item.event_date}{item.location ? ` · ${item.location}` : ''}</div>
            {mapUrl(item.location) && (
              <a className="mini-btn" href={mapUrl(item.location)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>
                <MapPin size={14} /> 길찾기
              </a>
            )}
          </div>
        );
      })}

      {/* 4. Church Whole Notice Card */}
      {notice && (
        <div className="notice-card" onClick={() => setNoticeExpanded(!noticeExpanded)} role="button" aria-expanded={noticeExpanded}>
          <div className="notice-icon"><Megaphone size={17} /></div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="notice-label">교회 공지</div>
            <div className="notice-title">{notice.title}</div>
            {noticeExpanded && (
              <div className="animate-fade-in">
                <div className="notice-body">{notice.content}</div>
                <div className="notice-author">{notice.author_name}</div>
              </div>
            )}
          </div>
          <span style={{ color: 'var(--color-text-light)', paddingTop: 6 }}>
            {noticeExpanded ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
          </span>
        </div>
      )}

      {/* 내가 신청한 모임 */}
      {user && mySchedules.length > 0 && (
        <section>
          <div className="section-title">
            <h3>내가 신청한 모임<span className="count">{mySchedules.length}</span></h3>
          </div>
          <div className="group">
            {mySchedules.slice(0, 5).map(item => {
              const when = describeEventDate(item.event_date);
              return (
                <button key={item.id} type="button" className="row" onClick={() => handleClubScheduleClick(item.club_id, item.id)}>
                  <span className="mini-date">
                    {when ? <><span className="m">{when.month}월</span><span className="d">{when.day}</span></> : <Calendar size={18} />}
                  </span>
                  <div className="row-main">
                    <div className="row-title">{item.title}</div>
                    <div className="row-sub">{item.club_name} · {when?.time || item.event_date}{item.location ? ` · ${item.location}` : ''}</div>
                  </div>
                  {when?.dday && <span className={`chip ${when.dday === '오늘' || when.dday === '진행 중' ? 'primary' : ''}`} style={{ padding: '2px 8px', fontSize: 11.5 }}>{when.dday}</span>}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* 5. Highlight Schedules (모영당 가장 임박한 1개씩) */}
      {schedules.length > 0 && (
        <section id="active-schedules-section">
          <div className="section-title">
            <h3>모집 중인 모임<span className="count">{schedules.length}</span></h3>
          </div>

          {schedules.map((sched, idx) => {
            const isFull = !sched.is_attending && Boolean(sched.max_attendees) && sched.attendees_count >= Number(sched.max_attendees);
            // 게스트·비로그인은 대기할 수 없다.
            const canWait = isFull && Boolean(user) && user?.role !== 'guest' && !user?.is_guest;
            const when = describeEventDate(sched.event_date);
            return (
              <div key={sched.id} className={`event-card ${idx === 0 ? 'soon' : ''}`}>
                <div className="event-date" onClick={() => handleClubScheduleClick(sched.club_id, sched.id)} role="button" title="모영 일정으로 이동">
                  {when ? (
                    <>
                      <span className="m">{when.month}월</span>
                      <span className="d">{when.day}</span>
                      <span className="w">{when.weekday}</span>
                    </>
                  ) : <Calendar size={22} color="var(--color-text-muted)" />}
                </div>

                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                  <div className="event-body" onClick={() => handleClubScheduleClick(sched.club_id, sched.id)} role="button" tabIndex={0} title="누르면 모영 일정으로 이동합니다">
                    <div className="event-club">
                      <span>{sched.club_icon ? `${sched.club_icon} ` : ''}{sched.club_name}</span>
                      {when?.dday && <span className={`chip ${idx === 0 ? 'primary' : ''}`} style={{ padding: '1px 7px', fontSize: 11 }}>{when.dday}</span>}
                    </div>
                    <div className="event-title">{sched.title}</div>
                    <div className="event-meta">
                      <span><Clock size={13} />{when?.time || sched.event_date}</span>
                      {sched.location && (mapUrl(sched.location)
                        ? <a href={mapUrl(sched.location)} target="_blank" rel="noreferrer" className="meta-link" onClick={e => e.stopPropagation()} title="지도에서 보기"><MapPin size={13} />{sched.location}</a>
                        : <span><MapPin size={13} />{sched.location}</span>)}
                      {sched.fee_info && <span><Wallet size={13} />{sched.fee_info}</span>}
                    </div>
                  </div>

                  <div className="event-foot">
                    <span className="event-count">
                      <Users size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      {sched.attendees_count}{sched.max_attendees ? ` / ${sched.max_attendees}` : ''}명 신청
                      {isFull && Boolean(sched.waitlist_count) && ` · 대기 ${sched.waitlist_count}`}
                    </span>
                    <button
                      type="button"
                      disabled={loadingAttendId === sched.id || (isFull && !canWait)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canWait) handleToggleLobbyWait(sched);
                        else handleAttendButtonClick(sched);
                      }}
                      className={`attend-btn ${sched.is_attending ? 'on' : canWait ? (sched.my_waitlist_position ? 'waiting' : 'wait') : isFull ? 'full' : ''}`}
                    >
                      {loadingAttendId === sched.id ? '처리 중...' : sched.is_attending ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Check size={14} />참석 취소</span>
                      ) : canWait ? (sched.my_waitlist_position ? `대기 ${sched.my_waitlist_position}번 · 취소` : '대기 신청')
                        : isFull ? '모집 마감' : '참석 신청'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* 6. Clubs Section */}
      <section id="clubs-section">
        <div className="section-title">
          <h3>우리교회 모영<span className="count">{clubs.length}</span></h3>
        </div>

        {loading && clubs.length === 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '40px 16px', gap: '10px', color: 'var(--color-text-muted)' }}>
            <RefreshCw size={22} className="animate-spin" style={{ color: 'var(--color-primary)' }} />
            <span style={{ fontSize: '13px', fontWeight: '500' }}>모영 목록을 불러오는 중...</span>
          </div>
        ) : clubs.length === 0 ? (
          <div className="group" style={{ textAlign: 'center', padding: '30px 16px', color: 'var(--color-text-muted)', fontSize: '13px' }}>
            등록된 모영이 없습니다.
          </div>
        ) : (
          <>
            {clubs.length > 6 && (
              <div className="club-search">
                <Search size={16} />
                <input className="form-input" placeholder="모영 이름 검색" value={clubQuery} onChange={e => setClubQuery(e.target.value)} aria-label="모영 검색" />
              </div>
            )}
            <div className="group">
              {sortedClubs.length === 0 && <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>찾는 모영이 없습니다.</div>}
              {sortedClubs.map((club) => {
                const fav = favorites.includes(Number(club.id));
                return (
                  <div key={club.id} className="row row-with-action" role="button" tabIndex={0} onClick={() => handleClubClick(club)}
                    onKeyDown={e => { if (e.key === 'Enter') handleClubClick(club); }}>
                    <span className="row-icon">{club.icon}</span>
                    <div className="row-main">
                      <div className="row-title">{club.name}</div>
                      <div className="row-sub">{club.description}</div>
                    </div>
                    {user && user.role !== 'guest' && (
                      <button type="button" className={`star-btn ${fav ? 'on' : ''}`} aria-pressed={fav} aria-label={fav ? '즐겨찾기 해제' : '즐겨찾기'}
                        onClick={e => { e.stopPropagation(); toggleFavorite(Number(club.id)); }}>
                        <Star size={18} fill={fav ? 'currentColor' : 'none'} />
                      </button>
                    )}
                    <ChevronRight size={18} className="row-chevron" />
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* 7. 사이트 주소 QR: 홈 맨 아래에서 더 당겼다 놓으면 전체 화면으로 올라온다 */}
      <SiteQrOverlay pageRef={lobbyRootRef} />

      {/* Login & Guest Auth Modal on Lobby Attendance Click */}
      {showAuthModal && (
        <div
          className="modal-overlay"
          style={{ zIndex: 1000 }}
          onClick={() => {
            setShowAuthModal(false);
            setPendingSchedForGuest(null);
          }}
        >
          <div className="auth-card animate-fade-in" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="icon-btn auth-close"
              aria-label="닫기"
              onClick={() => {
                setShowAuthModal(false);
                setPendingSchedForGuest(null);
              }}
            >
              <X size={20} />
            </button>

            {authModalMode === 'member' ? (
              <>
                <h3>로그인</h3>
                <p className="desc">모임에 참석하려면 로그인해 주세요.</p>
                {loginError && <div className="auth-error">{loginError}</div>}

                <form onSubmit={handleMemberLoginSubmit} style={{ marginTop: 18 }}>
                  <div className="form-group" style={{ marginBottom: '12px' }}>
                    <label className="form-label">아이디</label>
                    <input
                      type="text"
                      inputMode="url"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      className="form-input"
                      placeholder="아이디"
                      value={loginUsername}
                      onChange={(e) => setLoginUsername(e.target.value)}
                      autoFocus
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <label className="form-label">이름 (실명)</label>
                    <input
                      type="text"
                      inputMode="text"
                      spellCheck={false}
                      className="form-input"
                      placeholder="예: 홍길동"
                      value={loginName}
                      onChange={(e) => setLoginName(e.target.value)}
                      required
                    />
                  </div>

                  <button type="submit" disabled={loginLoading} className="btn btn-primary btn-block" style={{ padding: '13px' }}>
                    {loginLoading ? '확인 중...' : '로그인'}
                  </button>
                </form>

                <div className="divider-text">또는</div>

                <button
                  type="button"
                  onClick={() => {
                    setAuthModalMode('guest');
                    setGuestError('');
                  }}
                  className="btn btn-secondary btn-block"
                >
                  <UserIcon size={15} />
                  게스트로 참석하기
                </button>

                <div style={{ textAlign: 'center', marginTop: '12px', fontSize: '13px', color: 'var(--color-text-muted)' }}>
                  아직 회원이 아니신가요?
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setShowAuthModal(false);
                      onRequireLogin?.();
                    }}
                  >
                    회원가입
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3>게스트 참석</h3>
                <p className="desc">성도 계정이 없으면 게스트로 참석할 수 있습니다.</p>
                {guestError && <div className="auth-error">{guestError}</div>}

                <form onSubmit={handleGuestModalSubmit} style={{ marginTop: 18 }}>
                  <div className="form-group" style={{ marginBottom: '12px' }}>
                    <label className="form-label">본인 이름</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="이름"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      autoFocus
                      required
                    />
                  </div>

                  <div className="form-group" style={{ marginBottom: '16px' }}>
                    <label className="form-label">지인 이름</label>
                    <input
                      type="text"
                      className="form-input"
                      placeholder="함께 오는 성도 이름"
                      value={guestAcquaintance}
                      onChange={(e) => setGuestAcquaintance(e.target.value)}
                      required
                    />
                  </div>

                  <SignupConsent action="참석하기" />

                  <button type="submit" disabled={guestLoading} className="btn btn-primary btn-block" style={{ padding: '13px' }}>
                    {guestLoading ? '등록 중...' : '참석하기'}
                  </button>
                </form>

                <div style={{ textAlign: 'center', marginTop: '10px' }}>
                  <button
                    type="button"
                    className="link-btn"
                    style={{ color: 'var(--color-text-muted)' }}
                    onClick={() => {
                      setAuthModalMode('member');
                      setLoginError('');
                    }}
                  >
                    성도 로그인으로 돌아가기
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

