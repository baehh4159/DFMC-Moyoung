import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {dispatchApi} from '../src/apiGateway.js';
import {deliverOutbox} from '../src/kakaoChannel.js';
import {createWithParticipants,saveWaiting} from '../src/participation.js';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8084';
// 대기 신청: 정원이 찬 일정에 줄을 서고, 자리가 나면(취소·정원 증가) 순서대로 참석으로 바뀐다.
test('waitlist joins in order and promotes when a seat opens',async()=>{
 const app=initializeApp({projectId:'demo-moyoung-security'},'waitlist'),db=getFirestore(app);
 const call=async(path,method='GET',body={},token='')=>{
  const res=await dispatchApi(db,{url:new URL(path,'https://test.invalid'),method,body,token,ip:'wait-'+token.slice(0,8),headers:{}},{sendCode:async()=>{},sendUnlock:async()=>{}});
  return {status:res.status,data:await res.json()};
 };
 const user=(id,username,role='member',extra={})=>({id,username,name:username+' 실명',role,cell_name:'둔산제일교회',...extra});
 try {
  await Promise.all([
   db.doc('clubs/71').set({id:71,name:'탁구 모영',manager_ids:['7101']}),
   db.doc('cells/base').set({id:1,name:'둔산제일교회'}),
   db.doc('users/mgr71').set(user(7101,'mgr71')), db.doc('users/wa').set(user(7102,'wa')),
   db.doc('users/wb').set(user(7103,'wb')), db.doc('users/wc').set(user(7104,'wc')),
   db.doc('users/wguest').set(user(7105,'wguest','guest',{is_guest:true})),
   createWithParticipants(db,'club_schedules','sched_7101',{id:7101,club_id:71,title:'토요 탁구',event_date:'2099-01-03 10:00 ~ 12:00',location:'체육관',fee_info:'무료',max_attendees:1}),
   createWithParticipants(db,'club_schedules','sched_7102',{id:7102,club_id:71,title:'여유 있는 모임',event_date:'2099-01-10 10:00 ~ 12:00',max_attendees:5})]);
  const login=async u=>(await call('/api/auth/login','POST',{username:u,name:u+' 실명'})).data.token;
  const [mgr,a,b,c]=await Promise.all(['mgr71','wa','wb','wc'].map(login));
  const attend=(token,attending=true,id=7101)=>call(`/api/clubs/71/schedules/${id}/attend`,'POST',{attending},token);
  const wait=(token,waiting=true,id=7101)=>call(`/api/clubs/71/schedules/${id}/waitlist`,'POST',{waiting},token);

  assert.equal((await attend(a)).status,200);
  assert.equal((await attend(b)).status,409);
  // 줄 서기: 먼저 신청한 순서
  const first=await wait(b);
  assert.equal(first.status,200);
  assert.match(first.data.message,/대기 1번/);
  assert.equal((await wait(c)).data.message.includes('대기 2번'),true);
  assert.equal((await wait(a)).status,409); // 이미 참석
  assert.equal((await wait(b,true,7102)).status,409); // 자리 있음
  await assert.rejects(saveWaiting(db,'sched_7101',71,'wguest',true),{status:403});
  assert.equal((await call('/api/clubs/71/schedules/7101/waitlist','POST',{waiting:'yes'},b)).status,400);

  // 모영 화면: 대기 명단과 내 순번
  const detail=await call('/api/clubs/71','GET',{},c);
  const sched=detail.data.schedules.find(s=>s.id===7101);
  assert.deepEqual(sched.waitlist.map(w=>w.user_id),[7103,7104]);
  assert.equal(sched.my_waitlist_position,2);
  assert.equal(detail.data.schedules.find(s=>s.id===7102).waitlist,undefined);
  // 홈 카드: 대기 순번
  const lobby=await call('/api/lobby/data','GET',{},c);
  const card=lobby.data.schedules.find(s=>s.id===7101);
  assert.equal(card.my_waitlist_position,2);
  assert.equal(card.waitlist_count,2);

  // 참석자가 취소하면 대기 1번이 참석으로 바뀌고 카카오 알림이 쌓인다.
  const cancelled=await attend(a,false);
  assert.deepEqual(cancelled.data.attendees.map(x=>x.user_id),[7103]);
  const promotedOutbox=(await db.collection('_kakaoOutbox').where('action','==','promoted').get()).docs;
  assert.equal(promotedOutbox.length,1);
  assert.deepEqual(promotedOutbox[0].data().attendee_ids,[7103]);
  const delivered=[];
  await db.doc('kakao_links/wb').set({username:'wb',user_id:7103,bot_user_key:'bot-wb',notify_schedules:true,notify_messages:true});
  await deliverOutbox(db,promotedOutbox[0].id,{send:async(keys,data)=>{delivered.push({keys,data});return {sent:keys.length,failed:0};},config:{siteUrl:'https://example.test'}});
  assert.deepEqual(delivered[0].keys,['bot-wb']);
  assert.match(delivered[0].data.title,/탁구 모영\] 참석 확정/);
  assert.match(delivered[0].data.link,/club=71&schedule=7101/);
  assert.deepEqual((await db.collection('club_schedules/sched_7101/waitlist').get()).docs.map(d=>d.id),['id_7104']);

  // 대기 취소
  assert.match((await wait(c,false)).data.message,/대기를 취소/);
  assert.equal((await db.collection('club_schedules/sched_7101/waitlist').get()).size,0);

  // 정원을 늘리면 대기자를 옮긴다(총무만 수정 가능).
  await wait(c);
  await wait(a);
  const raised=await call('/api/clubs/71/schedules/7101','PUT',{max_attendees:2},mgr);
  assert.equal(raised.status,200);
  assert.deepEqual(raised.data.schedule.attendees.map(x=>x.user_id).sort(),[7103,7104]);
  const left=(await db.collection('club_schedules/sched_7101/waitlist').get()).docs.map(d=>d.id);
  assert.deepEqual(left,['id_7102']);
  // 대기 중에 직접 참석 신청하면(자리 생김) 대기 기록이 지워진다.
  await call('/api/clubs/71/schedules/7101','PUT',{max_attendees:3},mgr);
  assert.equal((await db.collection('club_schedules/sched_7101/attendance').get()).size,3);
  assert.equal((await db.collection('club_schedules/sched_7101/waitlist').get()).size,0);
 } finally { await deleteApp(app); }
});
