import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {dispatchApi} from '../src/apiGateway.js';
import {deliverOutbox} from '../src/kakaoChannel.js';
import {createWithParticipants} from '../src/participation.js';
import {queueReminders,dayLabel,isQuietHour} from '../src/kakaoReminders.js';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8084';
// 내 모임 목록, 참석자 단체 메시지·읽음 표시, 모임 리마인더, 카카오 채널 참석 신청.
test('my schedules, attendee messages, reminders and kakao attend',async()=>{
 const app=initializeApp({projectId:'demo-moyoung-security'},'convenience'),db=getFirestore(app);
 const kakao={config:()=>({skillKey:'skill-secret',siteUrl:'https://example.test'})};
 const call=async(path,method='GET',body={},token='',headers={})=>{
  const res=await dispatchApi(db,{url:new URL(path,'https://test.invalid'),method,body,token,ip:'conv-'+token.slice(0,8),headers},{sendCode:async()=>{},sendUnlock:async()=>{}},kakao);
  return {status:res.status,data:await res.json()};
 };
 const user=(id,username,role='member',extra={})=>({id,username,name:username+' 실명',role,cell_name:'둔산제일교회',...extra});
 const skill=(key,utterance)=>call('/api/kakao/skill','POST',{userRequest:{utterance,user:{id:key}}},'',{'x-moyoung-skill-key':'skill-secret'});
 const textOf=r=>r.data.template.outputs[0].simpleText.text;
 const now=Date.now(),hour=3600000;
 const sched=(id,club,startsAtMs,extra={})=>createWithParticipants(db,'club_schedules',`sched_${id}`,{id,club_id:club,title:`모임${id}`,
  event_date:'2099-01-01 19:00 ~ 21:00',location:'교회',fee_info:'무료',startsAtMs,endsAtMs:startsAtMs+2*hour,...extra});
 try {
  await Promise.all([
   db.doc('clubs/61').set({id:61,name:'등산 모영',manager_ids:['6101'],manager_names:'mgr61 실명'}),
   db.doc('clubs/62').set({id:62,name:'찬양 모영',manager_ids:['6105']}),
   db.doc('cells/base').set({id:1,name:'둔산제일교회'}),
   db.doc('users/mgr61').set(user(6101,'mgr61')), db.doc('users/mem61').set(user(6102,'mem61')),
   db.doc('users/mem62').set(user(6103,'mem62')), db.doc('users/guest61').set(user(6104,'guest61','guest',{is_guest:true})),
   db.doc('users/mgr62').set(user(6105,'mgr62'))]);
  const login=async u=>(await call('/api/auth/login','POST',{username:u,name:u+' 실명'})).data.token;
  const [mgr,mem,other]=await Promise.all(['mgr61','mem61','mem62'].map(login));
  // 일정: 6101(5시간 뒤, 리마인더 대상), 6102(3일 뒤), 6103(지난 일정), 6104(다른 모영, 2일 뒤, 정원 1)
  await Promise.all([sched(6101,61,now+5*hour),sched(6102,61,now+72*hour),sched(6103,61,now-48*hour),sched(6104,62,now+48*hour,{max_attendees:1})]);
  const attend=(token,club,id,attending=true)=>call(`/api/clubs/${club}/schedules/${id}/attend`,'POST',{attending},token);
  assert.equal((await attend(mem,61,6101)).status,200);
  assert.equal((await attend(mem,62,6104)).status,200);
  assert.equal((await attend(other,61,6101)).status,200);
  await db.doc('club_schedules/sched_6101/attendance/id_6104').set({user_id:6104,user_name:'guest61 실명',club_id:61,parent_id:6101});

  // 내 모임: 앞으로의 신청 일정만 시작 순으로
  const mine=await call('/api/me/schedules','GET',{},mem);
  assert.equal(mine.status,200);
  assert.deepEqual(mine.data.schedules.map(s=>s.id),[6101,6104]);
  assert.equal(mine.data.schedules[1].club_name,'찬양 모영');
  assert.equal((await call('/api/me/schedules').catch(e=>({status:e.status}))).status,401);

  // 참석자 단체 메시지: 총무만, 게스트·총무 본인은 빼고 각자 대화방으로
  assert.equal((await call('/api/clubs/61/schedules/6101/message','POST',{content:'우비 챙기세요'},mem)).status,403);
  assert.equal((await call('/api/clubs/61/schedules/6101/message','POST',{content:'  '},mgr)).status,400);
  assert.equal((await call('/api/clubs/61/schedules/6104/message','POST',{content:'다른 모영'},mgr)).status,403);
  const sentAll=await call('/api/clubs/61/schedules/6101/message','POST',{content:'우비 챙기세요'},mgr);
  assert.equal(sentAll.status,200);
  assert.equal(sentAll.data.sent,2);
  assert.equal(sentAll.data.skipped,1);
  const memThread=await call('/api/clubs/61/messages/6102','GET',{},mem);
  assert.equal(memThread.data.messages.at(-1).content,'[모임6101] 우비 챙기세요');
  // 읽음 표시: 구성원이 읽은 뒤 총무 쪽에서 상대 안 읽음 0
  const mgrView=await call('/api/clubs/61/messages/6103','GET',{},mgr);
  assert.equal(mgrView.data.thread.other_unread,1);
  assert.equal((await call('/api/clubs/61/messages/6102','GET',{},mgr)).data.thread.other_unread,0);

  // 리마인더: 24시간 안 일정 한 번만, 참석자에게만
  await Promise.all((await db.collection('_kakaoOutbox').get()).docs.map(d=>d.ref.delete()));
  const first=await queueReminders(db,now);
  assert.equal(first.queued,1);
  assert.equal((await queueReminders(db,now)).queued,0);
  const outbox=(await db.collection('_kakaoOutbox').where('action','==','reminder').get()).docs;
  assert.equal(outbox.length,1);
  assert.deepEqual([...outbox[0].data().attendee_ids].sort(),[6102,6103,6104]);
  const noonKst=Date.UTC(2026,0,1,3); // 한국 1월 1일 12시
  assert.equal(dayLabel(noonKst+5*hour,noonKst),'오늘');
  assert.equal(dayLabel(noonKst+20*hour,noonKst),'내일');
  assert.equal(dayLabel(noonKst+72*hour,noonKst),'곧');
  assert.equal(isQuietHour(Date.UTC(2026,0,1,14)),true); // 한국 23시
  assert.equal(isQuietHour(Date.UTC(2026,0,1,3)),false); // 한국 12시

  // 카카오 채널: 연결 후 일정 목록 → 번호로 참석 신청·취소, 내 일정
  const code=(await call('/api/kakao/link-code','POST',{},other)).data.code;
  assert.match(textOf(await skill('bot-62',`연결 ${code}`)),/연결되었습니다/);
  const sentKeys=[];
  await deliverOutbox(db,outbox[0].id,{send:async(keys,data)=>{sentKeys.push({keys,data});return {sent:keys.length,failed:0};}});
  assert.deepEqual(sentKeys[0].keys,['bot-62']);
  assert.match(sentKeys[0].data.title,/등산 모영\] (오늘|내일) 모임/);
  const list=textOf(await skill('bot-62','일정'));
  assert.match(list,/1\. \[등산 모영\] 모임6101 \(3명 · 신청함\)/);
  assert.match(list,/2\. \[찬양 모영\] 모임6104 \(1\/1명\)/);
  const full=await skill('bot-62','참석 2');
  assert.match(textOf(full),/모집 인원이 찼습니다[\s\S]*대기 2/);
  assert.equal(full.data.template.quickReplies[0].messageText,'대기 2');
  assert.match(textOf(await skill('bot-62','대기 2')),/대기 1번/);
  assert.match(textOf(await skill('bot-62','대기 취소 2')),/대기를 취소/);
  assert.match(textOf(await skill('bot-62','참석 취소 1')),/참석을 취소했습니다/);
  assert.match(textOf(await skill('bot-62','내 일정')),/신청한 모임이 없습니다/);
  await skill('bot-62','일정');
  assert.match(textOf(await skill('bot-62','참석 1')),/참석 신청했습니다[\s\S]*현재 3명/);
  assert.match(textOf(await skill('bot-62','내 일정')),/1\. \[등산 모영\] 모임6101/);
  assert.match(textOf(await skill('bot-62','참석 9')),/번호를 찾을 수 없습니다/);
 } finally { await deleteApp(app); }
});
