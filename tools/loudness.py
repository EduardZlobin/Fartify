#!/usr/bin/env python3
"""Измеряет громкость треков (LUFS) и пишет loudness.json для выравнивания громкости в плеере.
Уже измеренные пропускает, поэтому после первого раза считает только новые. Нужен ffmpeg."""
import importlib.util, json, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'loudness.json'

def measure(file):
    source = file if file.startswith('http') else ROOT / 'music' / file
    if not file.startswith('http') and not source.exists():
        source = f'https://fartify.vip/music/{file}'       # в Actions музыку из репозитория не скачиваем
    try:
        log = subprocess.run(['ffmpeg', '-hide_banner', '-nostdin', '-i', str(source), '-map', '0:a:0', '-af', 'ebur128', '-f', 'null', '-'],
                             capture_output=True, text=True, timeout=180).stderr
        value = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', log)[-1])
        return round(value, 1) if value > -60 else None
    except (IndexError, ValueError, subprocess.TimeoutExpired):
        print('Не измерено:', file, file=sys.stderr)
        return None

def main():
    known = json.loads(OUT.read_text()) if OUT.exists() else {}
    spec = importlib.util.spec_from_file_location('pages', ROOT / 'tools' / 'build-pages.py')
    pages = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pages)
    db = pages.database(sys.argv[1] if len(sys.argv) > 1 else None)
    files = {t['file'] for a in json.loads((ROOT / 'data.json').read_text()) for t in a['tracks']}
    files |= {t['file'] for r in db['releases'] for t in r['tracks']}
    files = {f for f in files if not f.startswith('http') or f.startswith('https://pzcxolhvwopllmeaxvtb.supabase.co/')}
    new = sorted(files - known.keys())
    with ThreadPoolExecutor(4) as pool:
        for file, value in zip(new, pool.map(measure, new)):
            if value is not None:
                known[file] = value
    OUT.write_text(json.dumps({f: known[f] for f in sorted(files & known.keys())}, indent=0) + '\n')
    print(f'Треков {len(files)}, новых {len(new)}, измерено всего {len(files & known.keys())}')

if __name__ == '__main__':
    main()
