import { scheduleTimes } from '../../../functions/src/dateTime.js';

// 일정 편의 기능: 캘린더 추가, 지도, 공유 문구, 참석자 명단, 날짜 계산.
// 일정 문구는 한국 시간 "YYYY-MM-DD HH:MM ~ HH:MM" 형식이다.
export interface ScheduleLike {
  id: number;
  club_id?: number;
  title: string;
  event_date: string;
  location?: string;
  fee_info?: string;
  max_attendees?: number | null;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const pad = (n: number) => String(n).padStart(2, '0');
const kst = (ms: number) => new Date(ms + 9 * 3600000);

export function scheduleRange(s: ScheduleLike) {
  const { startsAtMs, endsAtMs } = scheduleTimes(s);
  if (startsAtMs === null) return null;
  const end = endsAtMs !== null && endsAtMs > startsAtMs ? endsAtMs : startsAtMs + 2 * 3600000;
  return { start: startsAtMs, end };
}

// "12월 8일(화) 19:00 ~ 21:00"
export function friendlyDate(s: ScheduleLike) {
  const range = scheduleRange(s);
  if (!range) return s.event_date;
  const a = kst(range.start), b = kst(range.end);
  const hasTime = /\d{1,2}:\d{2}/.test(s.event_date);
  const day = `${a.getUTCMonth() + 1}월 ${a.getUTCDate()}일(${WEEKDAYS[a.getUTCDay()]})`;
  return hasTime ? `${day} ${pad(a.getUTCHours())}:${pad(a.getUTCMinutes())} ~ ${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}` : day;
}

const hasPlace = (location?: string) => Boolean(location && location.trim() && location.trim() !== '미정');
export const mapUrl = (location?: string) => hasPlace(location) ? `https://map.kakao.com/link/search/${encodeURIComponent(location!.trim())}` : '';

export const scheduleLink = (clubId: number | string, scheduleId: number | string) =>
  `${window.location.origin}/?club=${clubId}&schedule=${scheduleId}`;

const utcStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

export function googleCalendarUrl(s: ScheduleLike, clubName: string, link: string) {
  const range = scheduleRange(s);
  if (!range) return '';
  const params = new URLSearchParams({
    action: 'TEMPLATE', text: `[${clubName}] ${s.title}`, dates: `${utcStamp(range.start)}/${utcStamp(range.end)}`,
    details: [s.fee_info ? `회비: ${s.fee_info}` : '', link].filter(Boolean).join('\n'), location: hasPlace(s.location) ? s.location! : '',
    ctz: 'Asia/Seoul',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

const icsText = (value: string) => value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

export function icsFor(s: ScheduleLike, clubName: string, link: string) {
  const range = scheduleRange(s);
  if (!range) return '';
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DFMC Moyoung//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:moyoung-${s.club_id ?? 0}-${s.id}@dfmc-moyoung`,
    `DTSTAMP:${utcStamp(Date.now())}`,
    `DTSTART:${utcStamp(range.start)}`,
    `DTEND:${utcStamp(range.end)}`,
    `SUMMARY:${icsText(`[${clubName}] ${s.title}`)}`,
    ...(hasPlace(s.location) ? [`LOCATION:${icsText(s.location!)}`] : []),
    `DESCRIPTION:${icsText([s.fee_info ? `회비: ${s.fee_info}` : '', link].filter(Boolean).join('\n'))}`,
    `URL:${link}`,
    // 하루 전과 1시간 전에 기기 캘린더가 알려 준다.
    'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(s.title)}`, 'END:VALARM',
    'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(s.title)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

export function downloadIcs(s: ScheduleLike, clubName: string, link: string) {
  const text = icsFor(s, clubName, link);
  if (!text) return false;
  const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `moyoung-${s.id}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

export function shareText(s: ScheduleLike, clubName: string, count?: number) {
  return [
    `[${clubName}] ${s.title}`,
    `일시: ${friendlyDate(s)}`,
    hasPlace(s.location) ? `장소: ${s.location}` : '',
    s.fee_info ? `회비: ${s.fee_info}` : '',
    count !== undefined ? `신청: ${count}${s.max_attendees ? `/${s.max_attendees}` : ''}명` : '',
  ].filter(Boolean).join('\n');
}

interface AttendeeLike { user_name?: string; userName?: string; user_cell?: string; cellName?: string; note?: string }
export function attendeeListText(s: ScheduleLike, clubName: string, attendees: AttendeeLike[]) {
  const lines = attendees.map((a, i) => {
    const name = a.user_name || a.userName || '';
    const cell = a.user_cell || a.cellName || '';
    return `${i + 1}. ${name}${cell ? ` (${cell})` : ''}${a.note ? ` - ${a.note}` : ''}`;
  });
  return [`[${clubName}] ${s.title}`, `${friendlyDate(s)}${hasPlace(s.location) ? ` · ${s.location}` : ''}`,
    `참석 ${attendees.length}명${s.max_attendees ? ` / 정원 ${s.max_attendees}명` : ''}`, ...lines].join('\n');
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 오래된 브라우저·웹뷰: 임시 입력칸으로 복사한다.
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

// 휴대폰 공유창이 있으면 쓰고, 없으면 복사한다. 반환값: 'shared' | 'copied' | 'failed'
export async function shareOrCopy(title: string, text: string, url: string) {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (error: any) {
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }
  return (await copyText(`${text}\n${url}`)) ? 'copied' : 'failed';
}

// 날짜 입력칸 값(YYYY-MM-DD) 계산. 한국 날짜 기준.
export const todayKst = () => {
  const d = kst(Date.now());
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};
export function addDays(date: string, days: number) {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}
// 오늘 이후(오늘 포함) 가장 가까운 해당 요일. weekday: 0=일 ... 6=토
export function nextWeekday(weekday: number, from = todayKst()) {
  const [y, m, d] = from.split('-').map(Number);
  const current = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return addDays(from, (weekday - current + 7) % 7);
}
// 같은 요일로 다음 주. 지난 날짜면 오늘 이후의 같은 요일로 맞춘다.
export function sameWeekdayAfter(date: string) {
  const next = addDays(date, 7);
  if (next >= todayKst()) return next;
  const [y, m, d] = date.split('-').map(Number);
  return nextWeekday(new Date(Date.UTC(y, m - 1, d)).getUTCDay());
}

// "2026-12-12 19:00 ~ 21:00" → 날짜 칸과 D-day 표시용. 형식이 다르면 null.
export function describeEventDate(text: string) {
  const m = String(text || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}:\d{2}))?(?:\s*~\s*(\d{1,2}:\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, start, end] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d));
  const kstToday = new Date(Date.now() + 9 * 3600000);
  const today = Date.UTC(kstToday.getUTCFullYear(), kstToday.getUTCMonth(), kstToday.getUTCDate());
  const diff = Math.round((date.getTime() - today) / 86400000);
  return {
    month: +mo,
    day: +d,
    weekday: WEEKDAYS[date.getUTCDay()],
    time: start ? `${+mo}월 ${+d}일 ${start}${end ? ` ~ ${end}` : ''}` : `${+mo}월 ${+d}일`,
    dday: diff < 0 ? '진행 중' : diff === 0 ? '오늘' : `D-${diff}`,
  };
}
