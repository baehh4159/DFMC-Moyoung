import React from 'react';

// 글·댓글·메시지 속 인터넷 주소를 눌러 열 수 있게 한다. 나머지 글자는 그대로 둔다.
const URL_RE = /(https?:\/\/[^\s<>"']+[^\s<>"'.,!?)\]}])/g;

export function linkify(text: string): React.ReactNode {
  if (!text || !/https?:\/\//.test(text)) return text;
  return text.split(URL_RE).map((part, i) => i % 2 === 1
    ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="auto-link" onClick={e => e.stopPropagation()}>{part}</a>
    : part);
}
