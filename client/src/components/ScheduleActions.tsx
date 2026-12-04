import React, { useEffect, useRef, useState } from 'react';
import { CalendarPlus, MapPin, Share2, MoreHorizontal, ClipboardList, MessageSquare, CopyPlus } from 'lucide-react';
import { ScheduleLike, mapUrl, googleCalendarUrl, downloadIcs, scheduleLink, shareText, shareOrCopy, attendeeListText, copyText } from '../utils/scheduleTools';

// 일정 카드 아래 편의 버튼: 캘린더 추가, 지도, 공유. 총무는 명단 복사·참석자 메시지·다음 주로 복사.
interface Props {
  sched: ScheduleLike;
  clubId: number;
  clubName: string;
  attendees: any[];
  isHost?: boolean;
  past?: boolean;
  onToast: (message: string) => void;
  onMessageAttendees?: () => void;
  onCopyToNext?: () => void;
}

export const ScheduleActions: React.FC<Props> = ({ sched, clubId, clubName, attendees, isHost, past, onToast, onMessageAttendees, onCopyToNext }) => {
  const [menu, setMenu] = useState<'calendar' | 'host' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const link = scheduleLink(clubId, sched.id);
  const map = mapUrl(sched.location);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setMenu(null); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menu]);

  const share = async () => {
    const result = await shareOrCopy(`[${clubName}] ${sched.title}`, shareText(sched, clubName, attendees.length), link);
    if (result === 'copied') onToast('모임 안내와 링크를 복사했습니다.');
    if (result === 'failed') onToast('복사하지 못했습니다.');
  };
  const copyList = async () => {
    setMenu(null);
    onToast(await copyText(attendeeListText(sched, clubName, attendees)) ? `참석자 ${attendees.length}명 명단을 복사했습니다.` : '복사하지 못했습니다.');
  };

  return (
    <div className="sched-actions" ref={ref}>
      {!past && (
        <div style={{ position: 'relative' }}>
          <button type="button" className="mini-btn" onClick={() => setMenu(menu === 'calendar' ? null : 'calendar')} aria-expanded={menu === 'calendar'}>
            <CalendarPlus size={14} /> 캘린더
          </button>
          {menu === 'calendar' && (
            <div className="menu-pop left" role="menu">
              <a className="menu-item" role="menuitem" href={googleCalendarUrl(sched, clubName, link)} target="_blank" rel="noreferrer" onClick={() => setMenu(null)}>
                구글 캘린더에 추가
              </a>
              <button type="button" className="menu-item" role="menuitem" onClick={() => { setMenu(null); if (downloadIcs(sched, clubName, link)) onToast('캘린더 파일을 받았습니다. 열어서 추가해 주세요.'); }}>
                휴대폰 캘린더에 추가(.ics)
              </button>
            </div>
          )}
        </div>
      )}
      {map && (
        <a className="mini-btn" href={map} target="_blank" rel="noreferrer">
          <MapPin size={14} /> 지도
        </a>
      )}
      {!past && (
        <button type="button" className="mini-btn" onClick={() => void share()}>
          <Share2 size={14} /> 공유
        </button>
      )}
      {isHost && (
        <div style={{ position: 'relative', marginLeft: 'auto' }}>
          <button type="button" className="mini-btn" onClick={() => setMenu(menu === 'host' ? null : 'host')} aria-label="총무 메뉴" aria-expanded={menu === 'host'}>
            <MoreHorizontal size={15} /> 총무
          </button>
          {menu === 'host' && (
            <div className="menu-pop" role="menu">
              <button type="button" className="menu-item" role="menuitem" onClick={() => void copyList()} disabled={!attendees.length}>
                <ClipboardList size={16} /> 참석자 명단 복사
              </button>
              {!past && onMessageAttendees && (
                <button type="button" className="menu-item" role="menuitem" onClick={() => { setMenu(null); onMessageAttendees(); }} disabled={!attendees.length}>
                  <MessageSquare size={16} /> 참석자에게 메시지
                </button>
              )}
              {onCopyToNext && (
                <button type="button" className="menu-item" role="menuitem" onClick={() => { setMenu(null); onCopyToNext(); }}>
                  <CopyPlus size={16} /> {past ? '같은 모임 다시 만들기' : '다음 주로 복사'}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
