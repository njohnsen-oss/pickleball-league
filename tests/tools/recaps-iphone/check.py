# Throwaway: drives real Safari on an iPhone simulator (safaridriver, Apple's
# own WebDriver) through the recaps with real taps and swipes, and prints what
# it finds. It also looks at the painted screen: every ball and bar has to be
# drawn in its color where the page says it is.
import base64, json, os, struct, subprocess, sys, tempfile, time, urllib.request, urllib.error
UDID, NAME = sys.argv[1], sys.argv[2]
W, B = 'http://127.0.0.1:4444', 'http://localhost:8765/'
fails = []
def call(method, path, body=None, timeout=240):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(W + path, data=data, method=method, headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r: return json.loads(r.read() or '{}').get('value')
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{method} {path}: {e.read().decode()[:400]}')
def check(name, ok, detail=''):
    print(('  ok   ' if ok else '  MISS ') + name + ('' if ok else f'  {json.dumps(detail, ensure_ascii=False)[:900]}'), flush=True)
    if not ok: fails.append(name)
caps = {'capabilities': {'alwaysMatch': {'browserName': 'Safari', 'platformName': 'iOS', 'safari:useSimulator': True, 'safari:deviceUDID': UDID}}}
s = None
for attempt in range(5):
    try: s = call('POST', '/session', caps); break
    except Exception as e:
        print('session try', attempt, str(e)[:200], flush=True); subprocess.run(['xcrun', 'simctl', 'openurl', UDID, B + 'icons/apple-touch-icon.png']); time.sleep(12)
if not s: sys.exit('no Safari session')
S = '/session/' + s['sessionId']
print(NAME, json.dumps({k: s['capabilities'].get(k) for k in ('browserVersion', 'safari:platformVersion', 'safari:deviceName', 'safari:deviceType')}), flush=True)
go = lambda u: call('POST', S + '/url', {'url': u})
js = lambda code, *a: call('POST', S + '/execute/sync', {'script': code, 'args': list(a)})
def find(css): return list(call('POST', S + '/element', {'using': 'css selector', 'value': css}).values())[0]
# Apple's driver doesn't deliver real touches on this simulator (the Rules page
# check found the same), so a tap is a click sent by the page itself, at the
# same place, and a swipe is Safari's own smooth scroll from card to card.
def tap(css): js('document.querySelector(arguments[0]).click()', css)
def tap_at(x, y): js('const [x,y]=arguments, el=document.elementFromPoint(x,y), o={clientX:x,clientY:y,bubbles:true,cancelable:true,view:window}; el.dispatchEvent(new PointerEvent("pointerdown",o)); el.dispatchEvent(new PointerEvent("pointerup",o)); el.dispatchEvent(new MouseEvent("click",o)); return el.className', x, y)
def swipe(): js('const d=document.getElementById("wr-deck"); d.scrollBy({left:d.clientWidth,behavior:"smooth"})')
def wait(code, secs=25):
    end = time.time() + secs
    while time.time() < end:
        try:
            if js(code): return True
        except Exception: pass
        time.sleep(0.25)
    return False

class Screen:
    '''The page as Safari painted it.'''
    def __init__(self):
        png = base64.b64decode(call('GET', S + '/screenshot'))
        d = tempfile.mkdtemp(); open(d + '/a.png', 'wb').write(png)
        subprocess.run(['sips', '-s', 'format', 'bmp', d + '/a.png', '--out', d + '/a.bmp'], check=True, stdout=subprocess.DEVNULL)
        b = self.b = open(d + '/a.bmp', 'rb').read()
        self.off = struct.unpack_from('<I', b, 10)[0]; self.w, self.h = struct.unpack_from('<ii', b, 18); self.bpp = struct.unpack_from('<H', b, 28)[0] // 8
        self.row = (self.w * self.bpp + 3) // 4 * 4
        self.flip = self.h > 0; self.h = abs(self.h)
    def at(self, x, y, dpr):
        px, py = min(self.w - 1, max(0, round(x * dpr))), min(self.h - 1, max(0, round(y * dpr)))
        line = self.h - 1 - py if self.flip else py
        o = self.off + line * self.row + px * self.bpp
        return [self.b[o + 2], self.b[o + 1], self.b[o]]
def calibrate():
    '''Where the page's own coordinates land in the picture: two marks are drawn and found again.'''
    js('for (const y of [150, 450]) { const m=document.createElement("div"); m.className="probe-mark"; m.style.cssText=`position:fixed;z-index:99999;left:0;top:${y}px;width:12px;height:20px;background:#0f0`; document.body.appendChild(m); }')
    time.sleep(.6); scr = Screen(); dpr = js('return devicePixelRatio')
    green = [y for y in range(scr.h) if near(scr.at(5 , y / dpr, dpr), [0, 255, 0]) < 90]
    js('document.querySelectorAll(".probe-mark").forEach(m=>m.remove())')
    if len(green) < 20: print('       no marks found', scr.w, scr.h, len(green)); return (1, 0)
    first, second = green[0], next(b for a, b in zip(green, green[1:]) if b - a > 5)
    k = (second - first) / 300 / dpr; off = first / dpr - 150 * k
    print(f'       picture {scr.w}x{scr.h}, page {js("return [innerWidth, innerHeight]")} at {dpr}x: scale {k:.4f}, moved down {off:.1f}px', flush=True)
    return (k, off)
near = lambda a, b: sum((p - q) ** 2 for p, q in zip(a, b)) ** .5

MEASURE = r'''
const card = document.querySelectorAll('.wr-card')[wr.index], inner = card.querySelector('.wr-inner'), box = card.getBoundingClientRect();
const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('svg') && !el.classList.contains('visually-hidden') && !el.closest('.visually-hidden'); };
const all = Array.from(card.querySelectorAll('.wr-stack *')).filter(shown);
const bar = document.querySelector('.wr-bar').getBoundingClientRect(), stack = card.querySelector('.wr-stack').getBoundingClientRect();
const rgb = (v) => { const t = document.createElement('i'); t.style.color = v; card.appendChild(t); const c = getComputedStyle(t).color.match(/[\d.]+/g).slice(0, 3).map(Number); t.remove(); return c; };
const fg = rgb('var(--fg)'), bg = rgb('var(--bg)'), points = [];
const put = (el, fx, fy, want, what) => { const r = el.getBoundingClientRect(); points.push({ x: r.left + r.width * fx, y: r.top + r.height * fy, want, what }); };
card.querySelectorAll('.wr-day-stack i.on').forEach((b) => { put(b, .5, .83, 'fg', 'ball'); if (b.offsetWidth >= 22) put(b, .5, .5, 'bg', 'hole'); });
card.querySelectorAll('.wr-day-stack i.off').forEach((b) => put(b, .5, .5, 'bg', 'hollow ball'));
card.querySelectorAll('.wr-cal-ball.on').forEach((b) => { put(b, .5, .24, 'fg', 'calendar ball'); put(b, .5, .13, 'bg', 'calendar hole'); });
card.querySelectorAll('.wr-cal-ball.off').forEach((b) => put(b, .5, .2, 'bg', 'hollow calendar ball'));
card.querySelectorAll('.wr-change-bars i.on').forEach((b) => put(b, .5, .5, 'fg', 'bar'));
const texts = all.filter((el) => el.children.length === 0 && el.textContent.trim());
const over = [];
for (let i = 0; i < texts.length; i += 1) for (let j = i + 1; j < texts.length; j += 1) {
  if (card.dataset.key === 'tape' || texts[i].closest('.wr-net') || texts[j].closest('.wr-net')) continue;
  const a = texts[i].getBoundingClientRect(), b = texts[j].getBoundingClientRect();
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (w > 3 && h > 5) over.push([texts[i].textContent.slice(0, 20), texts[j].textContent.slice(0, 20), Math.round(w), Math.round(h)]);
}
return { key: card.dataset.key, index: wr.index, dpr: devicePixelRatio, wide: inner.scrollWidth - inner.clientWidth, tall: inner.scrollHeight - inner.clientHeight,
  out: all.filter((el) => { const r = el.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1; }).map((el) => el.className || el.tagName),
  under: Math.round(bar.bottom - stack.top), off: Math.round(stack.bottom - innerHeight), left: Math.round(box.left), over,
  cut: texts.filter((el) => el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflow !== 'visible' && getComputedStyle(el).display !== 'inline').map((el) => el.textContent.slice(0, 30)),
  faint: Array.from(card.querySelectorAll('.wr-kicker,.wr-head,.wr-text,.wr-big,.wr-name')).filter((el) => Number(getComputedStyle(el).opacity) < .99).map((el) => el.className),
  marks: Array.from(card.querySelectorAll('.wr-kicker,.wr-head,.wr-text,.wr-unit,.wr-name,.wr-persona,.wr-actions button')).map((e) => e.innerText).filter((t) => /[.,:;!?…]/.test(t.replace(/(\d)[.,:](?=\d)/g, '$1'))),
  still: card.getAnimations ? card.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && isFinite(a.effect.getComputedTiming().endTime)).length : 0, fg, bg, points };
'''

def story(who, label):
    js('const t=[...document.querySelectorAll(".wr-tile")].find(x=>arguments[0]?x.dataset.who===arguments[0]:x.dataset.who!=="__league__"); t.id="probe-tile"; t.scrollIntoView({block:"center"});', who)
    time.sleep(.4); tap('#probe-tile')
    if not who:
        ok = wait('return !!document.querySelector(".wr-bigball")', 8); check(f'{label}: the ball comes up', ok)
        time.sleep(2.2)
        r = js('const r=document.querySelector(".wr-bigball").getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2, r.top, r.bottom, innerHeight]')
        check(f'{label}: the whole ball is on the screen', r[2] >= 0 and r[3] <= r[4], r)
        for n in range(3): tap_at(round(r[0]), round(r[1])); time.sleep(.9)
    check(f'{label}: the story opens', wait('return !document.getElementById("wr-story").hidden && !document.getElementById("wr-story").classList.contains("is-locked")', 8))
    k, off = calibrate()
    n = js('return wr.cards.length'); keys, bad, painted, wrong = [], [], 0, []
    size = js('return [innerWidth, innerHeight]')
    for i in range(n):
        if i:
            y = round(size[1] * .55)
            if i % 2: tap_at(round(size[0] * .8), y)  # a tap on the right side
            else: swipe()
            if not wait(f'return wr.index==={i}', 4):
                at = js('return wr.index')
                if at != i - 1: bad.append([i, 'landed on', at])
                js(f'wrGo({i})'); wait(f'return wr.index==={i}', 4); bad.append([i, 'needed help', 'tap' if i % 2 else 'swipe'])
        wait('const c=document.querySelectorAll(".wr-card")[wr.index]; return Math.abs(c.getBoundingClientRect().left)<1 && c.classList.contains("is-in")', 4); time.sleep(2.3)
        m = js(MEASURE); keys.append(m['key'])
        for what in ('out', 'over', 'cut', 'faint', 'marks'):
            if m[what]: bad.append([m['key'], what, m[what][:4]])
        if m['wide'] > 1 or m['tall'] > 1: bad.append([m['key'], 'needs scrolling', m['wide'], m['tall']])
        if m['key'] != 'title' and m['under'] > 0: bad.append([m['key'], 'under the bar', m['under']])
        if m['off'] > 0: bad.append([m['key'], 'off the bottom', m['off']])
        if m['left']: bad.append([m['key'], 'not lined up', m['left']])
        if m['still']: bad.append([m['key'], 'still moving after 2 seconds', m['still']])
        if m['points']:
            scr = Screen()
            for p in m['points']:
                c = scr.at(p['x'], p['y'] * k + off, m['dpr']); painted += 1
                want, other = (m['fg'], m['bg']) if p['want'] == 'fg' else (m['bg'], m['fg'])
                if near(c, want) >= near(c, other): wrong.append([m['key'], p['what'], round(p['x']), round(p['y']), c])
    print(f'       {label}: {n} cards: ' + ' '.join(keys), flush=True)
    check(f'{label}: every card fits, by taps and swipes', not bad, bad)
    if painted: check(f'{label}: {painted} spots on balls and bars are painted right', not wrong, wrong[:8])
    return keys

def home(label, hero, lede):
    ok = wait('return document.querySelectorAll(".wr-tile").length>1 && document.fonts.status==="loaded"', 60); check(f'{label}: opens', ok); time.sleep(1.2)
    h = js(r'''const chip=document.querySelector('.wr-chip[aria-pressed="true"]').getBoundingClientRect(); const row=document.getElementById('wr-when').getBoundingClientRect();
      const tiles=[...document.querySelectorAll('.wr-tile')].map(t=>{const r=t.getBoundingClientRect(); return [r.left,r.right,t.scrollWidth-t.clientWidth,t.textContent.trim().slice(0,20)]});
      return {hero:document.getElementById('wr-hero').textContent, lede:document.getElementById('wr-lede').textContent, page:document.documentElement.scrollWidth-innerWidth, chip:[chip.left,chip.right,chip.height], row:[row.left,row.right],
        bad:tiles.filter(t=>t[0]<0||t[1]>innerWidth+1||t[2]>1), recaps:[...document.querySelectorAll('.wr-chip.is-recap')].map(c=>c.innerText.replace(/\s+/g,' ')), hues:[...document.querySelectorAll('.wr-chip.is-recap')].map(c=>getComputedStyle(c).borderTopColor)}''')
    print('       ', json.dumps(h, ensure_ascii=False)[:500], flush=True)
    check(f'{label}: the right words', h['hero'] == hero and lede in h['lede'], h)
    check(f'{label}: the page fits the width', h['page'] <= 0 and not h['bad'], h)
    check(f'{label}: its chip is in view and big enough to tap', h['chip'][0] >= -1 and h['chip'][1] <= h['row'][1] + 1 and h['chip'][2] >= 44, h['chip'])

try:
    go(B + 'wrapped.html?api=demo&week=2026-12-21')
    home('week', 'Your week wrapped', 'from Dec 21 to 27')
    print('  screen', js('return [innerWidth, innerHeight, devicePixelRatio, new Date().toISOString()]'))
    check('its fonts loaded', js('return document.fonts.check("16px Graduate") && document.fonts.check("600 16px Inter")'))
    k = story(None, 'week'); check('week: days and the week before', k[1] == 'games' and 'change' in k and k[-1] == 'end', k)
    tap('#wr-close'); time.sleep(1); check('week: closing goes back to the names', js('return document.getElementById("wr-story").hidden && document.querySelectorAll(".wr-tile").length>1'))
    story('__league__', 'whole week'); tap('#wr-close'); time.sleep(1)
    # The month, by tapping its chip.
    js('const c=document.querySelector(".wr-chip[data-kind=month]"); c.id="probe-chip"; c.scrollIntoView({inline:"center",block:"center"})'); time.sleep(.5); tap('#probe-chip')
    wait('return document.getElementById("wr-hero").textContent==="Your November wrapped"')
    home('month', 'Your November wrapped', 'in November 2026')
    k = story(None, 'month'); check('month: the calendar', js('return document.querySelectorAll(\'.wr-card[data-key="games"] .wr-calendar li\').length') == 37, k)
    tap('#wr-close'); time.sleep(1)
    story('__league__', 'whole month')
    call('POST', S + '/back', {}); time.sleep(1.5); check('month: the back button closes the story', js('return document.getElementById("wr-story").hidden'))
    # The Leaderboard on a Monday.
    go(B + 'index.html'); ok = wait('return !document.getElementById("wrapped-recap").hidden', 40); check('Leaderboard: the link to last week shows', ok); time.sleep(1)
    r = js('const a=document.getElementById("wrapped-recap"); a.scrollIntoView({block:"center"}); const r=a.getBoundingClientRect(); return {l:r.left,r:r.right,h:r.height,w:innerWidth,over:a.scrollWidth-a.clientWidth,page:document.documentElement.scrollWidth-innerWidth,text:a.innerText}')
    check('Leaderboard: it fits', r['l'] >= 0 and r['r'] <= r['w'] and r['h'] >= 44 and r['over'] <= 1 and r['page'] <= 0, r); print('       ', json.dumps(r, ensure_ascii=False))
    time.sleep(.5); tap('#wrapped-recap'); check('Leaderboard: a tap opens the week', wait('return location.search.includes("week=2026-12-21") && document.querySelectorAll(".wr-tile").length>1', 30))
    # The Leagues page.
    go(B + 'leagues.html'); ok = wait('return !!document.getElementById("recaps-link").offsetParent', 40); check('Leagues: the newest recap button shows', ok)
    r = js('const a=document.getElementById("recaps-card"), b=document.getElementById("recaps-link"); b.scrollIntoView({block:"center"}); const r=a.getBoundingClientRect(), q=b.getBoundingClientRect(); return {l:r.left,r:r.right,w:innerWidth,over:a.scrollWidth-a.clientWidth,btn:q.height,page:document.documentElement.scrollWidth-innerWidth,text:a.innerText}')
    check('Leagues: it fits', r['l'] >= 0 and r['r'] <= r['w'] and r['over'] <= 1 and r['btn'] >= 40 and r['page'] <= 0, r); print('       ', json.dumps(r, ensure_ascii=False)[:500])
    check('no errors on the last page', not js('return window.__errors'), js('return window.__errors'))
except Exception as e:
    print('  STOPPED', repr(e)[:900]); fails.append('stopped')
    try: print('  at', js('return [location.href, document.body.innerText.slice(0,300), window.__errors]'))
    except Exception: pass
finally:
    try: call('DELETE', S)
    except Exception: pass
print(f'{NAME}: ' + ('ALL OK' if not fails else 'FAILED: ' + '; '.join(fails)))
sys.exit(1 if fails else 0)
