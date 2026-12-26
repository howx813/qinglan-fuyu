"""
Quantitative Visual QA Analyzer for 《青岚浮屿》 (DSH C2 / C3 Compliance).
Computes EXACT full-resolution pixel-by-pixel sRGB mean luminance, near-white ratio (Y >= 235),
dark shadow ratio (Y <= 40), HSV mean saturation, and grayscale silhouette test outputs.
"""
import glob
import json
import os
import sys
from PIL import Image

QA_DIR = sys.argv[1] if len(sys.argv) > 1 else "/Users/xuhao/projects/qinglan-fuyu/qa"
GRAY_DIR = os.path.join(QA_DIR, "grayscale")
os.makedirs(GRAY_DIR, exist_ok=True)


def analyze_image(path: str):
    img = Image.open(path).convert("RGB")
    w, h = img.size
    pixels = list(img.getdata())
    n = len(pixels)

    lum_sum = 0.0
    near_white = 0
    dark = 0
    sat_sum = 0.0

    for r, g, b in pixels:
        y = 0.2126 * r + 0.7152 * g + 0.0722 * b
        lum_sum += y
        if y >= 235.0:
            near_white += 1
        if y <= 40.0:
            dark += 1
        mx = max(r, g, b)
        mn = min(r, g, b)
        sat_sum += (mx - mn) / mx if mx > 0 else 0.0

    gray = img.convert("L")
    gray.save(os.path.join(GRAY_DIR, os.path.basename(path)))

    return {
        "resolution": f"{w}x{h}",
        "mean_luma": round(lum_sum / n, 1),
        "near_white_pct": round(100.0 * near_white / n, 2),
        "dark_pct": round(100.0 * dark / n, 2),
        "mean_saturation": round(sat_sum / n, 3),
        "pass_c3_near_white": (100.0 * near_white / n) <= 5.0,
    }


def main():
    results = {}
    pngs = sorted(glob.glob(os.path.join(QA_DIR, "*.png")))
    failed = False
    for p in pngs:
        name = os.path.basename(p)
        results[name] = analyze_image(p)
        r = results[name]
        status = "PASS" if r["pass_c3_near_white"] else "FAIL(>5%)"
        if not r["pass_c3_near_white"]:
            failed = True
        print(
            f"{name:28s} | {r['resolution']} | luma={r['mean_luma']:5.1f} | near_white={r['near_white_pct']:5.2f}% ({status}) "
            f"| dark={r['dark_pct']:5.2f}% | sat={r['mean_saturation']:.3f}"
        )

    out_json = os.path.join(QA_DIR, "lookdev-metrics.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    print(f"\nSaved exact full-res quantitative QA report to {out_json}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
