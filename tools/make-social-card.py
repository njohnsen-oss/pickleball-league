"""Draws the picture a shared link shows, icons/social-card.jpg (1200x630), from
the theme's own parts: arena-bg.svg, the spotlight overlay, a faint court, the
crest, and a chrome wordmark set in Graduate like the theme's own.

  python3 tools/make-social-card.py [out.jpg]

Needs Pillow, fonttools with brotli, and rsvg-convert (librsvg2-bin). Phase 33
wrote it down so the picture can be made again; Phase 13 drew the first one in
a browser window. Two lines of words: NAME big, UNDER small below it. With
UNDER = '' the wordmark sits in the middle, as it did."""
import io
import os
import re
import subprocess
import sys

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from PIL import Image

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
NAME = 'LEAGUE NIGHT'
UNDER = 'PICKLEBALL'
WORDS = ['Standings', 'Live scores', 'Brackets']
W, H = 1200, 630


def part(name):
    with open(os.path.join(ROOT, 'theme', name), encoding='utf8') as f:
        return f.read()


def inner(svg, prefix):
    """The inside of an SVG file, its ids made its own so several fit in one picture."""
    body = re.search(r'<svg[^>]*>(.*)</svg>\s*$', svg, re.S).group(1)
    for i in set(re.findall(r'id="([^"]+)"', body)):
        body = body.replace(f'id="{i}"', f'id="{prefix}{i}"').replace(f'url(#{i})', f'url(#{prefix}{i})')
        body = body.replace(f'href="#{i}"', f'href="#{prefix}{i}"')
    return body


def words(font, text, size, spacing):
    """Text as outlines: the paths and how wide they are, in font units."""
    f = TTFont(os.path.join(ROOT, 'theme', 'fonts', font))
    cmap, glyphs, scale = f.getBestCmap(), f.getGlyphSet(), size / f['head'].unitsPerEm
    x, out = 0, []
    for ch in text:
        g = cmap[ord(ch)]
        pen = SVGPathPen(glyphs)
        glyphs[g].draw(pen)
        out.append(f'<path transform="translate({x:.1f} 0)" d="{pen.getCommands()}"/>')
        x += f['hmtx'][g][0] + spacing
    return ''.join(out), x - spacing, scale


def line(font, text, size, x, y, fill, spacing=0, anchor='start'):
    paths, width, s = words(font, text, size, spacing)
    if anchor == 'middle':
        x -= width * s / 2
    return f'<g transform="translate({x:.2f} {y:.2f}) scale({s:.5f} {-s:.5f})" fill="{fill}">{paths}</g>', width * s


def card():
    graduate, inter = 'graduate-latin-400-normal.woff2', 'inter-latin-600-normal.woff2'
    # Crest and words sit together like in the theme's lockup-horizontal-chrome.svg, in the middle.
    top, size = 150, 85.33
    _, units, s = words(graduate, NAME, size, 20)
    left = round(601 - (252 + units * s) / 2)
    base = top + (108 if UNDER else 132)
    name, wide = line(graduate, NAME, size, left + 228, base, 'url(#wmchr)', 20)
    under = ''
    if UNDER:
        # As wide as the name above it, set small and open.
        small = 46
        _, tight, s = words(graduate, UNDER, small, 0)
        gap = (wide - 12 - tight * s) / (len(UNDER) - 1) / s
        under, _ = line(graduate, UNDER, small, left + 228 + 6, base + 60, '#C9CFDA', gap)
    # Standings · Live scores · Brackets, with lime dots.
    measured = [words(inter, w, 34, 40) for w in WORDS]
    widths = [wide_ * s for _, wide_, s in measured]
    step = 30
    x = (W - sum(widths) - step * 2) / 2
    tag = ''
    for i, w in enumerate(WORDS):
        tag += line(inter, w, 34, x, 433, '#C9CFDA', 40)[0]
        x += widths[i]
        if i < 2:
            tag += f'<circle cx="{x + step / 2:.2f}" cy="421.5" r="2.7" fill="#C8FF2E"/>'
            x += step
    return f'''<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<defs><linearGradient id="wmchr" x1="0" y1="0" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="#E6E9F0"/><stop offset=".46" stop-color="#6B7385"/><stop offset=".54" stop-color="#C9CFDA"/><stop offset="1" stop-color="#FFFFFF"/></linearGradient>
<filter id="glow" x="-50%" y="-900%" width="200%" height="1900%"><feGaussianBlur stdDeviation="8"/></filter></defs>
<g transform="scale({W / 1080:.5f})">{inner(part('textures/arena-bg.svg'), 'a-')}</g>
<g opacity=".4">{inner(part('textures/spotlight-overlay.svg'), 's-')}</g>
<g transform="translate(472 412) scale(.5)" opacity=".14">{inner(part('textures/iso-court.svg'), 'c-')}</g>
<g transform="translate({left} {top}) scale({200 / 512:.5f})">{inner(part('logos/crest-transparent.svg'), 'k-')}</g>
{name}{under}
<rect x="540" y="378" width="120" height="4" rx="2" fill="#C8FF2E" opacity=".45" filter="url(#glow)"/>
<rect x="540" y="378" width="120" height="4" rx="2" fill="#C8FF2E"/>
{tag}</svg>'''


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'icons', 'social-card.jpg')
    png = subprocess.run(['rsvg-convert', '-w', str(W), '-h', str(H)], input=card().encode(), stdout=subprocess.PIPE, check=True).stdout
    Image.open(io.BytesIO(png)).convert('RGB').save(out, quality=90, optimize=True)
    print(out, os.path.getsize(out) // 1024, 'KB')
