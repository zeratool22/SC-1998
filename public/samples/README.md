# 원본 유닛 음성

앱이 시작할 때 이 폴더의 음성을 불러옵니다. 유닛의 음성 종류(죽음·명령·적중·공격)마다 두 판이 있습니다.

| 파일 | 내용 | 형식 |
|---|---|---|
| `zergling.wav` | 저글링 죽음 음성 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 1.18초 |
| `zergling-1998.wav` | 저글링 죽음 음성 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 1.18초 |
| `zergling-yes.wav` | 저글링 명령 음성 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 1.35초 |
| `zergling-yes-1998.wav` | 저글링 명령 음성 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 1.35초 |
| `zealot-hit.wav` | 질럿 적중 소리 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 0.60초 |
| `zealot-hit-1998.wav` | 질럿 적중 소리 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 0.60초 |
| `marine.wav` | 마린 죽음 음성 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 1.53초 |
| `marine-1998.wav` | 마린 죽음 음성 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 1.53초 |
| `marine-attack.wav` | 마린 공격 소리 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 1.23초 |
| `marine-attack-1998.wav` | 마린 공격 소리 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 1.23초 |
| `menu-click.wav` | 「시작하기」 버튼 소리 · 리마스터 | 44.1 kHz · 16-bit · 스테레오 · 2.27초 |

## 출처

스타크래프트: 리마스터(빌드 1.23.10) 로컬 설치본의 게임 데이터에서 변환 없이 그대로 꺼냈습니다.

- 저글링 죽음 음성: `sound/zerg/zergling/zzedth00.wav` (1998 판은 `SD/` 아래 같은 경로)
- 저글링 명령 음성: `sound/zerg/zergling/zzeyes02.wav` — 저글링에게 이동·공격을 시킬 때 나오는 대답 네 가지 중 세 번째 (1998 판은 `SD/` 아래 같은 경로)
- 질럿 적중 소리: `sound/protoss/zealot/pzehit00.wav` — 질럿의 사이오닉 칼날이 상대에게 맞을 때 나는 타격음 (1998 판은 `SD/` 아래 같은 경로)
- 마린 죽음 음성: `sound/terran/marine/tmadth00.wav` — 죽음 음성 두 가지 중 첫 번째 (1998 판은 `SD/` 아래 같은 경로)
- 마린 공격 소리: `sound/bullet/tmafir00.wav` — 마린이 소총을 쏠 때 나는 소리 (1998 판은 `SD/` 아래 같은 경로)
- 시작하기 버튼 소리: `sound/glue/bnetclick.wav` — 메뉴의 배틀넷 화면에서 버튼을 누를 때 나는 소리 (리마스터 판)

다시 꺼내거나 다른 유닛을 꺼내려면 저장소 루트에서:

```powershell
python tools/extract_sc1_sounds.py "<스타크래프트 설치 폴더>" --units zergling zealot marine
```

`--sounds death yes hit attack` 으로 꺼낼 음성 종류를 고를 수 있습니다(기본은 전부, 유닛에 없는 종류는 건너뜀). `--ui` 를 붙이면 시작하기 버튼 소리도 꺼냅니다.


새 파일을 저장소에 넣으려면 `.gitignore` 에 `!public/samples/<파일>` 줄을 추가하세요.

## 권리

StarCraft 와 게임 음성의 권리는 Blizzard Entertainment 에 있습니다. 이 폴더의 음성 파일은 저장소의 MIT 라이선스에 포함되지 않습니다.
이 프로젝트는 수익을 목적으로 하지 않는 비공식 팬 프로젝트이며, 권리자의 요청에 의해 비공개 처리될 수 있습니다.
