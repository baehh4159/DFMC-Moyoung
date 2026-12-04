import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {dispatchApi} from '../src/apiGateway.js';
import {createWithParticipants} from '../src/participation.js';
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8084';
// 참석 한마디와 카카오 채널 투표.
test('attendance notes and kakao poll voting',async()=>{
 const app=initializeApp({projectId:'demo-moyoung-security'},'note-vote'),db=getFirestore(app);
 const kakao={config:()=>({skillKey:'skill-secret',siteUrl:'https://example.test'})};
 const call=async(path,method='GET',body={},token='',headers={})=>{
  const res=await dispatchApi(db,{url:new URL(path,'https://test.invalid'),method,body,token,ip:'nv-'+token.slice(0,8),headers},{sendCode:async()=>{},sendUnlock:async()=>{}},kakao);
  return {status:res.status,data:await res.json()};
 };
 const user=(id,username)=>({id,username,name:username+' 실명',role:'member',cell_name:'둔산제일교회'});
 const skill=(key,utterance)=>call('/api/kakao/skill','POST',{userRequest:{utterance,user:{id:key}}},'',{'x-moyoung-skill-key':'skill-secret'});
 const textOf=r=>r.data.template.outputs[0].simpleText.text;
 try {
  await Promise.all([
   db.doc('clubs/91').set({id:91,name:'볼링 모영',manager_ids:['9101']}),
   db.doc('clubs/92').set({id:92,name:'독서 모영',manager_ids:[]}),
   db.doc('cells/base').set({id:1,name:'둔산제일교회'}),
   db.doc('users/mgr91').set(user(9101,'mgr91')), db.doc('users/na').set(user(9102,'na')), db.doc('users/nb').set(user(9103,'nb')),
   createWithParticipants(db,'club_schedules','sched_9101',{id:9101,club_id:91,title:'볼링 번개',event_date:'2099-02-01 19:00 ~ 21:00'}),
   createWithParticipants(db,'club_schedules','sched_9102',{id:9102,club_id:91,title:'지난 볼링',event_date:'2020-02-01 19:00 ~ 21:00'})]);
  const login=async u=>(await call('/api/auth/login','POST',{username:u,name:u+' 실명'})).data.token;
  const [mgr,a,b]=await Promise.all(['mgr91','na','nb'].map(login));
  const note=(token,text,id=9101,club=91)=>call(`/api/clubs/${club}/schedules/${id}/note`,'POST',{note:text},token);

  // 참석 전에는 남길 수 없고, 40자를 넘길 수 없다.
  assert.equal((await note(a,'차량 2명 가능')).status,409);
  await call('/api/clubs/91/schedules/9101/attend','POST',{attending:true},a);
  await call('/api/clubs/91/schedules/9101/attend','POST',{attending:true},b);
  assert.equal((await note(a,'가'.repeat(41))).status,400);
  assert.equal((await note(a,12)).status,400);
  const saved=await note(a,'  차량   2명 가능  ');
  assert.equal(saved.status,200);
  assert.equal(saved.data.note,'차량 2명 가능');
  // 한마디를 남겨도 신청 순서는 그대로다.
  assert.deepEqual(saved.data.attendees.map(x=>[x.user_id,x.note??'']),[[9102,'차량 2명 가능'],[9103,'']]);
  const detail=await call('/api/clubs/91','GET',{},b);
  assert.equal(detail.data.schedules.find(s=>s.id===9101).attendees[0].note,'차량 2명 가능');
  assert.match((await note(a,'')).data.message,/지웠습니다/);
  assert.equal((await note(a,'끝난 모임',9102)).status,400);
  assert.equal((await note(a,'다른 모영',9101,92)).status,403);

  // 카카오 투표: 목록 → 선택지 → 번호로 투표 → 내 선택 표시
  assert.equal((await call('/api/clubs/91/polls','POST',{title:'다음 볼링장',options:['A 볼링장','B 볼링장'],end_date:'2099-01-20T18:00'},mgr)).status,200);
  const code=(await call('/api/kakao/link-code','POST',{},a)).data.code;
  assert.match(textOf(await skill('bot-na',`연결 ${code}`)),/연결되었습니다/);
  const list=textOf(await skill('bot-na','투표'));
  assert.match(list,/1\. \[볼링 모영\] 다음 볼링장 \(0명 참여\)\n   마감 1월 20일 18:00/);
  const view=await skill('bot-na','투표 1');
  assert.match(textOf(view),/1\) A 볼링장 \(0명\)\n2\) B 볼링장 \(0명\)/);
  assert.equal(view.data.template.quickReplies[1].messageText,'투표 1-2');
  assert.match(textOf(await skill('bot-na','투표 1-2')),/"B 볼링장"에 투표했습니다/);
  assert.match(textOf(await skill('bot-na','투표 1')),/2\) B 볼링장 \(1명\) - 내 선택/);
  assert.match(textOf(await skill('bot-na','투표')),/1명 참여 · 투표함/);
  assert.match(textOf(await skill('bot-na','투표 1-5')),/선택지 번호를 찾을 수 없습니다/);
  assert.match(textOf(await skill('bot-na','투표 7')),/투표 번호를 찾을 수 없습니다/);
  const ballots=(await db.collection('club_polls').where('club_id','==',91).get()).docs[0];
  assert.equal((await ballots.ref.collection('ballots').doc('id_9102').get()).data().selected_option,'B 볼링장');
 } finally { await deleteApp(app); }
});
