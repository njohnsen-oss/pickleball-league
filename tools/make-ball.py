"""Makes the app's 3D neon ball (Phase 23): theme/textures/ball-3d.webp, the
still with its glow, ball-spin.webp, 18 frames of the ball turning, and
ball-close.webp, a big sharp still for the game start, where the ball fills the
screen.

  python3 tools/make-ball.py [look]      needs numpy and Pillow; about 20 seconds

The ball is ray-traced: a hollow shell with 40 drilled holes, so the hole walls
and the inside are real. The light stays put while the ball turns. The holes
repeat every 72 degrees, so 18 frames of 4 degrees loop without a jump.
Pictures, not CSS 3D, so an iPhone, a TV and a laptop all show the same ball.
The design is ours, not a copy of any brand's ball."""
import os
import sys
from multiprocessing import Pool

import numpy as np
from PIL import Image

RI = 0.885            # inner radius of the shell (outer is 1)
def holes(h_lat=(61, 30.5, 0, -30.5, -61), n=(5, 10, 10, 10, 5)):
    out = []
    for k, (lat, m) in enumerate(zip(h_lat, n)):
        off = {0: 18, 1: 0, 2: 18, 3: 0, 4: 18}[k]
        for i in range(m):
            a = np.radians(off + i * 360 / m); t = np.radians(lat)
            out.append((np.cos(t) * np.cos(a), np.sin(t), np.cos(t) * np.sin(a)))
    return np.array(out)

def rot(axis, deg):
    a = np.asarray(axis, float); a /= np.linalg.norm(a); t = np.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K

def hexlin(h):
    c = np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)

def ramp(L, stops):
    xs = [s[0] for s in stops]; cs = np.array([hexlin(s[1]) for s in stops])
    return np.stack([np.interp(L, xs, cs[:, i]) for i in range(3)], -1)

def blur(a, sd):
    r = max(1, int(sd * 3 + .5)); k = np.exp(-.5 * (np.arange(-r, r + 1) / max(sd, .3)) ** 2); k /= k.sum()
    for ax in (0, 1):
        a = np.apply_along_axis(lambda v: np.convolve(v, k, 'same')[:v.size] if v.size >= k.size else v, ax, a)
    return a

