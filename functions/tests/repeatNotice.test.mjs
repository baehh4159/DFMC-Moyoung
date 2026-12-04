import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {dispatchApi} from '../src/apiGateway.js';
import {deliverOutbox} from '../src/kakaoChannel.js';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8084';
// 매주 반복 일정 등록과 카카오 채널 '공지' 명령.
test('weekly repeat schedules and kakao notice command',async()=>{
 const app=initializeApp({projectId:'demo-moyoung-security'},'repeat-notice'),db=getFirestore(app);
 const kakao={config:()=>({skillKey:'skill-secret',siteUrl:'https://example.test'})};
 const call=async(path,method='GET',body={},token='',headers={})=>{
  const res=await dispatchApi(db,{url:new URL(path,'https://test.invalid'),method,body,token,ip:'rep-'+token.slice(0,8),headers},{sendCode:async()=>{},sendUnlock:async()=>{}},kakao);
  return {status:res.status,data:await res.json()};
 };
 const user=(id,username,role='member')=>({id,username,name:username+' 실명',role,cell_name:'둔산제일교회'});
 const skill=(key,utterance)=>call('/api/kakao/skill','POST',{userRequest:{utterance,user:{id:key}}},'',{'x-moyoung-skill-key':'skill-secret'});
 const textOf=r=>r.data.template.outputs[0].simpleText.text;
 try {
  await Promise.all([
   db.doc('clubs/81').set({id:81,name:'배드민턴 모영',manager_ids:['8101']}),
   db.doc('cells/base').set({id:1,name:'둔산제일교회'}),
   db.doc('users/mgr81').set(user(8101,'mgr81')), db.doc('users/mem81').set(user(8102,'mem81')), db.doc('users/head81').set(user(8103,'head81','head_admin'))]);
  const login=async u=>(await call('/api/auth/login','POST',{username:u,name:u+' 실명'})).data.token;
  const [mgr,mem,head]=await Promise.all(['mgr81','mem81','head81'].map(login));
  const base={title:'수요 배드민턴',event_date:'2099-03-04 19:00 ~ 21:00',location:'체육관',fee_info:'5,000원'};

  // 반복 횟수 검사
  assert.equal((await call('/api/clubs/81/schedules','POST',{...base,repeat_weeks:9},mgr)).status,400);
  assert.equal((await call('/api/clubs/81/schedules','POST',{...base,repeat_weeks:'두 번'},mgr)).status,400);
  assert.equal((await call('/api/clubs/81/schedules','POST',{...base,repeat_weeks:4},mem)).status,403);

  // 4주 반복: 같은 요일·시간, 첫 일정만 상단 고정, 알림은 한 번
  const made=await call('/api/clubs/81/schedules','POST',{...base,repeat_weeks:4},mgr);
  assert.equal(made.status,200);
  assert.match(made.data.message,/매주 4회/);
  assert.deepEqual(made.data.schedules.map(s=>s.event_date),
   ['2099-03-04 19:00 ~ 21:00','2099-03-11 19:00 ~ 21:00','2099-03-18 19:00 ~ 21:00','2099-03-25 19:00 ~ 21:00']);
  const stored=(await db.collection('club_schedules').where('club_id','==',81).get()).docs.map(d=>d.data()).sort((a,b)=>a.startsAtMs-b.startsAtMs);
  assert.equal(stored.length,4);
  assert.deepEqual(stored.map(s=>s.is_pinned),[1,0,0,0]);
  assert.equal(stored[1].startsAtMs-stored[0].startsAtMs,7*86400000);
  assert.equal(stored.every(s=>s.participation_v===2),true);
  const outbox=(await db.collection('_kakaoOutbox').where('club_id','==',81).get()).docs;
  assert.equal(outbox.length,1);
  assert.equal(outbox[0].data().repeat_count,4);
  const sent=[];
  await db.doc('kakao_links/mem81').set({username:'mem81',user_id:8102,bot_user_key:'bot-81',notify_schedules:true,notify_messages:true});
  await deliverOutbox(db,outbox[0].id,{send:async(keys,data)=>{sent.push({keys,data});return {sent:keys.length,failed:0};}});
  assert.match(sent[0].data.text,/매주 같은 시간 4회/);
  // 반복 없이 만들면 예전과 같다.
  const single=await call('/api/clubs/81/schedules','POST',{...base,title:'한 번 모임',notify_kakao:false},mgr);
  assert.equal(single.data.schedules.length,1);
  assert.equal(single.data.message,'일정이 생성되었습니다.');

  // 카카오 '공지': 숨긴 공지는 빼고 가장 최근 것
  const code=(await call('/api/kakao/link-code','POST',{},mem)).data.code;
  await db.doc('kakao_links/mem81').delete();
  assert.match(textOf(await skill('bot-81b',`연결 ${code}`)),/연결되었습니다/);
  assert.match(textOf(await skill('bot-81b','공지')),/공지가 없습니다/);
  await Promise.all([
   db.doc('notices/1').set({id:1,title:'성탄 예배 안내',content:'12월 25일 오전 11시',author_name:'교회 사무실',created_at:'2026-12-01T00:00:00.000Z',is_active:1}),
   db.doc('notices/2').set({id:2,title:'숨긴 공지',content:'보이면 안 됨',created_at:'2026-12-03T00:00:00.000Z',is_active:0}),
   db.doc('notices/3').set({id:3,title:'예전 공지',content:'지난 내용',created_at:'2026-11-01T00:00:00.000Z'})]);
  const notice=textOf(await skill('bot-81b','공지'));
  assert.match(notice,/^\[교회 공지\] 성탄 예배 안내\n\n12월 25일 오전 11시\n- 교회 사무실/);
  assert.doesNotMatch(notice,/숨긴 공지/);

  // 관리자 공지의 카카오 발송: 고른 경우에만, 표시 중인 공지만
  const noticeOutbox=async()=>(await db.collection('_kakaoOutbox').where('type','==','notice').get()).docs;
  assert.equal((await call('/api/head-admin/notices','POST',{title:'보통 공지',content:'내용'},head)).status,200);
  assert.equal((await call('/api/head-admin/notices','POST',{title:'숨긴 공지',content:'내용',is_active:0,notify_kakao:true},head)).status,200);
  assert.equal((await noticeOutbox()).length,0);
  assert.equal((await call('/api/head-admin/notices','POST',{title:'송년 예배',content:'12월 31일 밤 10시',notify_kakao:true},mem)).status,403);
  const posted=await call('/api/head-admin/notices','POST',{title:'송년 예배',content:'12월 31일 밤 10시',notify_kakao:true},head);
  assert.match(posted.data.message,/카카오톡으로 알립니다/);
  const queued=await noticeOutbox();
  assert.equal(queued.length,1);
  const noticeSent=[];
  await deliverOutbox(db,queued[0].id,{send:async(keys,data)=>{noticeSent.push({keys,data});return {sent:keys.length,failed:0};},config:{siteUrl:'https://example.test'}});
  // 같은 에뮬레이터를 쓰는 다른 테스트의 연결도 받을 수 있어 포함 여부만 본다.
  assert.ok(noticeSent[0].keys.includes('bot-81b'));
  assert.equal(noticeSent[0].data.title,'[교회 공지] 송년 예배');
  assert.equal(noticeSent[0].data.text,'12월 31일 밤 10시');
 } finally { await deleteApp(app); }
});
