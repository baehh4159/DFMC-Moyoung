import React, { useEffect, useRef, useState } from 'react';
import { User } from '../types';
import { Server, LogOut, Settings, User as UserIcon, MessageCircle, Home } from 'lucide-react';

interface HeaderProps {
  user: User | null;
  currentPage: string;
  onNavigate: (page: string) => void;
  onLogout: () => void;
  onOpenMyInfo: () => void;
  unread?: number;
  onOpenMessages?: () => void;
}

const ROLE_LABEL: Record<string, string> = {
  server_admin: '서버관리자',
  head_admin: '전체 관리자',
  media_admin: '미디어관리자',
  guest: '게스트',
};

export const Header: React.FC<HeaderProps> = ({ user, currentPage, onNavigate, onLogout, onOpenMyInfo, unread = 0, onOpenMessages }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const brand = (
    <div className="app-brand" onClick={() => onNavigate('lobby')} title="홈으로 이동">
      <div className="brand-icon">모</div>
      <div className="brand-text">
        <span className="brand-name">모영</span>
        <span className="brand-sub">둔산제일교회</span>
      </div>
    </div>
  );

  if (!user) {
    return (
      <header className="app-header">
        {brand}
        <button className="btn btn-sm btn-primary" onClick={() => onNavigate('login')} style={{ padding: '8px 14px' }}>
          로그인
        </button>
      </header>
    );
  }

  const isGuest = user.role === 'guest' || user.is_guest;
  const isAdminPage = currentPage === 'head-admin' || currentPage === 'server-admin';
  const pick = (action: () => void) => () => { setMenuOpen(false); action(); };

  return (
    <header className="app-header">
      {brand}

      <div className="header-actions">
        {isAdminPage && (
          <button className="icon-btn" onClick={() => onNavigate('lobby')} title="홈으로">
            <Home size={20} />
          </button>
        )}
        {!isGuest && onOpenMessages && (
          <button className="icon-btn" onClick={onOpenMessages} title="메시지" aria-label={unread ? `메시지 ${unread}개 안 읽음` : '메시지'}>
            <MessageCircle size={21} />
            {unread > 0 && <span className="dot-badge">{unread > 99 ? '99+' : unread}</span>}
          </button>
        )}

        <div ref={menuRef} style={{ position: 'relative' }}>
          <button
            className="icon-btn"
            onClick={() => setMenuOpen(v => !v)}
            title="내 메뉴"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <span className={`avatar ${isGuest ? 'muted' : ''}`}>{(user.name || '?').slice(0, 1)}</span>
          </button>

          {menuOpen && (
            <div className="menu-pop" role="menu">
              <div className="menu-pop-head">
                <div className="menu-pop-name">{user.name}</div>
                <div className="menu-pop-sub">
                  {user.cell_name}
                  {ROLE_LABEL[user.role] ? ` · ${ROLE_LABEL[user.role]}` : ''}
                </div>
              </div>
              {!isGuest && (
                <button className="menu-item" role="menuitem" onClick={pick(onOpenMyInfo)}>
                  <UserIcon size={17} /> 내 정보 · 카카오톡 알림
                </button>
              )}
              {(user.role === 'head_admin' || user.role === 'media_admin') && (
                <button className="menu-item" role="menuitem" onClick={pick(() => onNavigate(currentPage === 'head-admin' ? 'lobby' : 'head-admin'))}>
                  <Settings size={17} /> {currentPage === 'head-admin' ? '홈으로' : '관리'}
                </button>
              )}
              {user.role === 'server_admin' && (
                <button className="menu-item" role="menuitem" onClick={pick(() => onNavigate(currentPage === 'server-admin' ? 'lobby' : 'server-admin'))}>
                  <Server size={17} /> {currentPage === 'server-admin' ? '홈으로' : '서버창'}
                </button>
              )}
              <button className="menu-item danger" role="menuitem" onClick={pick(onLogout)}>
                <LogOut size={17} /> 로그아웃
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