def norm(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

LOOKS = {
  # shell ramp, inside ramp, numbers
  'gloss': dict(shell=[(0, '#173A00'), (.18, '#3F8A00'), (.42, '#8EDB00'), (.66, '#C8FF2E'), (.92, '#DDFF5C'), (1.25, '#F1FFA6')],
                inside=[(0, '#0B1F00'), (.3, '#1F4E00'), (.6, '#4C9400'), (1, '#9BE800')],
                glow=0.0, spec=1.0, amb=.10, key=.92, rim=.55, hole_l=.16, wall_l=.26, h=.118, bleed=0.0, tubes=0.0),
  'lit':   dict(shell=[(0, '#1F4A00'), (.18, '#4B9A00'), (.42, '#8FDD00'), (.68, '#C0FA22'), (.9, '#DFFF62'), (1.15, '#F8FFC4')],
                inside=[(0, '#8FDD00'), (.35, '#D4FF3A'), (.7, '#F4FF9A'), (1, '#FFFFEE')],
                glow=1.0, spec=.75, amb=.07, key=.52, rim=.40, hole_l=.58, wall_l=.5, h=.122, bleed=.50, tubes=0.0),
  'tube':  dict(shell=[(0, '#050A02'), (.3, '#0E1D05'), (.6, '#1C3A08'), (.9, '#3A6E0C'), (1.2, '#8EDB00')],
                inside=[(0, '#061000'), (.5, '#143200'), (1, '#3F8A00')],
                glow=.3, spec=.8, amb=.08, key=.7, rim=.5, hole_l=.45, wall_l=1, h=.125, bleed=0.0, tubes=1.0),
}

def render(N, R, look, ss=3, H=None, margin=1.0, simple=None, rows=None):   # rows: only this band
    P = dict(LOOKS[look]); P.update(simple or {})
    H = holes() if H is None else H
    D = H @ R.T
    h = P['h']; M = N * ss
    g = ((np.arange(M) + .5) / M * 2 - 1) * margin
    top, end = rows or (0, N)
    x, y = np.meshgrid(g, -g[top * ss:end * ss])
    r2 = x * x + y * y
    inside = r2 < 1
    z = np.sqrt(np.clip(1 - r2, 0, 1))
    p = np.stack([x, y, z], -1)
    s = p @ D.T                       # M,M,40
    idx = s.argmax(-1); sm = np.take_along_axis(s, idx[..., None], -1)[..., 0]
    d = D[idx]
    dist = np.sqrt(np.clip(1 - sm * sm, 0, 1))
    hole = inside & (dist < h) & (sm > 0)
    v = np.array([0, 0, 1.])
    key = norm(np.array([-.55, .75, .72])); rim = norm(np.array([.75, -.55, -.25])); fill = norm(np.array([.5, .1, .8]))
    # ---- outer shell, with a rounded lip at every hole
    b = .05 if not P['tubes'] else .045
    u = norm(d * sm[..., None] * 0 + (d - p * sm[..., None]))     # tangent, toward the hole's middle
    phi = np.radians(78) * (1 - smooth(h, h + b, dist)) ** 1.4 * (sm > 0)
    n = p * np.cos(phi)[..., None] + u * np.sin(phi)[..., None]
    wrap = lambda l, w: np.clip((n @ l + w) / (1 + w), 0, None)
    fres = (1 - np.clip(n[..., 2], 0, 1)) ** 3
    L = P['amb'] + P['key'] * wrap(key, .22) ** 1.35 + .07 * wrap(fill, .4)
    L += P['rim'] * np.clip(n @ rim + .22, 0, None) * (.12 + 1.5 * fres)      # light wrapping round from behind
    ao = 1 - .22 * np.exp(-np.clip(dist - h, 0, None) / .035) * (sm > 0)
    if P['bleed']:
        L = L + P['bleed'] * np.exp(-np.clip(dist - h, 0, None) / .055) * (sm > 0) * np.clip(z * 1.6, .35, 1)
        ao = 1
    L = L * ao
    col = ramp(L, P['shell'])
    if P['tubes']:
        line = np.exp(-((dist - h - .018) / .014) ** 2) * (sm > 0) * np.clip(z * 2.4, .25, 1)
        halo = np.exp(-np.clip(np.abs(dist - h - .018), 0, None) / .05) * (sm > 0) * np.clip(z * 2, .2, 1)
        col = col + halo[..., None] * hexlin('#8EDB00') * .55 + line[..., None] * (hexlin('#D8FF3E') * 1.6)
        edge = smooth(.78, 1, np.sqrt(np.clip(r2, 0, 1)))
        col += (edge ** 3)[..., None] * hexlin('#B8FF00') * .9
    # ---- arena lights mirrored in the plastic: a long softbox and a small one
    m = p * .8 + n * .2; m = norm(m); rv = 2 * m[..., 2:3] * m - v
    def box(c, right, w, hh, k):                     # a soft-edged light panel, seen in the shine
        c = norm(np.array(c, float)); right = norm(np.array(right, float) - c * np.dot(right, c)); up = np.cross(c, right)
        a = np.arctan2(rv @ right, np.clip(rv @ c, 1e-3, None)); e = np.arcsin(np.clip(rv @ up, -1, 1))
        return (rv @ c > 0) * np.exp(-((np.abs(a) / w) ** k + (np.abs(e) / hh) ** k))
    refl = box([-.80, .88, .62], [1, .92, 0], .52, .17, 3.2) * .80
    refl += box([.95, -.8, .05], [.65, .8, 0], .85, .13, 2.6) * .30
    refl *= P['spec'] * smooth(.9, .1, phi)
    col = col + refl[..., None] * np.array([.93, 1., .80])
    alpha = inside.astype(float)
    # ---- through a hole: the wall of the shell, then the lit inside
    if hole.any():
        ph = p[hole]; dh = d[hole]
        dr = np.array([0, 0, -1.])
        dd = dh @ dr
        perp_d = dr - dd[:, None] * dh; perp_p = ph - (ph * dh).sum(-1, keepdims=True) * dh
        A = (perp_d ** 2).sum(-1); B = 2 * (perp_d * perp_p).sum(-1); C = (perp_p ** 2).sum(-1) - h * h
        t = (-B + np.sqrt(np.clip(B * B - 4 * A * C, 0, None))) / np.maximum(2 * A, 1e-9)
        q = ph + t[:, None] * dr
        rq = np.linalg.norm(q, axis=-1)
        wall = (rq > RI) & (t < 5) & ((q * dh).sum(-1) > 0)
        nw = -norm(q - (q * dh).sum(-1, keepdims=True) * dh)
        depth = np.clip((1 - rq) / (1 - RI), 0, 1)
        Lw = P['wall_l'] * (.45 + .75 * np.clip(nw @ key + .25, 0, None)) * (1 - .45 * depth)
        if P['glow'] >= 1: Lw = .30 + .55 * depth + .15 * np.clip(nw @ key, 0, None)
        cw = ramp(Lw if P['glow'] < 1 else Lw, P['inside'] if P['glow'] >= 1 else P['shell'])
        if P['tubes']: cw = hexlin('#C8FF2E')[None] * (1.0 - .75 * depth)[:, None]
        # the far side of the inside
        rr = (ph[:, :2] ** 2).sum(-1); q2 = np.concatenate([ph[:, :2], -np.sqrt(np.clip(RI * RI - rr, 0, None))[:, None]], -1)
        s2 = q2 @ D.T; k2 = s2.argmax(-1); m2 = s2.max(-1)
        dist2 = np.sqrt(np.clip(RI * RI - m2 * m2, 0, None))
        back = smooth(h + .01, h - .01, dist2)
        ni = -q2 / RI
        Li = P['hole_l'] + .20 * np.clip(ni @ key, 0, None) + .10 * (ph[:, 1] < 0) * 0
        if P['glow'] >= 1: Li = P['hole_l'] + .30 * (1 - rr)
        ci = ramp(Li, P['inside'])
        ci = ci * (1 - (.72 if P['glow'] < 1 else .30) * back)[:, None]
        # inner edge shadow
        col[hole] = np.where(wall[:, None], cw, ci)
    # ---- bloom, kept inside the ball's own picture
    lin = np.clip(col, 0, 4) * alpha[..., None]
    k = ss * ss
    lin = lin.reshape(end - top, ss, N, ss, 3).mean((1, 3)); a = alpha.reshape(end - top, ss, N, ss).mean((1, 3))
    if P['bleed'] or P['tubes']:
        hot = np.clip(lin - (.55 if P['bleed'] else .25), 0, None)
        lin += sum(blur(hot, N * sg) * w for sg, w in ((.012, .5), (.035, .45))) * (a > 0)[..., None]
    out = lin / np.maximum(a, 1e-3)[..., None]
    out = np.where(out > .8, .8 + .2 * (1 - np.exp(-(out - .8) / .2)), out)      # soft shoulder
    srgb = np.where(out <= .0031308, out * 12.92, 1.055 * np.clip(out, 0, 1) ** (1 / 2.4) - .055)
    rgba = np.concatenate([np.clip(srgb, 0, 1), a[..., None]], -1)
    return Image.fromarray((rgba * 255 + .5).astype(np.uint8), 'RGBA')

TILT = rot([1, 0, 0], 18) @ rot([0, 0, 1], -20)
FRAMES = 18
SIZE = 240            # one frame of the spin
STILL = 512           # the still, glow included; the ball fills 3/4 of it
CLOSE = 1200          # the close-up, no glow
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'theme', 'textures')

