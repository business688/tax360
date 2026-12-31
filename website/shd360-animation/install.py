#!/usr/bin/env python3
"""Adds the SHD360 animation to the site's index.html. Usage: python3 install.py /path/to/site-folder
Copies two files, edits index.html once, and keeps a backup beside it. Stops without changes if the page is not as expected."""
import re, shutil, sys, time, pathlib
here = pathlib.Path(__file__).resolve().parent
site = pathlib.Path(sys.argv[1]); page = site / 'index.html'
s = page.read_text(encoding='utf-8')
if 'shd360-orbit.html' in s: sys.exit('Already installed; nothing changed.')
frame = lambda q, h, t: f'<iframe class="shd360-frame" src="/shd360-orbit.html{q}" title="{t}" loading="lazy" style="display:block;width:100%;height:{h}px;border:0"></iframe>'
# 1. SHD360 section: replace the flat wheel, keep the product descriptions
wheel = re.compile(r'<div class="orbit-wrap reveal">\s*<div class="orbit">.*?(?=<div class="orbit-legend">)', re.S)
# 2. home page: loop in its own band below the hero
roi = '<!-- roi / best-performing asset class -->'
if len(wheel.findall(s)) != 1 or s.count(roi) != 1 or s.count('</head>') != 1:
    sys.exit('index.html does not match the version this was built for; nothing changed.')
s = wheel.sub(lambda m: frame('', 760, 'SHD360 product cycle, interactive') + '\n    <div class="orbit-wrap orbit-wrap3 reveal">\n      ', s)
s = s.replace(roi, '<!-- SHD360 loop -->\n<section class="on-dark" id="shd360loop" data-view="home" style="padding:0">\n  ' + frame('?mode=loop', 800, 'SHD360 product cycle animation') + '\n</section>\n\n' + roi)
s = s.replace('</head>', '<style>.orbit-wrap3{grid-template-columns:1fr;margin-top:36px}.orbit-wrap3 .orbit-legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:26px 36px}</style>\n</head>')
bak = page.with_name('index.html.bak-orbit-' + time.strftime('%Y%m%d%H%M%S')); shutil.copy2(page, bak)
for f in ('shd360-orbit.html', 'shd360-three.min.js'): shutil.copy2(here / f, site / f)
page.write_text(s, encoding='utf-8'); print('Installed. Backup:', bak)
