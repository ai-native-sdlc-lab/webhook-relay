# webhook-relay

외부 서비스의 웹훅을 받아 서명을 확인하고 내부 서버로 전달하는 TypeScript 서버다. 실행할 때 필요한 외부 패키지는 없다.

## 동작 규칙

- 서명은 `X-Timestamp.X-Event-Id.본문`의 HMAC-SHA256이며 `X-Signature: sha256=<hex>`로 받는다.
- 서명이 틀리거나, 시각이 5분 넘게 차이 나거나, 등록되지 않은 source면 401로 답한다.
- 본문은 256KB 이하의 JSON이어야 한다. 이벤트 ID는 영문, 숫자, `_`, `.`, `-`로 된 1~100자다.
- 같은 source의 같은 이벤트 ID는 24시간 동안 한 번만 전달한다.
- 연결 실패, 5xx, 429는 1, 2, 4, 8초 간격으로 다시 보내며 모두 5번까지 시도한다. 그 밖의 응답은 바로 포기한다.
- 전달 기록은 관리자 토큰이 있어야 조회한다.

| 요청 | 설명 |
|---|---|
| `POST /webhooks/{source}` | 웹훅을 받는다. 새 이벤트는 202, 중복은 200 |
| `GET /deliveries/{id}` | 전달 상태. `Authorization: Bearer <ADMIN_TOKEN>` |
| `GET /healthz` | 상태 확인 |

## 실행

Node 20 이상이 필요하다. 비밀값은 16자 이상으로 정해 환경 변수로 넘긴다.

```sh
npm ci
npm run build
cp config.example.json config.json
ADMIN_TOKEN=... PAYMENTS_WEBHOOK_SECRET=... npm start
```

테스트는 `npm test`로 실행한다.

## 알려진 한계

- 전달 기록이 메모리에만 있다. 재시작하면 기록이 사라지고, 중복도 다시 전달될 수 있다.
- 요청 횟수를 제한하지 않는다.

## 병합 절차

이 저장소는 [ai-native-sdlc](https://github.com/ai-native-sdlc-lab/ai-native-sdlc) 하네스를 시험하는 샘플이다. PR은 `quality-gate`를 통과하고 역할별 승인을 받아야 병합된다. 기준은 `.sdlc/policy.toml`에 있다. 한 사람이 모든 역할을 맡으므로 승인 기록은 **모의 역할**이다.
- 시험
