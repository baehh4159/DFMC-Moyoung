# 총무↔구성원 메시지와 카카오톡 채널 연동

2026-12-04 구현. **미배포.** 로컬 에뮬레이터 테스트(`functions/tests/messagesKakao.test.mjs`, `convenience.test.mjs`, `waitlist.test.mjs`)와 로컬 화면으로만 확인했다. 실제 카카오 채널·챗봇과의 연결은 아래 설정 후 운영에서 처음 확인해야 한다.

## 1. 기능 요약

| 기능 | 구성원 | 총무(`manager_ids`) |
| --- | --- | --- |
| 웹 1:1 메시지 | 자기 모영 총무들에게 문의, 자기 대화만 조회 | 모영 문의함에서 모든 문의 조회, 원하는 구성원에게 먼저 보내기 |
| 카카오톡 채널 대화 | `문의`, `메시지`, `대화 N`, 바로 답장 | 같은 명령으로 받은 문의 확인·답장 |
| 모임 알림 | 새 모임·변경·취소 알림, 신청한 모임 하루 전 알림, 대기 → 참석 확정 알림 | 일정 등록/수정 시 알림 여부 선택(기본 켬) |
| 채널에서 참석 | `일정` → `참석 N` / `참석 취소 N` / `대기 N`, `내 일정` | 같음 |
| 참석자 단체 메시지 | 받기(각자 1:1 대화방으로) | 일정 카드 [총무] → [참석자에게 메시지] |

- 한 대화방은 `모영 + 구성원` 하나다. 총무가 여러 명이면 같은 대화방을 함께 본다. 구성원끼리는 메시지를 보낼 수 없다.
- 전체·서버 관리자도 `manager_ids`에 없으면 남의 대화를 볼 수 없다.
- 게스트는 메시지와 카카오 연결을 쓸 수 없다.
- 모임 알림은 새 모임 등록, 일정 수정(바뀐 항목만 표시), 앞으로의 일정 삭제(취소)에서 나간다. 받는 사람은 카카오 연결과 `모임 알림`을 켠 성도 전체다(홈 일정처럼 모영 구분 없이 공개되는 범위). 취소 알림은 참석 신청자에게만 간다. 작성한 총무 본인은 제외한다.
- 리마인더: `remindKakaoSchedules`가 매시간 시작 24시간 안(30분 이내 제외)으로 들어온 일정을 찾아 참석 신청자에게 한 번 보낸다. 밤 10시~아침 8시(한국 시간)에는 보내지 않고 다음 실행으로 미룬다. `_kakaoReminders/{일정문서}_{시작시각}` 표시와 대기열 문서를 한 batch로 만들어 같은 일정·시각에는 한 번만 나간다. 일시를 바꾸면 새 시각으로 다시 알린다.
- 대기 → 참석 확정: 정원이 찬 일정에 대기한 성도는 참석 취소나 정원 증가로 자리가 나면 먼저 대기한 순서대로 자동 참석 처리되고(`promoteWaitlist`, 트랜잭션) 그 사람에게만 알림이 간다.
- 교회 공지: 전체·미디어 관리자가 공지를 저장할 때 [카카오톡 채널로도 알리기]를 고른 경우에만 `모임 알림`을 켠 성도에게 보낸다(기본 끔, 유료 발송 확인 창).
- 매주 반복으로 여러 일정을 한 번에 만들면 새 모임 알림은 첫 일정 한 번만, "매주 같은 시간 N회"를 붙여 보낸다.
- 다가오는 일정·내 일정·리마인더는 `endsAtMs`·`startsAtMs`가 저장된 일정만 대상이다. 일정 등록·수정 API는 항상 저장한다.
- 알림 링크: 모임 알림은 `?club=모영&schedule=일정`(그 일정 카드로 이동·강조), 메시지 알림은 `?club=모영&msg=me`(구성원) 또는 `&msg=구성원ID`(총무)로 그 대화방을 바로 연다.

## 2. 구조

