"""스타크래프트: 리마스터 로컬 설치본에서 유닛 음성을 꺼내 public/samples/ 에 저장합니다.

사용법 (저장소 루트에서):
    python tools/extract_sc1_sounds.py "A:/블리자드/StarCraft"
    python tools/extract_sc1_sounds.py "C:/Program Files (x86)/StarCraft" --units zergling zealot marine
    python tools/extract_sc1_sounds.py "A:/블리자드/StarCraft" --sounds death yes
    python tools/extract_sc1_sounds.py "A:/블리자드/StarCraft" --units zealot --sounds hit
    python tools/extract_sc1_sounds.py "A:/블리자드/StarCraft" --ui

- 게임 폴더는 읽기만 합니다. 설치본을 바꾸지 않습니다.
- 음성 종류: death(죽음) → <unit>.wav, yes(명령을 받았을 때의 대답) → <unit>-yes.wav,
  hit(공격이 맞을 때의 타격음) → <unit>-hit.wav, attack(공격할 때의 소리) → <unit>-attack.wav.
- 종류마다 두 판을 만듭니다: 리마스터(44.1 kHz)와 오리지널(파일 이름 끝에 -1998, 22.05 kHz).
- --ui: 화면 효과음(시작하기 버튼 소리)을 리마스터 판으로만 꺼냅니다.
- 표준 라이브러리만 씁니다 (Python 3.9+).

CASC 저장소 구조: .build.info → 빌드 설정(root, encoding 키) → data/*.idx 로 EKey 위치 조회
→ data.NNN 의 BLTE 블록 해제 → encoding 표(CKey→EKey) → 텍스트 root(경로|CKey).
"""
import argparse
import os
import re
import struct
import sys
import zlib

# 유닛별 음성 종류 → 게임 데이터 안의 경로. 없는 종류는 꺼내지 않습니다.
UNITS = {
    'zergling': {'death': 'sound/zerg/zergling/zzedth00.wav', 'yes': 'sound/zerg/zergling/zzeyes02.wav'},
    # hit: 질럿의 사이오닉 칼날이 상대에게 맞을 때의 타격음
    'zealot': {'death': 'sound/protoss/zealot/pzedth00.wav', 'hit': 'sound/protoss/zealot/pzehit00.wav'},
    # death: 죽음 음성 두 가지(tmadth00·01) 중 첫 번째, attack: 가우스 소총을 쏘는 소리
    'marine': {'death': 'sound/terran/marine/tmadth00.wav', 'attack': 'sound/bullet/tmafir00.wav'},
}
SOUND_SUFFIX = {'death': '', 'yes': '-yes', 'hit': '-hit', 'attack': '-attack'}
# 화면 효과음 → 게임 데이터 안의 경로 (리마스터 판만). menu-click: 배틀넷 화면에서 버튼을 누를 때의 소리
UI_SOUNDS = {'menu-click': 'sound/glue/bnetclick.wav'}
EDITIONS = {'': '', '-1998': 'SD/'}  # 파일 접미사 → root 경로 접두사


def active_build_key(install):
    with open(os.path.join(install, '.build.info'), encoding='utf-8') as f:
        rows = [line.rstrip('\r\n').split('|') for line in f if line.strip()]
    cols = [c.split('!')[0] for c in rows[0]]
    for r in rows[1:]:
        row = dict(zip(cols, r))
        if row.get('Active') == '1':
            return row['Build Key']
    return dict(zip(cols, rows[1]))['Build Key']


def read_config(data_dir, key):
    cfg = {}
    with open(os.path.join(data_dir, 'config', key[0:2], key[2:4], key), encoding='utf-8') as f:
        for line in f:
            if '=' in line and not line.startswith('#'):
                k, v = line.split('=', 1)
                cfg[k.strip()] = v.split()
    return cfg


def load_index(data_dir):
    idx_dir = os.path.join(data_dir, 'data')
    latest = {}
    for name in os.listdir(idx_dir):
        m = re.fullmatch(r'([0-9a-f]{2})([0-9a-f]{8})\.idx', name)
        if m and (m.group(1) not in latest or int(m.group(2), 16) > latest[m.group(1)][0]):
            latest[m.group(1)] = (int(m.group(2), 16), name)
    table = {}
    for _, name in latest.values():
        with open(os.path.join(idx_dir, name), 'rb') as f:
            b = f.read()
        hsize = struct.unpack_from('<I', b, 0)[0]
        _, _, _, size_len, off_len, key_len, off_bits = struct.unpack_from('<HBBBBBB', b, 8)
        pos = (8 + hsize + 0x0F) & ~0x0F
        total = struct.unpack_from('<I', b, pos)[0]
        pos += 8
        step = key_len + off_len + size_len
        for o in range(pos, pos + total - total % step, step):
            raw = int.from_bytes(b[o + key_len:o + key_len + off_len], 'big')
            size = int.from_bytes(b[o + key_len + off_len:o + step], 'little')
            table.setdefault(b[o:o + key_len], (raw >> off_bits, raw & ((1 << off_bits) - 1), size))
    return table


