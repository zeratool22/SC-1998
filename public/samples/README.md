# 원본 유닛 음성

앱이 시작할 때 이 폴더의 음성을 불러옵니다. 유닛마다 두 판이 있습니다.

| 파일 | 내용 | 형식 |
|---|---|---|
| `zergling.wav` | 저글링 죽음 음성 · 리마스터 | 44.1 kHz · 16-bit · 모노 · 1.18초 |
| `zergling-1998.wav` | 저글링 죽음 음성 · 1998 오리지널 | 22.05 kHz · 16-bit · 모노 · 1.18초 |
| `zealot.wav` · `zealot-1998.wav` | 질럿 — 추후 지원 | |
| `marine.wav` · `marine-1998.wav` | 마린 — 추후 지원 | |

## 출처

스타크래프트: 리마스터(빌드 1.23.10) 로컬 설치본의 게임 데이터에서 변환 없이 그대로 꺼냈습니다.

- 리마스터: `sound/zerg/zergling/zzedth00.wav`
- 1998: `SD/sound/zerg/zergling/zzedth00.wav`

다시 꺼내거나 다른 유닛을 꺼내려면 저장소 루트에서:

```powershell
python tools/extract_sc1_sounds.py "<스타크래프트 설치 폴더>" --units zergling zealot marine
```

새 파일을 저장소에 넣으려면 `.gitignore` 에 `!public/samples/<파일>` 줄을 추가하세요.

## 권리

StarCraft 와 게임 음성의 권리는 Blizzard Entertainment 에 있습니다. 이 폴더의 음성 파일은 저장소의 MIT 라이선스에 포함되지 않습니다.
이 프로젝트는 수익을 목적으로 하지 않는 비공식 팬 프로젝트이며, 권리자의 요청에 의해 비공개 처리될 수 있습니다.
