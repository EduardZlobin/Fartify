#!/usr/bin/env python3
"""Собирает страницы, по которым поисковики и ИИ узнают о Fartify:
about.html, llms.txt, catalog.json, sitemap.xml.

Запуск из корня сайта:  python3 tools/build-about.py
Запускать после новых релизов: данные берутся из data.json и из базы.
--db файл.json — взять ответ базы из файла, если к ней нет доступа.
"""
import argparse, datetime, html, json, re, urllib.parse, urllib.request
from collections import OrderedDict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = 'https://fartify.vip'
MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()

SHORT = ('Fartify — бесплатный музыкальный сайт-стриминг с юмористической, пародийной и мемной музыкой. '
         'Здесь выходят собственные релизы авторов Fartify: песни-шутки, пародии, фонк и новогодние выпуски, в основном на русском и украинском.')
ENGLISH = ('Fartify (fartify.vip) is a free web music streaming site for humorous, parody and meme songs, mostly in Russian and Ukrainian. '
           'It hosts its own releases by Fartify artists and has a top-50 chart, playlists, karaoke-style synced lyrics and a "guess the song" game.')
NAMES = ('Песни на Fartify шуточные. Герои песен и события в них — часть юмора, это не факты о реальных людях. '
         'Некоторые имена исполнителей совпадают с именами известных людей: страницы на Fartify не являются их официальными страницами.')
COUNTER = ('Число прослушиваний на Fartify — это сумма секунд, которые вошедшие в аккаунт слушатели провели за треком, '
           'а не количество запусков. Поэтому сравнивать его с цифрами других сервисов нельзя.')


def load(name):
    return json.loads((ROOT / name).read_text('utf-8'))


def database(path):
    if path:
        return json.loads(Path(path).read_text('utf-8'))
    code = (ROOT / 'js/supabase.js').read_text('utf-8')
    url = re.search(r"SUPABASE_URL = '([^']+)'", code)[1]
    key = re.search(r"SUPABASE_ANON_KEY = '([^']+)'", code)[1]  # открытый ключ, он и так есть на сайте

    def get(query):
        req = urllib.request.Request(f'{url}/rest/v1/{query}', headers={'apikey': key})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)

    releases = get('releases?select=title,artist,release_date,tracks(title,file_url,duration,track_number,feat_artists)&is_archived=eq.false')
    return {
        'releases': [{
            'title': r['title'], 'artist': r['artist'], 'date': r['release_date'],
            'tracks': [{'title': t['title'], 'file': t['file_url'], 'duration': t['duration'], 'feat': t['feat_artists']}
                       for t in sorted(r['tracks'], key=lambda t: t['track_number'] or 0)]
        } for r in releases],
        'plays': {p['file']: [p['total_seconds'], p['unique_plays']] for p in get('track_plays?select=file,total_seconds,unique_plays')}
    }


def kind(n):  # как getAlbumType в js/utils.js
    return 'Сингл' if n == 1 else 'Макси-сингл' if n <= 3 else 'EP' if n <= 8 else 'Альбом'


def iso(date):
    y, m, d = (int(x) for x in date.split('-'))
    return f'{y:04}-{m:02}-{d:02}'


def human(date):
    y, m, d = (int(x) for x in date.split('-'))
    return f'{d} {MONTHS[m - 1]} {y}'


def number(n):
    return f'{n:,}'.replace(',', '\u00a0')


def plural(n, one, few, many):
    w = many if 11 <= n % 100 <= 14 else one if n % 10 == 1 else few if 2 <= n % 10 <= 4 else many
    return f'{number(n)} {w}'