def blte_decode(b):
    if b[:4] != b'BLTE':
        raise ValueError('BLTE 블록이 아닙니다')
    hsize = struct.unpack_from('>I', b, 4)[0]
    chunks = []
    if hsize == 0:
        chunks.append(b[8:])
    else:
        count = int.from_bytes(b[9:12], 'big')
        data_pos = hsize
        for i in range(count):
            csize = struct.unpack_from('>I', b, 12 + i * 24)[0]
            chunks.append(b[data_pos:data_pos + csize])
            data_pos += csize
    out = bytearray()
    for c in chunks:
        mode = c[:1]
        if mode == b'N':
            out += c[1:]
        elif mode == b'Z':
            out += zlib.decompress(c[1:])
        elif mode == b'F':
            out += blte_decode(c[1:])
        else:
            raise ValueError('지원하지 않는 BLTE 압축 방식: %r' % mode)
    return bytes(out)


class Casc:
    def __init__(self, install):
        self.dir = os.path.join(install, 'Data')
        self.cfg = read_config(self.dir, active_build_key(install))
        self.index = load_index(self.dir)
        self.files = {}
        self.enc = self._encoding()
        root = self.read_ckey(bytes.fromhex(self.cfg['root'][0])).decode('utf-8', 'replace')
        self.root = {}
        for line in root.splitlines():
            if '|' in line:
                name, ck = line.rsplit('|', 1)
                self.root[name.lower()] = ck.strip()

    def read_ekey(self, ekey):
        arch, off, size = self.index[ekey[:9]]
        if arch not in self.files:
            self.files[arch] = open(os.path.join(self.dir, 'data', 'data.%03d' % arch), 'rb')
        f = self.files[arch]
        f.seek(off)
        return blte_decode(f.read(size)[30:])

    def read_ckey(self, ckey):
        return self.read_ekey(self.enc[ckey])

    def _encoding(self):
        b = self.read_ekey(bytes.fromhex(self.cfg['encoding'][1]))
        if b[:2] != b'EN':
            raise ValueError('encoding 표 형식이 다릅니다')
        ck_len, ek_len = b[3], b[4]
        page_kb = struct.unpack_from('>H', b, 5)[0]
        pages = struct.unpack_from('>I', b, 9)[0]
        espec = struct.unpack_from('>I', b, 18)[0]
        pos = 22 + espec + pages * (ck_len + 16)
        size = page_kb * 1024
        table = {}
        for p in range(pages):
            page = b[pos + p * size:pos + (p + 1) * size]
            o = 0
            while o < len(page) and page[o]:
                n = page[o]
                table[page[o + 6:o + 6 + ck_len]] = page[o + 6 + ck_len:o + 6 + ck_len + ek_len]
                o += 6 + ck_len + ek_len * n
        return table

    def read(self, path):
        return self.read_ckey(bytes.fromhex(self.root[path.lower()]))


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('install', help='스타크래프트 설치 폴더 (.build.info 가 있는 곳)')
    ap.add_argument('--units', nargs='+', default=['zergling'], choices=sorted(UNITS))
    ap.add_argument('--sounds', nargs='+', default=sorted(SOUND_SUFFIX), choices=sorted(SOUND_SUFFIX))
    ap.add_argument('--ui', action='store_true', help='화면 효과음(시작하기 버튼 소리)도 꺼냅니다')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'public', 'samples'))
    args = ap.parse_args()

    casc = Casc(args.install)
    os.makedirs(args.out, exist_ok=True)
    for unit in args.units:
        for sound in args.sounds:
            path = UNITS[unit].get(sound)
            if not path:
                continue
            for suffix, prefix in EDITIONS.items():
                data = casc.read(prefix + path)
                if data[:4] != b'RIFF' or data[8:12] != b'WAVE':
                    sys.exit('%s%s 이(가) WAV 가 아닙니다' % (prefix, path))
                out = os.path.normpath(os.path.join(args.out, unit + SOUND_SUFFIX[sound] + suffix + '.wav'))
                with open(out, 'wb') as f:
                    f.write(data)
                print('%-44s → %s (%d bytes)' % (prefix + path, out, len(data)))
    for name, path in (UI_SOUNDS.items() if args.ui else ()):
        data = casc.read(path)
        if data[:4] != b'RIFF' or data[8:12] != b'WAVE':
            sys.exit('%s 이(가) WAV 가 아닙니다' % path)
        out = os.path.normpath(os.path.join(args.out, name + '.wav'))
        with open(out, 'wb') as f:
            f.write(data)
        print('%-44s → %s (%d bytes)' % (path, out, len(data)))


if __name__ == '__main__':
    main()
