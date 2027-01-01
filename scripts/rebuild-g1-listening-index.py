#!/usr/bin/env python3
"""Rebuild sail-listening/{g1|g2}-listening-index.json from verified units that have complete audio."""
import json
import sys
from pathlib import Path
from datetime import datetime

ROOT = Path('/Volumes/SanDisk陳啦啦/KMZSSHS-English')
LISTENING_DIR = ROOT / 'sail-listening'
AUDIO_DIR = LISTENING_DIR / 'audio'


def has_complete_audio(unit_data: dict) -> bool:
    uid = unit_data['id']
    unit_audio_dir = AUDIO_DIR / uid
    if not unit_audio_dir.is_dir():
        return False
    mp3s = [p for p in unit_audio_dir.glob('*.mp3') if p.stat().st_size >= 1000]
    return len(mp3s) >= 260


def main():
    args = sys.argv[1:]
    grade = 'g1'
    if '--grade' in args:
        idx = args.index('--grade')
        grade = args[idx + 1].lower()
        args = args[:idx] + args[idx + 2:]
    prefix = 'G2-L' if grade == 'g2' else 'G1-L'
    index_path = LISTENING_DIR / f'{grade}-listening-index.json'
    only_ids = set(args) if args else None
    units = []
    for p in sorted(LISTENING_DIR.glob(f'{prefix}*.json')):
        data = json.loads(p.read_text(encoding='utf-8'))
        uid = data['id']
        if only_ids is not None and uid not in only_ids:
            continue
        if only_ids is None and not has_complete_audio(data):
            continue
        target_words = [
            it.get('targetWord') or ''
            for it in (data.get('step2_stance') or [])[:10]
            if it.get('targetWord')
        ]
        if len(target_words) < 10:
            target_words = [v['w'] for v in (data.get('vocabBank') or [])[:10]]
        grade_label = '高二' if grade == 'g2' else '高一'
        units.append({
            'id': uid,
            'num': int(data['num']),
            'label': data['label'],
            'enTitle': data.get('enTitle', ''),
            'relatedReading': data.get('relatedReading', f"對應{grade_label}閱讀第 {int(data['num'])} 篇"),
            'estimatedMin': int(data.get('estimatedMin') or 15),
            'targetWords': target_words,
            'dataUrl': f'sail-listening/{uid}.json',
            'ready': True,
        })

    units.sort(key=lambda u: u['num'])
    version = f"{datetime.now().strftime('%Y%m%d')}-{grade}-listen-u{len(units):02d}"
    payload = {
        'version': version,
        'grade': grade,
        'title': '115-1第三次段考範圍聽力',
        'subtitle': '全程戴耳機練聽力｜每回 50 個單字＋片語跟讀 → 4 大聽力關卡各 20 題（進度自動存檔，隨時切換）',
        'units': units,
    }
    index_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'[OK] Rebuilt {index_path.name}: {len(units)} units ({units[0]["id"]}..{units[-1]["id"]}), version={version}')


if __name__ == '__main__':
    main()