def build_catalog(db):
    feats, plays = load('feats.json'), db['plays']
    releases = []
    for r in load('data.json') + db['releases']:
        tracks = []
        for t in r['tracks'] or []:
            feat = [f for f in (t.get('feat') or feats.get(t['file']) or []) if f != r['artist']]
            tracks.append({'title': t['title'].strip(), 'feat': feat, 'duration': t.get('duration') or '',
                           'counter': int(plays.get(t['file'], [0])[0]), '_file': t['file']})
        if not tracks or not r.get('date'):
            continue
        releases.append({'title': r['title'].strip(), 'artist': r['artist'].strip(), 'type': kind(len(tracks)), 'date': iso(r['date']),
                         'url': f"{SITE}/release/{urllib.parse.quote(r['title'], safe='')}", 'tracks': tracks})
    releases.sort(key=lambda r: (r['date'], r['title']), reverse=True)

    unique = OrderedDict()  # один и тот же трек бывает и синглом, и в альбоме
    for r in reversed(releases):
        for t in r['tracks']:
            unique.setdefault(t['_file'], {'title': t['title'], 'artist': r['artist'], 'feat': t['feat'], 'release': r['title'],
                                           'duration': t['duration'], 'counter': t['counter']})
    top = sorted(unique.values(), key=lambda t: -t['counter'])

    artists = OrderedDict()
    for f, t in unique.items():
        a = artists.setdefault(t['artist'], {'name': t['artist'], 'url': f"{SITE}/Artist/{urllib.parse.quote(t['artist'], safe='')}", 'tracks': 0, 'counter': 0})
        a['tracks'] += 1
        a['counter'] += t['counter']
    for a in artists.values():
        a['releases'] = sum(r['artist'] == a['name'] for r in releases)
        a['top_tracks'] = [t['title'] for t in top if t['artist'] == a['name']][:3]
    for r in releases:
        r['counter'] = sum(t['counter'] for t in {t['_file']: t for t in r['tracks']}.values())
        for t in r['tracks']:
            del t['_file']
    return {'releases': releases, 'artists': sorted(artists.values(), key=lambda a: -a['counter']), 'top_tracks': top[:50],
            'top_releases': sorted(releases, key=lambda r: -r['counter'])[:10], 'track_count': len(unique)}


def credit(artist, feat):
    return artist + (' feat. ' + ', '.join(feat) if feat else '')


def facts(c):
    live = sum(1 for _ in load('live_text.json'))
    return [
        ('Слушать музыку', 'Все треки открыты бесплатно и без регистрации, прямо в браузере на компьютере и на телефоне.'),
        ('Смотреть чарт', 'Fartify топ-50 собирается из самых прослушиваемых треков.'),
        ('Петь караоке', f'У многих песен есть текст, который подсвечивается по ходу музыки: больше {live // 10 * 10} треков.'),
        ('Собирать своё', 'Избранное, очередь, готовые плейлисты и рекомендации по тому, что ты слушаешь.'),
        ('Играть в угадайку', 'Нужно узнать песню по отрывку, который начинается с одной секунды. В игре 10 раундов.'),
        ('Войти через Discord', 'С аккаунтом появляется личный кабинет со статистикой. Исполнители загружают через сайт свои релизы.'),
    ]