```
웹 화면 ─/api/messages, /api/clubs/:id/messages─▶ api(Cloud Functions) ─▶ club_threads/{club}_{member}/messages
                                                         │
                                                         └─ 같은 batch로 _kakaoOutbox 문서 추가
_kakaoOutbox 생성 ─▶ deliverKakaoOutbox(트리거) ─▶ 카카오 이벤트 API(bot-api.kakao.com) ─▶ 채널 친구에게 발송

카카오톡 채널 대화창 ─▶ 오픈빌더 스킬 ─POST /api/kakao/skill (x-moyoung-skill-key)─▶ api ─▶ 같은 메시지 로직
```

- 발송은 대기열(`_kakaoOutbox`)과 트리거로 분리했다. API 응답이 카카오 발송을 기다리지 않고, 트리거는 `pending → sending` 트랜잭션으로 한 번만 처리한다. 대기열 문서는 30일 뒤 `cleanApiSessions`가 지운다.
- 계정 연결은 전화번호 없이 6자리 번호로 한다. 웹 `내 정보 > 카카오톡 알림 > 카카오톡 연결하기`에서 받은 `연결 123456`을 10분 안에 채널 대화창에 보내면 `kakao_links/{아이디}`에 botUserKey가 저장된다.
- 채널에서 메시지 알림을 받은 뒤 30분 동안은 명령 없이 입력한 말이 그 대화방 답장으로 간다.

### 파일

| 파일 | 역할 |
| --- | --- |
| `functions/src/messages.js` | 대화방·권한·안 읽음 수·발송 대기열 추가 |
| `functions/src/kakaoChannel.js` | 연결 번호, 알림 설정, 스킬 대화 명령, 이벤트 API 발송, 대기열 처리 |
| `functions/src/kakaoOutbox.js` | 대기열 문서 형식(undefined 제거, 만료 시각) |
| `functions/src/kakaoTriggers.js` | `deliverKakaoOutbox` Firestore 트리거, `remindKakaoSchedules` 매시간 리마인더 |
| `functions/src/kakaoReminders.js` | 리마인더 대상 찾기, 조용한 시간, 오늘/내일 표시 |
| `functions/src/mySchedules.js` | 다가오는 일정, 내가 신청한 일정(웹 `내가 신청한 모임`, 채널 `내 일정`) |
| `functions/src/participation.js` | 참석 저장, 대기 신청(`saveWaiting`)과 자동 참석 처리(`promoteWaitlist`) |
| `functions/src/legacyApi.ts` | 메시지 라우트, `PUT /api/clubs/:id/schedules/:sid`(일정 수정), 일정 등록·수정·취소 알림 대기열 |
| `functions/src/apiGateway.js`, `api.js` | `/api/kakao/skill`(세션 없음, 스킬 키 검사), `/api/kakao/*`(로그인 필요), Secret 연결 |
| `client/src/components/MessagesSheet.tsx` | 메시지함·대화·받는 사람 선택 시트 |
| `client/src/components/KakaoSettings.tsx` | 내 정보의 카카오톡 연결·알림 설정 |

### API

| 메서드 · 경로 | 설명 |
| --- | --- |
| `GET /api/messages` | 내 대화 목록, 안 읽음 수, 문의 가능한 모영 |
| `GET /api/messages/unread` | 안 읽음 수(헤더 배지, 60초마다) |
| `GET /api/clubs/:id/messages/:memberId` | 대화 열기(읽음 처리) |
| `POST /api/clubs/:id/messages` | `{content, member_id?}` 보내기. 총무는 `member_id` 필수 |
| `GET /api/clubs/:id/message-members` | 총무가 보낼 수 있는 구성원 목록 |
| `PUT /api/clubs/:id/schedules/:sid` | 일정 수정. `notify_kakao:false`면 알림 생략. 정원을 늘리면 대기자를 참석으로 옮긴다 |
| `POST /api/clubs/:id/schedules/:sid/message` | `{content}` 총무가 참석자 각자에게 1:1 메시지(게스트·총무 제외, 앞에 `[모임명]`) |
| `POST /api/clubs/:id/schedules/:sid/waitlist` | `{waiting}` 정원이 찬 일정 대기 신청·취소(게스트 불가) |
| `GET /api/me/schedules` | 내가 신청한 앞으로의 모임(시작 순) |
| `GET /api/kakao/status`, `POST /api/kakao/link-code`, `POST /api/kakao/settings`, `POST /api/kakao/unlink` | 연결 상태·번호·알림 설정·해제 |
| `POST /api/kakao/skill` | 카카오 오픈빌더 스킬 전용 |

