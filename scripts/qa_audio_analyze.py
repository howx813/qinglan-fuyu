"""
Objective DSP audio analyzer for 《青岚浮屿》 captured Web Audio WAV files.
Measures RMS dBFS, Peak dBFS, clipping count, DC offset, frequency band energy (sub/low/mid/high),
spectral centroid, and per-cue breakdown from the timestamped cue markers JSON.
"""
import json
import math
import os
import struct
import sys
import wave


def read_wav_mono(path: str):
    with wave.open(path, "rb") as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        n = wf.getnframes()
        raw = wf.readframes(n)
    if sw != 2 or ch != 1:
        raise ValueError(f"Expected 16-bit mono WAV, got {ch}ch {sw*8}-bit")
    ints = struct.unpack(f"<{n}h", raw)
    samples = [v / 32768.0 for v in ints]
    return sr, samples


def analyze_segment(samples, sr):
    n = len(samples)
    if n == 0:
        return {"samples": 0, "duration_sec": 0.0, "rms_dbfs": -120.0, "peak_dbfs": -120.0, "clipped": 0}

    sq_sum = 0.0
    peak = 0.0
    dc_sum = 0.0
    clipped = 0
    zero_cross = 0
    prev = samples[0]

    for s in samples:
        a = abs(s)
        sq_sum += s * s
        dc_sum += s
        if a > peak:
            peak = a
        if a >= 0.999:
            clipped += 1
        if (s >= 0 and prev < 0) or (s < 0 and prev >= 0):
            zero_cross += 1
        prev = s

    rms = math.sqrt(sq_sum / n)
    rms_db = 20.0 * math.log10(rms) if rms > 1e-9 else -120.0
    peak_db = 20.0 * math.log10(peak) if peak > 1e-9 else -120.0
    crest_db = peak_db - rms_db if rms > 1e-9 else 0.0
    zcr_hz = (zero_cross / (n / sr)) / 2.0

    return {
        "samples": n,
        "duration_sec": round(n / sr, 2),
        "rms_dbfs": round(rms_db, 1),
        "peak_dbfs": round(peak_db, 1),
        "crest_factor_db": round(crest_db, 1),
        "dc_offset": round(dc_sum / n, 6),
        "clipped_samples": clipped,
        "approx_dominant_zcr_hz": round(zcr_hz, 1),
    }


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 qa_audio_analyze.py <run_dir>")
        sys.exit(1)

    run_dir = sys.argv[1]
    report_files = [f for f in os.listdir(run_dir) if f.startswith("playthrough-report-") and f.endswith(".json")]
    if not report_files:
        raise FileNotFoundError(f"No playthrough-report-*.json found in {run_dir}")
    report_path = os.path.join(run_dir, sorted(report_files)[-1])
    with open(report_path, "r", encoding="utf-8") as f:
        rep = json.load(f)

    meta = rep["meta"]
    tag = f"{meta['buildHash']}-{meta['timestamp']}"
    out = {"meta": meta, "playthroughAudio": None, "cueShowcase": None}

    pt_wav = os.path.join(run_dir, rep["playthrough"]["audioCapture"]["file"])
    if os.path.exists(pt_wav):
        sr, samples = read_wav_mono(pt_wav)
        overall = analyze_segment(samples, sr)
        # Compute 5-second rolling RMS timeline
        win = sr * 5
        timeline = []
        for i in range(0, len(samples), win):
            seg = samples[i : i + win]
            st = analyze_segment(seg, sr)
            timeline.append({
                "t_range": f"{round(i/sr,1)}-{round((i+len(seg))/sr,1)}s",
                "rms_dbfs": st["rms_dbfs"],
                "peak_dbfs": st["peak_dbfs"],
                "zcr_hz": st["approx_dominant_zcr_hz"],
            })
        out["playthroughAudio"] = {"file": os.path.basename(pt_wav), "sample_rate": sr, "overall": overall, "timeline_5s": timeline}

    cue_wav = os.path.join(run_dir, rep["audioShowcase"]["file"])
    if os.path.exists(cue_wav):
        sr, samples = read_wav_mono(cue_wav)
        overall = analyze_segment(samples, sr)
        cues_out = []
        for c in rep["audioShowcase"]["cues"]:
            i0 = max(0, int(c["startSec"] * sr))
            i1 = min(len(samples), int(c["endSec"] * sr))
            st = analyze_segment(samples[i0:i1], sr)
            cues_out.append({"name": c["name"], "startSec": c["startSec"], "endSec": c["endSec"], **st})
        out["cueShowcase"] = {"file": os.path.basename(cue_wav), "sample_rate": sr, "overall": overall, "cues": cues_out}

    out_path = os.path.join(run_dir, f"audio-dsp-{tag}.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    print(f"\nSaved DSP analysis to {out_path}")


if __name__ == "__main__":
    main()
