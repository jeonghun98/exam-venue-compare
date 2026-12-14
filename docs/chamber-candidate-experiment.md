# 시험장 후보 수 실험 실행법

직선거리 상위 5곳이 대중교통 최속 시험장을 놓치는지 확인하는 로컬 도구입니다. 저장소 루트에서 JDK 17과 Node.js 22.12 이상을 사용합니다. 기본값은 컴퓨터활용능력 필기 1급, 서울역, 최대 20곳, Mock입니다. [실험 설계와 측정 결과](candidate-selection-analysis.md)

## 요청 수 미리 보기

`--dry-run`은 로컬 카탈로그로만 계산합니다. 서버와 키가 필요 없습니다.

```sh
node --experimental-strip-types scripts/chamber-experiment.mjs --dry-run
node --experimental-strip-types scripts/chamber-experiment.mjs --dry-run --preset expanded --exam chamber --grade 2 --all
node --experimental-strip-types scripts/chamber-experiment.mjs --dry-run --live --limit 20 --budget 10 --per-minute 5
```

- `expectedPosts`는 끝까지 진행할 때 비교 POST 수입니다. 상태 확인용 GET은 제외합니다.
- `liveCalls`는 모든 후보를 카카오로 조회하는 데 필요한 발신 수입니다. `expectedExternalStarts`는 현재 모드·예산에서 가능한 최대 발신 수입니다. 세 번째 예시는 후보 20곳 중 최대 10곳까지만 발신합니다.
- `--limit 5|10|15|20`과 `--all` 중 하나를 선택합니다. 선택한 기준 집합 이하의 정책만 산출합니다. `--all`은 유효한 고유 좌표 전체를 사용합니다.
- `--exam chamber`에서만 `--grade 1` 또는 `--grade 2`를 지정할 수 있습니다. `history`는 한국사 2026년 전국 목록, `engineer`는 기사시험필기 2026년 제1회 전국 목록입니다.
- `--origin`과 `--preset`은 동시에 사용할 수 없습니다. `basic`은 서울역, 동탄목동중학교, 하단중학교 3곳입니다. `expanded`는 아래 19곳 전부입니다. 분류는 실험 표본 구성용이며 실제 접근성을 측정한 등급은 아닙니다.

| 유형 | 고정 출발지 ID와 위치 |
|---|---|
| 대형 환승역 | `seoul` 서울역, `hongdae` 홍대입구역, `yeouido` 여의도역, `gangnam` 강남역, `sindorim` 신도림역, `yongsan` 용산역 |
| 일반 지하철역 | `gwanggyo` 광교중앙역 |
| 주거지역 | `dongtan` 동탄목동중학교, `ilsan` 신일중학교, `bucheon` 부천상일중학교, `anyang` 안양공업고등학교 |
| 버스 중심 지역 | `suwon` 동남보건대학교 학리관, `jeju` 제주서중학교 |
| 지하철 접근성이 낮은 지역 | `dangjin` 신성대학교 공학관 |
| 수도권 외곽 | `pyeongtaek` 신한중학교 |
| 광역시 | `incheon` 가좌중학교, `daejeon` 대전대성여자고등학교, `busan` 하단중학교, `daegu` 영진고등학교 |

