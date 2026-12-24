#!/usr/bin/env bash
# Two stacked pages with a slash through them: "the pages of a site, cleared".
# One colour, so it is white on a dark toolbar and black on a light one.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p icons
python3 - <<'PY'
from PIL import Image, ImageDraw
VARIANTS = {"white": (255, 255, 255, 255), "black": (26, 28, 33, 255)}

def icon(size, colour):
    s = size * 10
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    w = max(2, int(s / 9))
    pad = s / 6.5
    # two offset sheets
    for dx, dy, box in ((-0.055, -0.055, (pad, pad, s - pad * 1.9, s - pad * 1.9)),
                        (0.055, 0.055, (pad * 1.9, pad * 1.9, s - pad, s - pad))):
        x0, y0, x1, y1 = [v + (dx * s if i % 2 == 0 else dy * s) for i, v in enumerate(box)]
        d.rounded_rectangle([x0, y0, x1, y1], radius=s / 12, outline=colour, width=w)
    # the slash
    d.line([(pad * 0.6, s - pad * 0.6), (s - pad * 0.6, pad * 0.6)], fill=colour, width=w + max(1, s // 45))
    return im.resize((size, size), Image.LANCZOS)

for name, colour in VARIANTS.items():
    for size in (16, 48, 128):
        icon(size, colour).save(f"icons/{name}-{size}.png")
print("icons written")
PY