## 3. 운영 설정 순서

카카오 쪽 준비는 채널 관리자 계정으로 직접 해야 한다. 비밀값은 소스·문서·채팅에 쓰지 않는다.

1. **카카오톡 채널**: 카카오 비즈니스 센터에서 채널을 만들고 비즈니스 인증을 받는다.
2. **챗봇**: 카카오 i 오픈빌더에서 봇을 만들고 채널을 연결한다.
3. **이벤트 API 준비**: 카카오 디벨로퍼스 앱을 만들고 비즈앱 전환, 봇과 연결, REST API 키를 확인한다. 이벤트 API 발송은 비즈니스 지갑 충전이 필요한 유료 발송이다(안내 기준 건당 15원, 실제 단가는 비즈니스 센터에서 확인). **채널을 친구 추가한 사용자에게만** 가고, 광고성 내용은 보낼 수 없다. 한 번에 최대 100명이며 코드가 100명씩 나눠 보낸다.
4. **Secret 만들기** — 함수 배포 전에 반드시 먼저 만든다. 카카오 준비 전이라도 `{}`로 만들어야 `api` 배포가 된다.
   ```
   npx firebase functions:secrets:set MOYOUNG_KAKAO_CONFIG --project moyoung-abd47
   ```
   값(JSON):
   | 필드 | 설명 |
   | --- | --- |
   | `skillKey` | 스킬 요청 확인용 임의의 긴 문자열. 없으면 채널 대화·연결 기능이 꺼진다 |
   | `botId` | 오픈빌더 봇 ID |
   | `restApiKey` | 카카오 디벨로퍼스 REST API 키. `botId`와 함께 있어야 알림이 나간다 |
   | `eventName` | 오픈빌더 이벤트 블록 이름. 기본 `moyoung_notice` |
   | `channelUrl` | 채널 대화 주소(예: `http://pf.kakao.com/_xxxx/chat`). 웹의 [채널 열기] 버튼 |
   | `channelName` | 화면에 보일 채널 이름 |
   | `siteUrl` | 알림 링크 주소. 기본 `https://dfmc-moyoung.com` |
5. **스킬 등록**: 오픈빌더 스킬 URL `https://dfmc-moyoung.com/api/kakao/skill`, 헤더 `x-moyoung-skill-key: (skillKey 값)`. 폴백 블록(또는 모든 발화를 받는 블록)이 이 스킬로 응답하도록 연결한다. 버튼·바로가기 응답은 스킬이 만든다.
6. **이벤트 블록**: 이름 `moyoung_notice`(또는 `eventName`)인 블록을 만들고 응답에 이벤트 데이터를 쓴다. 텍스트형 예: 제목 `{{#current.event.data.title}}`, 본문 `{{#current.event.data.text}}`, 링크 버튼 `{{#current.event.data.link}}`.
7. **배포**(사용자 확인 후):
   ```
   npm run build
   npx firebase deploy --only functions:api,functions:deliverKakaoOutbox,functions:remindKakaoSchedules,functions:cleanApiSessions,hosting --project moyoung-abd47
   ```
   Firestore/Storage 규칙은 바꾸지 않았다(브라우저 직접 접근 계속 차단). 새 색인도 필요 없다. `remindKakaoSchedules`는 Cloud Scheduler 작업을 함께 만든다(처음 배포 때 Cloud Scheduler API 사용 설정을 묻는다). 카카오 설정이 비어 있으면 아무것도 하지 않는다.
