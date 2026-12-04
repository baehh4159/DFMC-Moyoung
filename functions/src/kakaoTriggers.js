import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { getFirestore } from 'firebase-admin/firestore';
import { deliverOutbox, eventApiSender, readKakaoConfig } from './kakaoChannel.js';

const kakaoConfig = defineSecret('MOYOUNG_KAKAO_CONFIG');
// 카카오톡 알림 대기열을 한 건씩 보낸다. 문서 상태로 한 번만 처리해 재실행돼도 두 번 보내지 않는다.
export const deliverKakaoOutbox = onDocumentCreated({
  document: '_kakaoOutbox/{id}', region: 'asia-northeast3', maxInstances: 5, secrets: [kakaoConfig],
}, async event => {
  const config = readKakaoConfig(kakaoConfig.value());
  await deliverOutbox(getFirestore(), event.params.id, { config, send: eventApiSender(config) });
});
