#!/usr/bin/env python3
"""
Strict validator for G1 Listening unit JSONs (and optional MP3 verification).
Usage:
  python3 scripts/validate-g1-listening.py G1-L01 [G1-L02 ...] [--check-audio]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LISTEN_DIR = ROOT / "sail-listening"


def validate_unit(unit_id: str, check_audio: bool = False) -> list:
    errs = []
    path = LISTEN_DIR / f"{unit_id}.json"
    if not path.exists():
        return [f"Missing file: {path}"]
    try:
        d = json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:
        return [f"Invalid JSON: {e}"]

    if d.get("id") != unit_id:
        errs.append(f"id mismatch: {d.get('id')} != {unit_id}")
    expected_num = int(re.sub(r"^G[12]-L", "", unit_id))
    if d.get("num") != expected_num:
        errs.append(f"num mismatch: {d.get('num')} != {expected_num}")

    audio_prefix = f"sail-listening/audio/{unit_id}/"
    audio_paths = []

    # 1. vocabBank: 50 items
    vb = d.get("vocabBank", [])
    if len(vb) != 50:
        errs.append(f"vocabBank count {len(vb)} != 50")
    seen_w = set()
    for i, item in enumerate(vb, 1):
        eid = f"vb{i:02d}"
        if item.get("id") != eid:
            errs.append(f"vocab[{i}] id {item.get('id')} != {eid}")
        w = (item.get("w") or "").strip()
        if not w:
            errs.append(f"{eid} empty w")
        elif w.lower() in seen_w:
            errs.append(f"{eid} duplicate w: {w}")
        seen_w.add(w.lower())
        if item.get("type") not in ("word", "phrase"):
            errs.append(f"{eid} invalid type: {item.get('type')}")
        for fld in ("pos", "zh", "colloc", "ex", "exZh"):
            if not str(item.get(fld) or "").strip():
                errs.append(f"{eid} missing {fld}")
        aw = item.get("audioW", "")
        ae = item.get("audioEx", "")
        if aw != f"{audio_prefix}{eid}-w.mp3":
            errs.append(f"{eid} bad audioW: {aw}")
        if ae != f"{audio_prefix}{eid}-ex.mp3":
            errs.append(f"{eid} bad audioEx: {ae}")
        audio_paths.extend([aw, ae])

    # 2. step1_cloze: 20 items, 5 blanks + 9 choices, exact token reconstruction
    s1 = d.get("step1_cloze", [])
    if len(s1) != 20:
        errs.append(f"step1_cloze count {len(s1)} != 20")
    for i, item in enumerate(s1, 1):
        eid = f"c{i:02d}"
        if item.get("id") != eid:
            errs.append(f"s1[{i}] id {item.get('id')} != {eid}")
        txt = item.get("text", "")
        toks = item.get("tokens", [])
        blanks = []
        recon = []
        for t in toks:
            if isinstance(t, dict) and "blank" in t:
                blanks.append(t["blank"])
                recon.append(t["blank"])
            elif isinstance(t, str):
                recon.append(t)
            else:
                errs.append(f"{eid} invalid token: {t}")
        if "".join(recon) != txt:
            errs.append(f"{eid} token recon mismatch:\n  recon={''.join(recon)!r}\n  text ={txt!r}")
        if len(blanks) != 5:
            errs.append(f"{eid} blank count {len(blanks)} != 5")
        choices = item.get("choices", [])
        if len(choices) != 9:
            errs.append(f"{eid} choices count {len(choices)} != 9")
        if len(set(c.lower() for c in choices)) != len(choices):
            errs.append(f"{eid} duplicate choices: {choices}")
        for b in blanks:
            if b not in choices:
                errs.append(f"{eid} blank {b!r} missing from choices")
        if item.get("audio") != f"{audio_prefix}{eid}.mp3":
            errs.append(f"{eid} bad audio: {item.get('audio')}")
        audio_paths.append(item.get("audio", ""))
        for fld in ("zh", "tip"):
            if not str(item.get(fld) or "").strip():
                errs.append(f"{eid} missing {fld}")

    # 3. step2_stance: 20 items, balanced 5A/5B/5C/5D
    s2 = d.get("step2_stance", [])
    if len(s2) != 20:
        errs.append(f"step2_stance count {len(s2)} != 20")
    s2_ans = Counter()
    for i, item in enumerate(s2, 1):
        eid = f"m{i:02d}"
        if item.get("id") != eid:
            errs.append(f"s2[{i}] id {item.get('id')} != {eid}")
        opts = item.get("options", [])
        keys = [o.get("key") for o in opts]
        if keys != ["A", "B", "C", "D"]:
            errs.append(f"{eid} option keys {keys} != A..D")
        opt_texts = [str(o.get("text") or "").strip() for o in opts]
        if len(set(opt_texts)) != 4 or any(not t for t in opt_texts):
            errs.append(f"{eid} duplicate/empty options")
        ans = item.get("answer")
        if ans not in ("A", "B", "C", "D"):
            errs.append(f"{eid} bad answer: {ans}")
        else:
            s2_ans[ans] += 1
        if item.get("audio") != f"{audio_prefix}{eid}.mp3":
            errs.append(f"{eid} bad audio: {item.get('audio')}")
        audio_paths.append(item.get("audio", ""))
        for fld in ("targetWord", "sentence", "sentenceZh", "prompt", "stanceNote", "tip"):
            if not str(item.get(fld) or "").strip():
                errs.append(f"{eid} missing {fld}")
    if len(s2) == 20 and dict(s2_ans) != {"A": 5, "B": 5, "C": 5, "D": 5}:
        errs.append(f"step2_stance unbalanced answers: {dict(s2_ans)}")

    # 4. step3_response: 20 items, balanced 5A/5B/5C/5D, underscore filenames r01_stem.mp3 / r01_a.mp3
    s3 = d.get("step3_response", [])
    if len(s3) != 20:
        errs.append(f"step3_response count {len(s3)} != 20")
    s3_ans = Counter()
    for i, item in enumerate(s3, 1):
        eid = f"r{i:02d}"
        if item.get("id") != eid:
            errs.append(f"s3[{i}] id {item.get('id')} != {eid}")
        if item.get("stemAudio") != f"{audio_prefix}{eid}_stem.mp3":
            errs.append(f"{eid} bad stemAudio: {item.get('stemAudio')}")
        audio_paths.append(item.get("stemAudio", ""))
        opts = item.get("options", [])
        keys = [o.get("key") for o in opts]
        if keys != ["A", "B", "C", "D"]:
            errs.append(f"{eid} option keys {keys} != A..D")
        ans = item.get("answer")
        if ans not in ("A", "B", "C", "D"):
            errs.append(f"{eid} bad answer: {ans}")
        else:
            s3_ans[ans] += 1
        opt_texts = []
        for o in opts:
            k = (o.get("key") or "").lower()
            expected_oa = f"{audio_prefix}{eid}_{k}.mp3"
            if o.get("audio") != expected_oa:
                errs.append(f"{eid} opt {k} bad audio: {o.get('audio')}")
            audio_paths.append(o.get("audio", ""))
            opt_texts.append(str(o.get("text") or "").strip())
            if not str(o.get("zh") or "").strip():
                errs.append(f"{eid} opt {k} missing zh")
        if len(set(opt_texts)) != 4 or any(not t for t in opt_texts):
            errs.append(f"{eid} duplicate/empty option texts")
        for fld in ("stem", "stemZh", "paraphrase", "explanation"):
            if not str(item.get(fld) or "").strip():
                errs.append(f"{eid} missing {fld}")
    if len(s3) == 20 and dict(s3_ans) != {"A": 5, "B": 5, "C": 5, "D": 5}:
        errs.append(f"step3_response unbalanced answers: {dict(s3_ans)}")

    # 5. step4_fullDict: 20 items
    s4 = d.get("step4_fullDict", [])
    if len(s4) != 20:
        errs.append(f"step4_fullDict count {len(s4)} != 20")
    for i, item in enumerate(s4, 1):
        eid = f"fd{i:02d}"
        if item.get("id") != eid:
            errs.append(f"s4[{i}] id {item.get('id')} != {eid}")
        if item.get("audio") != f"{audio_prefix}{eid}.mp3":
            errs.append(f"{eid} bad audio: {item.get('audio')}")
        audio_paths.append(item.get("audio", ""))
        for fld in ("text", "zh", "hint", "tip"):
            if not str(item.get(fld) or "").strip():
                errs.append(f"{eid} missing {fld}")

    if len(audio_paths) != 260:
        errs.append(f"Expected 260 audio paths, got {len(audio_paths)}")

    if check_audio:
        missing = [p for p in audio_paths if not ((ROOT / p).exists() and (ROOT / p).stat().st_size > 1000)]
        if missing:
            errs.append(f"Missing/corrupt MP3s ({len(missing)}): {missing[:5]}")

    return errs


def main():
    args = [a for a in sys.argv[1:] if a != "--check-audio"]
    check_audio = "--check-audio" in sys.argv[1:]
    if not args:
        print("Usage: validate-g1-listening.py G1-L01 [G1-L02 ...] [--check-audio]")
        sys.exit(2)
    failed = 0
    for uid in args:
        errs = validate_unit(uid, check_audio=check_audio)
        if errs:
            failed += 1
            print(f"[FAIL] {uid} ({len(errs)} issues):")
            for e in errs[:20]:
                print("  -", e)
        else:
            print(f"[OK] {uid} (50 vocab + 80 Qs + 260 audio paths{' + MP3s verified' if check_audio else ''})")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
