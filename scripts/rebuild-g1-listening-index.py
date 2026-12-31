#!/usr/bin/env python3
"""Rebuild sail-listening/g1-listening-index.json from verified units that have complete audio."""
import json
import sys
from pathlib import Path
from datetime import datetime

ROOT = Path('/Volumes/SanDisk陳啦啦/KMZSSHS-English')
LISTENING_DIR = ROOT / 'sail-listening'
AUDIO_DIR = LISTENING_DIR / 'audio'
INDEX_PATH = LISTENING_DIR / 'g1-listening-index.json'


def has_complete_audio(unit_data: dict) -> bool:
    uid = unit_data['id']
    unit_audio_dir = AUDIO_DIR / uid
    if not unit_audio_dir.is_dir():
        return False
    mp3s = [p for p in unit_audio_dir.glob('*.mp3') if p.stat().st_size >= 1000]
    return len(mp3s) >= 260


def main():
    only_ids = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    units = []
    for p in sorted(LISTENING_DIR.glob('G1-L*.json')):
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
        units.append({
            'id': uid,
            'num': int(data['num']),
            'label': data['label'],
            'enTitle': data.get('enTitle', ''),
            'relatedReading': data.get('relatedReading', f"對應高一閱讀第 {int(data['num'])} 篇"),
            'estimatedMin': int(data.get('estimatedMin') or 15),
            'targetWords': target_words,
            'dataUrl': f'sail-listening/{uid}.json',
            'ready': True,
        })

    units.sort(key=lambda u: u['num'])
    version = f"{datetime.now().strftime('%Y%m%d')}-g1-listen-u{len(units):02d}"
    payload = {
        'version': version,
        'grade': 'g1',
        'title': '115-1第三次段考範圍聽力',
        'subtitle': '全程戴耳機練聽力｜每回 50 個單字＋片語跟讀 → 4 大聽力關卡各 20 題（進度自動存檔，隨時切換）',
        'units': units,
    }
    INDEX_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'[OK] Rebuilt {INDEX_PATH.name}: {len(units)} units ({units[0]["id"]}..{units[-1]["id"]}), version={version}')


if __name__ == '__main__':
    main()
