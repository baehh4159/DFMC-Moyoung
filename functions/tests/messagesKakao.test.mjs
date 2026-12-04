import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {dispatchApi} from '../src/apiGateway.js';
import {deliverOutbox} from '../src/kakaoChannel.js';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8084';
// 총무↔구성원 1:1 메시지 권한, 일정 수정·취소 알림, 카카오톡 채널 연결·대화·발송 대기열.
test('manager/member messages and kakao channel',async()=>{
 const app=initializeApp({projectId:'demo-moyoung-security'},'messages-kakao'),db=getFirestore(app);
 const kakao={config:()=>({skillKey:'skill-secret',siteUrl:'https://example.test'})};
 const call=async(path,method='GET',body={},token='',headers={})=>{
  const res=await dispatchApi(db,{url:new URL(path,'https://test.invalid'),method,body,token,ip:'msg-'+token.slice(0,8),headers},{sendCode:async()=>{},sendUnlock:async()=>{}},kakao);
  return {status:res.status,data:await res.json()};
 };
 const user=(id,username,role='member',extra={})=>({id,username,name:username+' 실명',role,cell_name:'둔산제일교회',...extra});
 const skill=(key,utterance,secret='skill-secret')=>call('/api/kakao/skill','POST',{userRequest:{utterance,user:{id:key,type:'botUserKey',properties:{plusfriendUserKey:'pf-'+key}}}},'',{'x-moyoung-skill-key':secret});
 const textOf=r=>r.data.template.outputs[0].simpleText.text;
 const pending=async()=>(await db.collection('_kakaoOutbox').where('status','==','pending').get()).docs;
 const sent=[];
 const deliverAll=async()=>{for(const d of await pending()) await deliverOutbox(db,d.id,{send:async(keys,data)=>{sent.push({keys,data});return {sent:keys.length,failed:0};}});};
 try {
  await Promise.all([
   db.doc('clubs/51').set({id:51,name:'풋살 모영',manager_ids:['5101'],manager_names:'mgr51 실명'}),
   db.doc('clubs/52').set({id:52,name:'총무없음',manager_ids:[]}),
   db.doc('cells/base').set({id:1,name:'둔산제일교회'}),
   db.doc('users/mgr51').set(user(5101,'mgr51')), db.doc('users/mem51').set(user(5102,'mem51')),
   db.doc('users/mem52').set(user(5103,'mem52')), db.doc('users/head51').set(user(5105,'head51','head_admin'))]);
  const login=async u=>(await call('/api/auth/login','POST',{username:u,name:u+' 실명'})).data.token;
  const [mgr,mem,other,head]=await Promise.all(['mgr51','mem51','mem52','head51'].map(login));

  // 구성원 → 총무 문의
  assert.equal((await call('/api/clubs/51/messages','POST',{content:'  '},mem)).status,400);
  assert.equal((await call('/api/clubs/52/messages','POST',{content:'총무 없음'},mem)).status,400);
  const ask=await call('/api/clubs/51/messages','POST',{content:'이번 주 회비는 얼마인가요?'},mem);
  assert.equal(ask.status,200);
  // 다른 구성원, 총무가 아닌 전체 관리자는 남의 대화를 볼 수 없다. 구성원은 남에게 보낼 수 없다.
  assert.equal((await call('/api/clubs/51/messages/5102','GET',{},other)).status,403);
  assert.equal((await call('/api/clubs/51/messages/5102','GET',{},head)).status,403);
  assert.equal((await call('/api/clubs/51/messages','POST',{content:'몰래',member_id:5102},other)).status,403);
  assert.equal((await call('/api/clubs/51/message-members','GET',{},mem)).status,403);
  // 총무 문의함
  const inbox=await call('/api/messages','GET',{},mgr);
  assert.equal(inbox.data.unread,1);
  assert.equal(inbox.data.threads[0].side,'manager');
  assert.equal(inbox.data.threads[0].member_name,'mem51 실명');
  const opened=await call('/api/clubs/51/messages/5102','GET',{},mgr);
  assert.equal(opened.data.messages.length,1);
  assert.equal((await call('/api/messages/unread','GET',{},mgr)).data.unread,0);
  // 총무 → 구성원 답장, 총무는 자기 모영에 구성원으로 보낼 수 없다
  assert.equal((await call('/api/clubs/51/messages','POST',{content:'자기 자신'},mgr)).status,400);
  assert.equal((await call('/api/clubs/51/messages','POST',{content:'1만원입니다.',member_id:5102},mgr)).status,200);
  assert.equal((await call('/api/messages/unread','GET',{},mem)).data.unread,1);
  const targets=await call('/api/clubs/51/message-members','GET',{},mgr);
  assert.ok(targets.data.members.some(m=>m.id===5103)&&!targets.data.members.some(m=>m.id===5101));

  // 카카오톡 채널 연결
  assert.equal((await skill('bot-mem','도움말','wrong').catch(e=>({status:e.status}))).status,403);
  assert.match(textOf(await skill('bot-mem','메시지')),/먼저 모영 계정을 연결/);
  const code=(await call('/api/kakao/link-code','POST',{},mem)).data.code;
  assert.match(code,/^\d{6}$/);
  assert.match(textOf(await skill('bot-mem',`연결 ${code==='000000'?'111111':'000000'}`)),/만료/);
  assert.match(textOf(await skill('bot-mem',`연결 ${code}`)),/연결되었습니다/);
  assert.equal((await call('/api/kakao/status','GET',{},mem)).data.linked,true);
  // 대기열의 메시지 알림: 총무 답장은 연결된 구성원에게, 구성원 문의는 연결 안 된 총무라 보내지 않는다.
  await deliverAll();
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].keys,['bot-mem']);
  assert.match(sent[0].data.text,/1만원입니다/);
  assert.match(sent[0].data.link,/\?club=\d+&msg=me$/);
  // 채널에서 메시지함 → 대화 열기 → 바로 입력해 답장
  assert.match(textOf(await skill('bot-mem','메시지')),/풋살 모영/);
  assert.match(textOf(await skill('bot-mem','대화 1')),/1만원입니다/);
  assert.match(textOf(await skill('bot-mem','감사합니다')),/총무에게 보냈습니다/);
  const thread=(await call('/api/clubs/51/messages/5102','GET',{},mgr)).data;
  assert.equal(thread.messages.at(-1).content,'감사합니다');
  assert.equal(thread.messages.at(-1).via,'kakao');

  // 일정 등록·수정·취소 알림
  sent.length=0;
  await call('/api/kakao/settings','POST',{notify_messages:false},mem);
  const created=(await call('/api/clubs/51/schedules','POST',{title:'토요 풋살',event_date:'2099-03-01 19:00 ~ 21:00',location:'운동장',max_attendees:5},mgr)).data.schedule;
  await call('/api/clubs/51/schedules','POST',{title:'알림 없음',event_date:'2099-03-02 19:00 ~ 21:00',notify_kakao:false},mgr);
  await deliverAll();
  assert.equal(sent.length,1);
  assert.match(sent[0].data.title,/새 모임/);
  assert.equal((await call(`/api/clubs/51/schedules/${created.id}`,'PUT',{title:'바뀜'},mem)).status,403);
  await call(`/api/clubs/51/schedules/${created.id}/attend`,'POST',{attending:true},mem);
  await call(`/api/clubs/51/schedules/${created.id}/attend`,'POST',{attending:true},other);
  assert.equal((await call(`/api/clubs/51/schedules/${created.id}`,'PUT',{max_attendees:1},mgr)).status,400);
  const edited=await call(`/api/clubs/51/schedules/${created.id}`,'PUT',{title:'토요 풋살(장소 변경)',location:'실내 구장',event_date:'2099-03-01 19:00 ~ 21:00'},mgr);
  assert.equal(edited.status,200);
  assert.deepEqual(edited.data.changes,['모임명','장소']);
  assert.equal(edited.data.schedule.attendees.length,2);
  assert.equal((await db.doc(`club_schedules/sched_${created.id}`).get()).data().location,'실내 구장');
  await call(`/api/clubs/51/schedules/${created.id}`,'DELETE',{},mgr);
  await deliverAll();
  // 대기열 문서 순서는 정해져 있지 않으므로 제목으로 찾는다.
  assert.equal(sent.length,3);
  assert.match(sent.find(s=>/모임 변경/.test(s.data.title)).data.text,/변경: 모임명, 장소/);
  assert.deepEqual(sent.find(s=>/모임 취소/.test(s.data.title)).keys,['bot-mem']);
  // 연결 해제 후에는 채널에서 다시 연결을 안내한다.
  await call('/api/kakao/unlink','POST',{},mem);
  assert.match(textOf(await skill('bot-mem','메시지')),/먼저 모영 계정을 연결/);
 } finally { await deleteApp(app); }
});