8. **확인**: 채널 친구 추가 → 웹에서 연결 번호 받기 → 채널에 `연결 123456` → `도움말` 응답 확인 → 테스트 모영에서 일정 등록 후 알림 수신 확인.

## 4. 채널 대화 명령

| 입력 | 동작 |
| --- | --- |
| `연결 123456` | 모영 계정 연결 |
| `메시지` | 최근 대화 목록(번호 포함) |
| `대화 2` | 2번 대화 열기. 이후 30분 동안 입력한 말은 그 대화방 답장 |
| `답장 내용` | 열린 대화방에 보내기 |
| `대화 닫기` | 답장 대상 해제 |
| `문의` / `문의 풋살` | 문의할 모영 목록 / 해당 모영 총무에게 문의 시작 |
| `일정` | 모영마다 가장 임박한 모임 1개(최대 5개, 번호·인원·신청 여부 표시) |
| `참석 1` / `참석 취소 1` | `일정`·`내 일정` 목록 번호로 참석 신청·취소. 정원이 차면 `대기 1`을 권한다 |
| `대기 1` / `대기 취소 1` | 정원이 찬 모임 대기 신청·취소. 자리가 나면 자동 참석 처리 후 알림 |
| `내 일정` | 내가 신청한 앞으로의 모임 |
| `공지` | 최신 교회 공지 1개(숨긴 공지 제외) |
| `투표` | 진행 중인 투표(마감 순 5개, 참여 인원·내 투표 여부) |
| `투표 1` / `투표 1-2` | 1번 투표의 선택지와 인원 보기 / 2번 선택지로 투표(다시 보내면 바꿈) |
| `알림 끄기` / `알림 켜기` | 모임·메시지 알림 전체 |
| `연결 해제` | 연결 끊기 |

## 5. 제한과 주의

- 오픈빌더 스킬 응답 제한은 5초다. `api` 함수가 오래 쉬다 첫 요청을 받으면(콜드 스타트) 늦을 수 있다. 응답이 자주 실패하면 `api`에 최소 인스턴스 1을 검토한다(비용 발생).
- 채널 친구를 끊은 사용자에게는 이벤트 API가 보내지지 않는다. 발송 결과는 `_kakaoOutbox` 문서의 `status`, `sent`, `failed`, `error`에 남는다.
- 알림 문구는 제목+본문 380자, 메시지 본문 300자까지 자른다. 웹 메시지는 1000자까지.
- 개인정보: 카카오 쪽에 보내는 값은 botUserKey, 모임명·일시·장소, 메시지 본문 일부다. 전화번호는 받지 않는다.

## 6. 로컬 확인

- `START_MOYOUNG_PREVIEW.cmd`(demo-moyoung-ui)에서 스킬 키는 `local-skill-key`다. 대기열 발송은 실제 카카오로 가지 않고 콘솔에 `[로컬 카카오 알림]`으로 찍힌다.
- 스킬 흉내:
  ```
  curl -X POST http://127.0.0.1:3001/api/kakao/skill -H "Content-Type: application/json" -H "x-moyoung-skill-key: local-skill-key" -d "{\"userRequest\":{\"utterance\":\"도움말\",\"user\":{\"id\":\"test-user\"}}}"
  ```
- 테스트: `npx firebase emulators:exec --project demo-moyoung-security --config firebase.security-test.json --only firestore "node --test functions/tests/messagesKakao.test.mjs"` (같은 방식으로 `convenience.test.mjs`, `waitlist.test.mjs`)

## 참고 문서

- 이벤트 API: https://kakaobusiness.gitbook.io/main/tool/chatbot/main_notions/event-api
- 이벤트 API(REST): https://developers.kakao.com/docs/ko/bot/rest-api
- 스킬 만들기: https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide/make_skill
- 스킬 응답 형식: https://kakaobusiness.gitbook.io/main/tool/chatbot/skill_guide/answer_json_format
