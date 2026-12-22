# isajjim-e2e

Isajjim-Frontend, Isajjim-Backend, boxer-Isajjim(AI)을 함께 띄워 핵심 흐름을 확인하는 E2E 테스트.

## 무엇을 확인하나

| 테스트 | 확인 내용 |
|---|---|
| `api.spec.ts` 업로드·분석 | 로그인 → 사진 업로드 → 견적 생성 → AI 분석·콜백 → 가구 저장(mm 단위) |
| `api.spec.ts` 콜백 인증 | 토큰이 없거나 틀린 콜백은 401 |
| `api.spec.ts`·`web.spec.ts` 분석 실패 | 읽을 수 있는 사진이 없으면 실패를 화면에 표시하고 다시 제출하면 복구, 일부만 못 읽으면 나머지 사진의 가구는 저장 |
| `api.spec.ts` 접근 권한 | 다른 사용자(403)와 비로그인(401)은 견적 조회·수정 불가 |
| `result.spec.ts` 짐이 없는 사진 | 여러 장 중 짐을 찾지 못한 사진이 몇 번째인지 결과 화면에 표시하고, 나머지 사진의 짐으로 계속 진행 |
| `order.spec.ts` 견적 접수 | 수량 변경 → 출발지·도착지·날짜 입력 → 견적 요청 → 서버에 저장된 값 전체 비교 |
| `chat.spec.ts` 채팅 | 두 브라우저가 실시간으로 주고받고, 다시 열어도 대화가 남음 |
| `account.spec.ts` 계정 | 거부된 액세스 토큰 자동 재발급, 로그아웃 시 서버 세션 종료, 파트너 신청과 서류 업로드, 이름 변경과 회원 탈퇴 |
| `web.spec.ts` 사용자 흐름 | 실제 웹 빌드에서 사진 선택 → 분석 → 결과 화면에 가구와 트럭 표시 |

웹 테스트가 실패하고 API 테스트가 통과하면 UI 문제, 둘 다 실패하면 서버 간 연동 문제다.

## 실행

Docker, Node 20 이상이 필요하다. 세 저장소가 이 저장소와 같은 폴더에 있어야 한다(`BACKEND_DIR`, `AI_DIR`, `FRONTEND_DIR`로 바꿀 수 있다).

```bash
npm ci
npx playwright install chromium
npm run e2e                 # 빌드 → 기동 → 테스트 → 정리
KEEP=1 npm run e2e          # 실패 원인을 보려면 스택을 남긴다
```

서비스 로그는 성공·실패와 관계없이 `logs/*.log`에 남는다(`compose-up.log`는 이미지 빌드·기동 기록). 실패한 테스트의 화면·추적 기록은 `npx playwright show-report`로 본다.

## 구성

- **한 네트워크 공간**: backend, ai, storage, frontend가 `pod` 컨테이너의 네트워크를 공유한다. 브라우저와 서버가 같은 `localhost` 주소를 쓰고, 백엔드의 "HTTPS 또는 로컬 주소만" 규칙도 그대로 지킨다.
- **AI**: `PIPELINE_MODE=fake`. 사진 다운로드·API·콜백은 실제 코드이고, 모델 추론만 고정 결과(소파, 식탁)로 바꾼다. GPU 없이 CPU에서 돈다.
- **저장소**: SeaweedFS가 S3를 대신한다(`INFRA_AWS_S3_ENDPOINT`).
- **로그인**: 앱 로그인 API(`/api/v1/auth/oauth/register`)에 테스트용 카카오 ID 토큰을 보낸다. 백엔드는 가짜 JWKS로 서명을 검증한다. 우회 API는 없다.
- **CI 캐시**: GitHub Actions에서는 `compose.ci.yaml`로 이미지 레이어를 Actions 캐시에 저장해, 의존성이 그대로면 Gradle·npm·pip 설치를 다시 하지 않는다.
- **비밀값**: `scripts/setup.mjs`가 실행마다 `.e2e/`에 일회용 값을 만든다. 실제 비밀값은 쓰지 않는다.

## 다루지 않는 것

- 실제 AI 모델의 정확도: GPU가 있는 야간 테스트에서 따로 확인한다.
- 네이티브 앱: 운영 서버 주소가 고정돼 있어 웹 빌드만 확인한다.
- 소셜 로그인 화면 이동(OAuth 리다이렉트). 로그인 뒤 돌아오는 주소부터 확인한다.
- 토스 결제, 푸시 알림, 관리자 화면. 주소 검색은 외부 서비스라 고정 응답으로 대신한다.
- 배포용 DB 변경 스크립트: 이 스택은 테이블을 자동으로 맞추는 `local` 프로필로 돈다.