def page(c, today):
    e = html.escape
    n_rel, n_tr, n_ar = len(c['releases']), c['track_count'], len(c['artists'])
    totals = f"{plural(n_rel, 'релиз', 'релиза', 'релизов')}, {plural(n_tr, 'трек', 'трека', 'треков')}, {plural(n_ar, 'исполнитель', 'исполнителя', 'исполнителей')}"
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'WebSite', '@id': SITE + '/#site', 'name': 'Fartify', 'alternateName': ['Фартифай', 'fartify.vip'], 'url': SITE + '/', 'description': SHORT, 'inLanguage': 'ru'},
        {'@type': 'AboutPage', 'name': 'Что такое Fartify', 'url': SITE + '/about.html', 'about': {'@id': SITE + '/#site'}, 'dateModified': today, 'inLanguage': 'ru'},
        {'@type': 'ItemList', 'name': 'Релизы на Fartify', 'numberOfItems': n_rel, 'itemListElement': [
            {'@type': 'ListItem', 'position': i, 'item': {'@type': 'MusicAlbum', 'name': r['title'], 'url': r['url'], 'datePublished': r['date'],
             'numTracks': len(r['tracks']), 'byArtist': {'@type': 'MusicGroup', 'name': r['artist']}}} for i, r in enumerate(c['releases'], 1)]},
    ]}
    top = '\n'.join(f"<tr><td>{i}</td><td><b>{e(t['title'])}</b><span>{e(credit(t['artist'], t['feat']))}</span></td><td>{number(t['counter'])}</td></tr>" for i, t in enumerate(c['top_tracks'], 1))
    best = '\n'.join(f"<li><a href=\"{e(r['url'])}\">{e(r['title'])}</a> — {e(r['artist'])}, {r['type'].lower() if r['type'] != 'EP' else 'EP'}, прослушиваний: {number(r['counter'])}</li>" for r in c['top_releases'])
    artists = '\n'.join(f"<li><a href=\"{e(a['url'])}\">{e(a['name'])}</a>: {plural(a['releases'], 'релиз', 'релиза', 'релизов')}, {plural(a['tracks'], 'трек', 'трека', 'треков')}. Популярное: {e(', '.join(a['top_tracks']))}.</li>" for a in c['artists'])
    releases = '\n'.join(
        f"<article><h3><a href=\"{e(r['url'])}\">{e(r['title'])}</a></h3><p>{e(r['artist'])}, {r['type'] if r['type'] == 'EP' else r['type'].lower()}, <time datetime=\"{r['date']}\">{human(r['date'])}</time></p><ol>"
        + ''.join(f"<li>{e(t['title'])}{e(' feat. ' + ', '.join(t['feat'])) if t['feat'] else ''}{' <span>' + e(t['duration']) + '</span>' if t['duration'] else ''}</li>" for t in r['tracks'])
        + '</ol></article>' for r in c['releases'])
    can = '\n'.join(f'<dt>{e(a)}</dt><dd>{e(b)}</dd>' for a, b in facts(c))
    return f'''<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Что такое Fartify: музыка, исполнители, релизы и топ треков</title>
<meta name="description" content="{e(SHORT)}">
<link rel="canonical" href="{SITE}/about.html">
<link rel="icon" href="/favicon.ico">
<link rel="alternate" type="application/json" href="/catalog.json" title="Каталог Fartify">
<meta name="theme-color" content="#090b10">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Fartify">
<meta property="og:title" content="Что такое Fartify">
<meta property="og:description" content="{e(SHORT)}">
<meta property="og:url" content="{SITE}/about.html">
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False).replace('</', '<\\/')}</script>
<style>
@font-face {{ font-family: "Dela Gothic One"; src: url("/fonts/dela-gothic-one-cyrillic-400-normal.woff2") format("woff2"); font-display: swap; unicode-range: U+0301, U+0400-045F, U+0490-0491, U+2116; }}
@font-face {{ font-family: "Dela Gothic One"; src: url("/fonts/dela-gothic-one-latin-400-normal.woff2") format("woff2"); font-display: swap; unicode-range: U+0000-00FF, U+2000-206F; }}
@font-face {{ font-family: "Golos Text"; src: url("/fonts/golos-text-cyrillic-wght-normal.woff2") format("woff2"); font-weight: 400 900; font-display: swap; unicode-range: U+0301, U+0400-045F, U+0490-0491, U+2116; }}
@font-face {{ font-family: "Golos Text"; src: url("/fonts/golos-text-latin-wght-normal.woff2") format("woff2"); font-weight: 400 900; font-display: swap; unicode-range: U+0000-00FF, U+2000-206F; }}
:root {{ color-scheme: dark; --bg: #090b10; --line: #28304a; --text: #e9eef7; --dim: #a0abbf; --ice: #9dbcff; }}
* {{ box-sizing: border-box; }}
body {{ margin: 0; background: var(--bg); color: var(--text); font: 17px/1.6 "Golos Text", system-ui, sans-serif; overflow-wrap: anywhere; }}
main {{ max-width: 720px; margin: 0 auto; padding: 28px 20px 80px; }}
h1, h2 {{ font-family: "Dela Gothic One", system-ui, sans-serif; font-weight: 400; line-height: 1.15; text-wrap: balance; }}
h1 {{ margin: 28px 0 18px; font-size: clamp(32px, 8vw, 52px); }}
h2 {{ margin: 60px 0 14px; font-size: 26px; }}
h3 {{ margin: 0; font-size: 18px; line-height: 1.3; }}
a {{ color: var(--ice); text-underline-offset: 3px; }}
.back {{ display: inline-block; padding: 8px 0; }}
.lead {{ font-size: 20px; line-height: 1.5; }}
.note, article p, td span, li span, footer {{ color: var(--dim); font-size: 15px; }}
dt {{ margin-top: 16px; font-weight: 700; }}
dd {{ margin: 0; color: var(--dim); }}
table {{ width: 100%; border-collapse: collapse; }}
th {{ text-align: left; font-size: 14px; font-weight: 400; color: var(--dim); }}
th, td {{ padding: 9px 12px 9px 0; border-bottom: 1px solid var(--line); vertical-align: top; }}
td:first-child {{ width: 40px; color: var(--dim); }}
td:last-child, th:last-child {{ padding-right: 0; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }}
td span {{ display: block; }}
article {{ padding: 20px 0; border-bottom: 1px solid var(--line); }}
article p {{ margin: 2px 0 8px; }}
ol, ul {{ margin: 0; padding-left: 26px; }}
ul li {{ margin-bottom: 8px; }}
footer {{ margin-top: 60px; }}
</style>
</head>
<body>
<main>
<a class="back" href="/">Открыть Fartify</a>
<h1>Что такое Fartify</h1>
<p class="lead">{e(SHORT)}</p>
<p>Адрес сайта: <a href="{SITE}/">fartify.vip</a>. По-русски название пишут «Фартифай». Сейчас в каталоге {totals}.</p>

<h2>Что можно делать на Fartify</h2>
<dl>
{can}
</dl>

<h2>Какая тут музыка</h2>
<p>{e(NAMES)}</p>

<h2>Топ-50 треков</h2>
<p class="note">{e(COUNTER)}</p>
<table>
<thead><tr><th>№</th><th>Трек</th><th>Прослушивания</th></tr></thead>
<tbody>
{top}
</tbody>
</table>

<h2>Популярные релизы</h2>
<ol>
{best}
</ol>

<h2>Исполнители</h2>
<ul>
{artists}
</ul>

<h2>Все релизы и треки</h2>
{releases}

<h2 lang="en">In English</h2>
<p lang="en">{e(ENGLISH)}</p>

<footer>
<p>Данные на <time datetime="{today}">{human(today)}</time>. Для программ и ИИ есть <a href="/llms.txt">краткое описание</a> и <a href="/catalog.json">каталог в JSON</a>.</p>
</footer>
</main>
</body>
</html>
'''