[출발지 정의](../scripts/chamber-origins.mjs)는 기존 [역 좌표](../frontend/src/transit.ts), [한국사 시험장 좌표](../frontend/src/historyVenues2026.json), [광교중앙역 공개 좌표](https://en.wikipedia.org/wiki/Gwanggyo_Jungang_station)를 사용합니다. 학교·캠퍼스는 표시된 시설의 위치를 사용합니다. 출발지와 같은 위치는 기준 집합에서 빠지므로 지역마다 전수 크기가 다를 수 있습니다.

## Mock 실행

첫 터미널에서 전용 서버를 시작합니다. 기본 주소는 `127.0.0.1:18081`입니다.

```sh
./scripts/chamber-experiment-server.sh
```

다른 터미널에서 원하는 조건으로 실행합니다. 같은 Mock 서버를 재사용할 수 있습니다.

```sh
node --experimental-strip-types scripts/chamber-experiment.mjs --preset basic
node --experimental-strip-types scripts/chamber-experiment.mjs --preset expanded --grade 1 --all
node --experimental-strip-types scripts/chamber-experiment.mjs --origin seoul --grade 2 --all
node --experimental-strip-types scripts/chamber-experiment.mjs --exam history --all
node --experimental-strip-types scripts/chamber-experiment.mjs --exam engineer --all
node --experimental-strip-types scripts/chamber-benchmark.mjs
```

마지막 명령은 서버 없이 합성 지연을 30회 반복합니다. 첫 5곳과 누적 10곳까지의 경과 시간을 각각 정렬해 15번째와 29번째 값을 밀리초로 표시합니다.

## 카카오 실측 절차

실측에 앞서 제공자와 호출 예산에 대한 승인, 경로 권한과 잔여량을 확인합니다. 서버만 `KAKAO_REST_API_KEY` 환경 변수 또는 `backend/.env`의 설정을 읽습니다. 키를 CLI 인자에 넣지 마세요. Mock 서버를 종료하고 회차마다 실측 서버를 새로 실행합니다. 다음은 서울역 1회, 최대 20건, 분당 최대 10건 예시입니다.

```sh
# 터미널 1
./scripts/chamber-experiment-server.sh --live --budget 20 --per-minute 10
# 터미널 2
node --experimental-strip-types scripts/chamber-experiment.mjs --live --budget 20 --per-minute 10 --origin seoul --grade 1 --limit 20
```

실측은 두 명령에 `--live`와 동일한 양의 예산·발신 속도가 필요합니다. CI에서는 실행이 차단됩니다. CLI는 시작 전 루프백 서버의 제공자, 예산, 속도, 누적 발신 수와 중단 상태를 확인합니다. 서버는 배치들을 직렬화하며 최소 발신 간격과 기존 최근 60초 한도를 함께 적용합니다. 한도는 서버 프로세스 단위로 관리하므로 같은 키를 쓰는 다른 프로세스의 호출까지 합산하지 않습니다.

인증·한도 실패, POST 손실, 예산 소진 또는 사용자 중단 시 추가 배치를 보내지 않습니다. 자동 재시도는 없습니다. Ctrl+C로 CLI를 중단해도 서버가 이미 받은 묶음은 처리할 수 있습니다. 실측 후 서버도 종료합니다. 발신 수가 불확실하면 잔여량을 다시 확인합니다.

## 출력 읽기

실행 계획은 표준 오류, 최종 집계 JSON은 표준 출력으로 나옵니다. 단일 출발지 결과는 최상위에, 복수 출발지 결과는 `runs`에 있습니다. 경로 원문이나 목적지별 세부 경로는 출력하거나 저장하지 않습니다.

| 필드 | 의미 |
|---|---|
| `exam`, `grade`, `origin`, `startedAt`, `timeSlot`, `scope` | 시험·급수·출발지, 시작 시각(UTC), 한국 시간대, 기준 집합 |
| `referenceSize`, `counts`, `zeroSuccess`, `partial` | 후보 수, 상태별 건수, 성공 0건 여부, 부분 측정 여부 |
| `policies` | 정책별 실제 크기, 상태, 최속·최소 환승·최소 도보 포함 여부, 상위 3곳 포함 수와 분모, 놓친 초·분 |
| `summary.complete`, `summary.partial` | 완전·부분 표본별 비율과 유효 분모, 손실 분포. 비율은 0~1, 산출 불가능하면 null |
| `posts`, `completedBatches`, `elapsedMs` | POST 시도 수, 결과를 받은 배치 수, 비교 경과 시간 |
| `externalStarts`, `externalCountComplete` | 전용 서버가 보고한 외부 발신 시작 수. 응답 유실 등으로 false이면 확인된 수는 하한 |
| `localRejections`, `upstreamLimits`, `authFailures` | 서버 내부 거절, 제공자 한도 응답, 인증·권한 오류 |
| `stopped`, `skipped`, `counts.UNMEASURED` | 중단 사유, 받은 배치에서 생략된 수, 후속 미시도 배치까지 포함한 미조회 수 |

중단 시 CLI가 부분 집계를 출력하고 실패 코드로 종료합니다. 타임아웃이나 제공자 오류가 있어도 나머지를 끝까지 조회할 수 있으므로 종료 코드와 함께 `partial`을 확인하세요.
