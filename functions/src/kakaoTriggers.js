import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore } from 'firebase-admin/firestore';
import { deliverOutbox, eventApiSender, readKakaoConfig } from './kakaoChannel.js';
import { queueReminders, isQuietHour } from './kakaoReminders.js';

const kakaoConfig = defineSecret('MOYOUNG_KAKAO_CONFIG');
// 카카오톡 알림 대기열을 한 건씩 보낸다. 문서 상태로 한 번만 처리해 재실행돼도 두 번 보내지 않는다.
export const deliverKakaoOutbox = onDocumentCreated({
  document: '_kakaoOutbox/{id}', region: 'asia-northeast3', maxInstances: 5, secrets: [kakaoConfig],
}, async event => {
  const config = readKakaoConfig(kakaoConfig.value());
  await deliverOutbox(getFirestore(), event.params.id, { config, send: eventApiSender(config) });
});

// 모임 하루 전 리마인더. 매시간 시작 24시간 안으로 들어온 일정을 찾아 참석자 알림을 대기열에 넣는다.
// 카카오 발송 설정이 없거나 밤 시간(22~8시)에는 아무것도 하지 않는다.
export const remindKakaoSchedules = onSchedule({
  schedule: 'every 60 minutes', region: 'asia-northeast3', maxInstances: 1, secrets: [kakaoConfig],
}, async () => {
  const config = readKakaoConfig(kakaoConfig.value());
  if (!config.botId || !config.restApiKey || isQuietHour()) return;
  const result = await queueReminders(getFirestore());
  if (result.queued) console.log('Kakao reminders queued', result);
});