def frame(job):
    look, i = job
    return render(SIZE, TILT @ rot([0, 1, 0], 10 + i * 72 / FRAMES), look, ss=3, margin=1.02)

def band(job):
    look, top = job
    return render(CLOSE, TILT @ rot([0, 1, 0], 10), look, ss=2, rows=(top, top + 60))

def main(look='gloss'):
    with Pool() as pool:
        frames = pool.map(frame, [(look, i) for i in range(FRAMES)])
        bands = pool.map(band, [(look, y) for y in range(0, CLOSE, 60)])
    close = Image.new('RGBA', (CLOSE, CLOSE))
    for i, b in enumerate(bands): close.paste(b, (0, i * 60))
    close.save(os.path.join(OUT, 'ball-close.webp'), quality=80, alpha_quality=90, method=6)

    strip = Image.new('RGBA', (SIZE * FRAMES, SIZE))
    for i, f in enumerate(frames): strip.paste(f, (i * SIZE, 0))
    strip.save(os.path.join(OUT, 'ball-spin.webp'), quality=82, alpha_quality=90, method=6)

    ball = render(STILL * 3 // 4, TILT @ rot([0, 1, 0], 10), look, ss=3)
    yy, xx = np.mgrid[0:STILL, 0:STILL] + .5
    r = np.hypot(xx - STILL / 2, yy - STILL / 2) / (STILL * 3 / 8)
    a = np.clip(1 - (r - .92) / .40, 0, 1) ** 2.2 * .62      # the glow, gone before the edge
    glow = np.concatenate([np.broadcast_to(np.array([184, 255, 0]), (STILL, STILL, 3)), (a * 255)[..., None]], -1)
    still = Image.fromarray(glow.astype(np.uint8), 'RGBA')
    still.alpha_composite(ball, (STILL // 8, STILL // 8))
    still.save(os.path.join(OUT, 'ball-3d.webp'), quality=88, alpha_quality=100, method=6)

if __name__ == '__main__': main(*sys.argv[1:2])
