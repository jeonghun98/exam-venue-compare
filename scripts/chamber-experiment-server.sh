#!/usr/bin/env bash
set -euo pipefail
usage() { echo 'Usage: scripts/chamber-experiment-server.sh [--live --budget N --per-minute N]' >&2; exit 2; }
provider=mock
budget=0
rate=0
while (( $# )); do
  case "$1" in
    --live) provider=kakao; shift ;;
    --budget|--per-minute)
      [[ ${2:-} =~ ^[1-9][0-9]{0,8}$ ]] || usage
      if [[ $1 == --budget ]]; then budget=$2; else rate=$2; fi
      shift 2 ;;
    *) usage ;;
  esac
done
cd "$(dirname "$0")/../backend"
args="--server.address=127.0.0.1 --server.port=18081 --onesearch.transit.provider=$provider"
if [[ $provider == kakao ]]; then
  [[ -z ${CI:-} && $budget != 0 && $rate != 0 ]] || usage
  if [[ -z ${KAKAO_REST_API_KEY:-} ]]; then
    [[ -f .env ]] || { echo 'Server REST key required.' >&2; exit 2; }
    args+=' --spring.config.import=file:./.env[.properties]'
  fi
else
  budget=20
  rate=60
fi
args+=" --onesearch.experiment.enabled=true --onesearch.experiment.budget=$budget --onesearch.experiment.per-minute=$rate"
exec ./mvnw -B -ntp spring-boot:run "-Dspring-boot.run.arguments=$args" "-Dspring-boot.run.jvmArguments=-Djdk.httpclient.disableRetryConnect=true -Djdk.httpclient.redirects.retrylimit=1"