def llms(c, today):
    lines = ['# Fartify', '', f'> {SHORT}', '', ENGLISH, '',
             f"Адрес: {SITE}/. Данные на {human(today)}. В каталоге релизов: {len(c['releases'])}, треков: {c['track_count']}, исполнителей: {len(c['artists'])}.", '',
             NAMES, '', COUNTER, '', '## Страницы', '',
             f'- [О проекте]({SITE}/about.html): полное описание, чарт, исполнители, все релизы с треками',
             f'- [Каталог в JSON]({SITE}/catalog.json): те же данные для программ',
             f'- [Главная]({SITE}/): сам плеер, работает на JavaScript', f'- [Чарт топ-50]({SITE}/chart)', f'- [Угадайка]({SITE}/guess): игра «угадай песню»', '',
             '## Возможности', ''] + [f'- {a}: {b}' for a, b in facts(c)]
    lines += ['', '## Топ-50 треков', ''] + [f"{i}. {t['title']} — {credit(t['artist'], t['feat'])} (прослушивания: {t['counter']})" for i, t in enumerate(c['top_tracks'], 1)]
    lines += ['', '## Популярные релизы', ''] + [f"{i}. {r['title']} — {r['artist']} ({r['type']}, прослушивания: {r['counter']})" for i, r in enumerate(c['top_releases'], 1)]
    lines += ['', '## Исполнители', ''] + [f"- [{a['name']}]({a['url']}): релизов {a['releases']}, треков {a['tracks']}" for a in c['artists']]
    lines += ['', '## Все релизы, сначала новые', '']
    for r in c['releases']:
        lines.append(f"- [{r['title']}]({r['url']}) — {r['artist']}, {r['type']}, {r['date']}. Треки: " + '; '.join(t['title'] for t in r['tracks']))
    return '\n'.join(lines) + '\n'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db')
    c = build_catalog(database(ap.parse_args().db))
    today = datetime.date.today().isoformat()
    write = lambda name, text: (ROOT / name).write_text(text, 'utf-8')
    write('about.html', page(c, today))
    write('llms.txt', llms(c, today))
    write('catalog.json', json.dumps({'name': 'Fartify', 'url': SITE + '/', 'description': SHORT, 'notice': NAMES, 'counter_meaning': COUNTER, 'updated': today,
                                      'track_count': c['track_count'], 'artists': c['artists'], 'top_tracks': c['top_tracks'], 'releases': c['releases']}, ensure_ascii=False, indent=1) + '\n')
    write('sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
          + ''.join(f'  <url><loc>{SITE}/{p}</loc><lastmod>{today}</lastmod></url>\n' for p in ('', 'about.html')) + '</urlset>\n')
    print(f"Готово: релизов {len(c['releases'])}, треков {c['track_count']}, исполнителей {len(c['artists'])}")


if __name__ == '__main__':
    main()
