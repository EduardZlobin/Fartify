#!/usr/bin/env python3
"""Уменьшенные копии обложек: photo/45.png -> photo/thumb/45.png.webp

Запуск из корня репозитория: pip install pillow && python3 tools/make-thumbs.py
Готовые копии пропускаются, если картинка не менялась. Если копии нет, сайт покажет полную картинку.
"""
from pathlib import Path
from PIL import Image, ImageOps

SIZE = 600
ROOT = Path(__file__).resolve().parent.parent / 'photo'
OUT = ROOT / 'thumb'
OUT.mkdir(exist_ok=True)

for src in sorted(ROOT.iterdir()):
    if src.suffix.lower() not in ('.png', '.jpg', '.jpeg'):
        continue
    dst = OUT / (src.name + '.webp')
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
        continue
    img = ImageOps.exif_transpose(Image.open(src))
    img = img.convert('RGBA' if 'A' in img.getbands() or 'transparency' in img.info else 'RGB')
    img.thumbnail((SIZE, SIZE), Image.LANCZOS)
    img.save(dst, 'WEBP', quality=82, method=6)
    print(f'{src.name}: {src.stat().st_size // 1024} КБ -> {dst.stat().st_size // 1024} КБ')
