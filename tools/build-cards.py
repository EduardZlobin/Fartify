#!/usr/bin/env python3
"""Рисует карточки из «Поделиться» для поиска и мессенджеров.

Открывает сайт в невидимом браузере и просит его же код (generateShareCard) нарисовать
картинки из списка, который сделал tools/build-pages.py --todo.
Нужен Playwright:  pip install playwright && playwright install chromium
Запуск:  python3 tools/build-cards.py todo.json
"""
import base64, functools, http.server, json, sys, threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DRAW = '''async (config) => {
    if (config.cover.startsWith('style:')) config.cover = await getPlaylistCoverUrl({ title: config.title, cover: config.cover, tracks: [] });
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = resolveFullCoverUrl(config.cover);
    await img.decode(); // обложка не открылась — карточку не рисуем
    const { dataUrl } = await window.fartifyShare.card(config);
    const png = new Image();
    png.src = dataUrl;
    await png.decode();
    const canvas = document.createElement('canvas');
    canvas.width = png.width;
    canvas.height = png.height;
    canvas.getContext('2d').drawImage(png, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.86).split(',')[1];
}'''


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    todo = json.loads(Path(sys.argv[1]).read_text('utf-8'))
    ready_file = ROOT / 'cards/ready.json'
    ready = json.loads(ready_file.read_text('utf-8')) if ready_file.exists() else {}
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    failed = []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(f'http://127.0.0.1:{server.server_port}/', wait_until='domcontentloaded')
        page.wait_for_function('!!(window.fartifyShare && window.fartifyShare.card)')
        for path, item in todo.items():
            try:
                data = base64.b64decode(page.evaluate(DRAW, item['config']))
            except Exception as error:
                failed.append(f'{path}: {str(error).splitlines()[0]}')
                continue
            f = ROOT / 'cards' / f'{path}.jpg'
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(data)
            ready[path] = item['mark']
        browser.close()
    ready_file.parent.mkdir(exist_ok=True)
    ready_file.write_text(json.dumps(dict(sorted(ready.items())), ensure_ascii=False, indent=0) + '\n', 'utf-8')
    print(f'Нарисовано: {len(todo) - len(failed)}, не вышло: {len(failed)}')
    print('\n'.join(failed[:20]))


if __name__ == '__main__':
    main()
