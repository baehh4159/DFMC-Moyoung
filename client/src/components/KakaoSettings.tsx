import React, { useEffect, useRef, useState } from 'react';
import { MessageCircle, Copy } from 'lucide-react';
import { KakaoStatus } from '../types';

// 내 정보 > 카카오톡 알림. 연결 번호를 받아 채널 대화창에 보내면 연결된다.
export const KakaoSettings: React.FC = () => {
  const [status, setStatus] = useState<KakaoStatus | null>(null);
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const pollRef = useRef<number | null>(null);

  const load = async () => {
    const res = await fetch('/api/kakao/status');
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '카카오톡 연결 정보를 불러오지 못했습니다.');
    setStatus(data);
    return data as KakaoStatus;
  };

  useEffect(() => {
    load().catch(e => setError(e.message));
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, []);

  // 번호를 받은 뒤에는 채널에서 연결될 때까지 잠깐씩 확인한다.
  useEffect(() => {
    if (!code) return;
    pollRef.current = window.setInterval(async () => {
      if (Date.parse(code.expires_at) <= Date.now()) { setCode(null); return; }
      const next = await load().catch(() => null);
      if (next?.linked) setCode(null);
    }, 4000);
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, [code]);

  const requestCode = async () => {
    setBusy(true); setError('');
    try {
      const res = await fetch('/api/kakao/link-code', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setCode({ code: data.code, expires_at: data.expires_at });
    } catch (e: any) { setError(e.message || '연결 번호를 받지 못했습니다.'); }
    finally { setBusy(false); }
  };

  const update = async (patch: Partial<KakaoStatus>) => {
    if (!status) return;
    const before = status;
    setStatus({ ...status, ...patch });
    try {
      const res = await fetch('/api/kakao/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
    } catch (e: any) { setStatus(before); setError(e.message); }
  };

  const unlink = async () => {
    if (!confirm('카카오톡 연결을 해제할까요? 알림과 채널 대화가 멈춥니다.')) return;
    setBusy(true);
    try {
      await fetch('/api/kakao/unlink', { method: 'POST' });
      await load();
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };

  const copy = async () => {
    if (!code) return;
    try { await navigator.clipboard.writeText(`연결 ${code.code}`); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch {}
  };

  if (!status) return error ? <div className="auth-error">{error}</div> : null;

  if (!status.enabled) {
    return (
      <div className="kakao-panel" style={{ background: 'var(--color-card-subtle)' }}>
        <h4 style={{ color: 'var(--color-text-sub)' }}><MessageCircle size={16} /> 카카오톡 알림</h4>
        <p style={{ color: 'var(--color-text-muted)' }}>카카오톡 채널 연결을 준비하고 있습니다.</p>
      </div>
    );
  }

  return (
    <div className="kakao-panel">
      <h4><MessageCircle size={16} /> 카카오톡 알림</h4>
      {status.linked ? (
        <>
          <p>{status.channel_name}과 연결되어 있습니다. 채널 대화창에서 메시지를 확인하고 바로 답장할 수 있습니다.</p>
          <div style={{ background: '#fff', borderRadius: 12, padding: '0 14px', marginTop: 12 }}>
            <div className="setting-row">
              <div><div className="t">모임 알림</div><div className="s">새 모임, 일정 변경·취소</div></div>
              <button className={`switch ${status.notify_schedules ? 'on' : ''}`} aria-pressed={status.notify_schedules} aria-label="모임 알림" onClick={() => update({ notify_schedules: !status.notify_schedules })} />
            </div>
            <div className="setting-row">
              <div><div className="t">메시지 알림</div><div className="s">총무·구성원 1:1 메시지</div></div>
              <button className={`switch ${status.notify_messages ? 'on' : ''}`} aria-pressed={status.notify_messages} aria-label="메시지 알림" onClick={() => update({ notify_messages: !status.notify_messages })} />
            </div>
          </div>
          {!status.notify_enabled && <p style={{ marginTop: 10 }}>알림 발송은 채널 설정이 끝나면 시작됩니다.</p>}
          <button className="link-btn" style={{ color: '#7a6a12', marginTop: 8 }} onClick={unlink} disabled={busy}>연결 해제</button>
        </>
      ) : code ? (
        <>
          <p>아래 문구를 카카오톡 채널 대화창에 보내 주세요. 10분 동안 쓸 수 있습니다.</p>
          <div className="kakao-code">연결 {code.code}</div>
          <div style={{ display: 'grid', gridTemplateColumns: status.channel_url ? '1fr 1fr' : '1fr', gap: 8, marginTop: 8 }}>
            <button className="btn btn-secondary" onClick={copy} style={{ background: '#fff' }}><Copy size={15} /> {copied ? '복사됨' : '문구 복사'}</button>
            {status.channel_url && <a className="btn btn-kakao" href={status.channel_url} target="_blank" rel="noreferrer">채널 열기</a>}
          </div>
        </>
      ) : (
        <>
          <p>새 모임과 일정 변경, 총무와의 1:1 메시지를 카카오톡으로 받고 채널 대화창에서 답장할 수 있습니다.</p>
          <button className="btn btn-kakao btn-block" style={{ marginTop: 12 }} onClick={requestCode} disabled={busy}>
            {busy ? '준비 중...' : '카카오톡 연결하기'}
          </button>
        </>
      )}
      {error && <div className="auth-error">{error}</div>}
    </div>
  );
};
