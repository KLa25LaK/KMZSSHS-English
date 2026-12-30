#!/usr/bin/env python3
"""
Generate dual-voice natural MP3 audio clips for G1 Listening units using Microsoft Edge Neural TTS ($0).
Usage:
  python3 scripts/gen-g1-listening-audio.py [unit_id ...]
Example:
  python3 scripts/gen-g1-listening-audio.py G1-L01 G1-L02
"""
import asyncio
import json
import os
import sys
from pathlib import Path
import edge_tts

ROOT = Path(__file__).resolve().parent.parent
LISTEN_DIR = ROOT / "sail-listening"

VOICES = {
    "female": "en-US-AriaNeural",
    "W": "en-US-AriaNeural",
    "male": "en-US-AndrewNeural",
    "M": "en-US-AndrewNeural",
    "narrator": "en-US-JennyNeural",
}

RATE_DEFAULT = "-4%"  # Slightly crisp, natural exam-style pacing for G1 students


async def synth_one(text: str, voice_key: str, out_path: Path, rate: str = RATE_DEFAULT):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    voice = VOICES.get(voice_key, VOICES["female"])
    comm = edge_tts.Communicate(text=text, voice=voice, rate=rate)
    await comm.save(str(out_path))


def collect_jobs(unit_data: dict):
    jobs = []

    # Step 1: Ear Vocab
    for item in unit_data.get("step1_earVocab", []):
        jobs.append((item["sentence"], item.get("voice", "female"), ROOT / item["audio"], RATE_DEFAULT))

    # Step 2: Dictation
    for item in unit_data.get("step2_dictation", []):
        jobs.append((item["text"], item.get("voice", "female"), ROOT / item["audio"], RATE_DEFAULT))

    # Step 3: Short Read-Aloud (6 sentences)
    sr = unit_data.get("step3_shortRead")
    if sr:
        v = sr.get("voice", "male")
        for para in sr.get("paragraphs", []):
            for s in para:
                jobs.append((s["text"], v, ROOT / s["audio"], RATE_DEFAULT))

    # Step 4: Full Passage Read-Aloud (15 sentences)
    fr = unit_data.get("step4_fullRead")
    if fr:
        v = fr.get("voice", "female")
        for para in fr.get("paragraphs", []):
            for s in para:
                jobs.append((s["text"], v, ROOT / s["audio"], RATE_DEFAULT))

    # Legacy quiz support if present
    quiz = unit_data.get("step3_quiz", {})
    for q in quiz.get("partB", []):
        v = q.get("voice", "female")
        jobs.append((q["stem"], v, ROOT / q["stemAudio"], RATE_DEFAULT))
        opt_voice = "male" if v == "female" else "female"
        for opt in q.get("options", []):
            spoken = f"{opt['key']}. {opt['text']}"
            jobs.append((spoken, opt_voice, ROOT / opt["audio"], RATE_DEFAULT))
    for q in quiz.get("partC", []):
        for turn in q.get("turns", []):
            jobs.append((turn["text"], turn.get("speaker", "W"), ROOT / turn["audio"], RATE_DEFAULT))
        jobs.append((f"Question: {q['question']}", "narrator", ROOT / q["questionAudio"], RATE_DEFAULT))
    pd = quiz.get("partD")
    if pd:
        v = pd.get("voice", "male")
        for s in pd.get("sentences", []):
            jobs.append((s["text"], v, ROOT / s["audio"], RATE_DEFAULT))
        for q in pd.get("questions", []):
            jobs.append((f"Question: {q['question']}", "narrator", ROOT / q["questionAudio"], RATE_DEFAULT))

    return jobs


async def generate_unit(unit_id: str, force: bool = False):
    path = LISTEN_DIR / f"{unit_id}.json"
    if not path.exists():
        print(f"[SKIP] Missing {path}")
        return
    data = json.loads(path.read_text(encoding="utf-8"))
    jobs = collect_jobs(data)
    print(f"[{unit_id}] Generating {len(jobs)} audio clips...")
    sem = asyncio.Semaphore(3)

    async def run_job(idx, text, voice_key, out_path, rate):
        if out_path.exists() and out_path.stat().st_size > 1000 and not force:
            return
        async with sem:
            for attempt in range(3):
                try:
                    await synth_one(text, voice_key, out_path, rate)
                    return
                except Exception as exc:
                    if attempt == 2:
                        raise
                    await asyncio.sleep(1.0 * (attempt + 1))

    # Run first pending job alone so edge_tts DRM clock-skew calibration happens once without race
    pending = [(i, *j) for i, j in enumerate(jobs) if force or not (j[2].exists() and j[2].stat().st_size > 1000)]
    if pending:
        await run_job(*pending[0])
        if len(pending) > 1:
            await asyncio.gather(*(run_job(*p) for p in pending[1:]))
    total_kb = sum((j[2].stat().st_size for j in jobs if j[2].exists())) / 1024.0
    print(f"[{unit_id}] Done! {len(jobs)} MP3 files, total {total_kb:.1f} KB")


async def main():
    args = [a for a in sys.argv[1:] if a != "--force"]
    force = "--force" in sys.argv[1:]
    if not args:
        idx = json.loads((LISTEN_DIR / "g1-listening-index.json").read_text(encoding="utf-8"))
        args = [u["id"] for u in idx.get("units", [])]
    for uid in args:
        await generate_unit(uid, force=force)


if __name__ == "__main__":
    asyncio.run(main())
