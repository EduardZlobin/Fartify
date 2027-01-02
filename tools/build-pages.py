#!/usr/bin/env python3
"""Собирает страницы, по которым поисковики, ИИ и мессенджеры узнают о Fartify:
about.html, llms.txt, catalog.json, sitemap.xml, guess.html, chart.html, releases.html
и по странице на каждый релиз, исполнителя и трек (папки release, Artist, song).

Страницы релизов — это тот же index.html, но со своим заголовком, картинкой и текстом.
Запускает .github/workflows/update-pages.yml, вручную:  python3 tools/build-pages.py
--db файл.json     взять ответ базы из файла, если к ней нет доступа
--todo файл.json   записать, каких карточек не хватает (их рисует tools/build-cards.py)
"""
import argparse, datetime, hashlib, html, json, re, urllib.request
from collections import OrderedDict
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
SITE = 'https://fartify.vip'
MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()

SHORT = ('Fartify — бесплатный музыкальный сайт-стриминг с юмористической, пародийной и мемной музыкой. '
         'Здесь выходят собственные релизы авторов Fartify: песни-шутки, пародии, фонк и новогодние выпуски, в основном на русском и украинском.')
ENGLISH = ('Fartify (fartify.vip) is a free web music streaming site for humorous, parody and meme songs, mostly in Russian and Ukrainian. '
           'It hosts its own releases by Fartify artists and has a top-50 chart, playlists, karaoke-style synced lyrics and a "guess the song" game.')
NAMES = ('Песни на Fartify шуточные. Герои песен и события в них — часть юмора, это не факты о реальных людях. '
         'Некоторые имена исполнителей совпадают с именами известных людей: страницы на Fartify не являются их официальными страницами.')

LETTERS = dict(zip('абвгдеёжзийклмнопрстуфхцчшщъыьэюяіїєґ',
                   'a b v g d e e zh z i y k l m n o p r s t u f h c ch sh sch _ y _ e yu ya i yi ye g'.replace('_', '').split(' ')))


def slug(text):  # как pageSlug в js/utils.js
    text = ''.join(LETTERS.get(c, c) for c in str(text or '').lower())
    return re.sub(r'[^a-z0-9]+', '-', text).strip('-') or 'x'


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

    releases = get('releases?select=title,artist,release_date,cover_url,label,tracks(title,file_url,duration,track_number,feat_artists)&is_archived=eq.false')
    return {
        'releases': [{
            'title': r['title'], 'artist': r['artist'], 'date': r['release_date'], 'cover': r['cover_url'], 'label': r['label'],
            'tracks': [{'title': t['title'], 'file': t['file_url'], 'duration': t['duration'], 'feat': t['feat_artists']}
                       for t in sorted(r['tracks'], key=lambda t: t['track_number'] or 0)]
        } for r in releases],
        'plays': {p['file']: [p['total_seconds']] for p in get('track_plays?select=file,total_seconds')},
        'months': get('rpc/get_monthly_plays')
    }


def kind(n):  # как getAlbumType в js/utils.js
    return 'Сингл' if n == 1 else 'Макси-сингл' if n <= 3 else 'EP' if n <= 8 else 'Альбом'


def iso(date):
    y, m, d = (int(x) for x in date.split('-'))
    return f'{y:04}-{m:02}-{d:02}'


def human(date):
    y, m, d = (int(x) for x in date.split('-'))
    return f'{d} {MONTHS[m - 1]} {y}'


def moment(stamp):
    return f"{human(stamp[:10])}, {stamp[11:16]} по Киеву"


def month_name(m):
    names = 'январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь'.split()
    return f'{names[int(m[5:]) - 1]} {m[:4]}'


def number(n):
    return f'{n:,}'.replace(',', '\u00a0')


def plural(n, one, few, many):
    w = many if 11 <= n % 100 <= 14 else one if n % 10 == 1 else few if 2 <= n % 10 <= 4 else many
    return f'{number(n)} {w}'


def seconds(duration):
    parts = [int(x) for x in re.findall(r'\d+', duration or '')]
    return sum(x * 60 ** i for i, x in enumerate(reversed(parts)))


def build_catalog(db):
    feats, plays, covers = load('feats.json'), db['plays'], {c['file']: c['cover'] for c in load('track-covers.json')}
    avatars = {a['name']: a['avatar'] for a in load('artists.json')}
    source = [r for r in load('data.json') + db['releases'] if r['tracks'] and r.get('date')]

    # Адреса: правила те же, что в releaseSlug и trackSlug (js/utils.js)
    files = {}
    for r in source:
        for t in r['tracks']:
            files.setdefault(slug(t['title']), set()).add(t['file'])

    def track_url(t):
        s = slug(t['title'])
        return f'{SITE}/song/' + (s if len(files[s]) == 1 else s + '-' + slug(re.sub(r'\.[^.]+$', '', t['file'].split('/')[-1])))

    def release_url(r):
        s = slug(r['title'])
        twin = any(x['artist'] != r['artist'] and slug(x['title']) == s for x in source)
        return f'{SITE}/release/' + (s + '-' + slug(r['artist']) if twin else s)

    releases = []
    for r in source:
        tracks = []
        for t in r['tracks']:
            feat = [f for f in (t.get('feat') or feats.get(t['file']) or []) if f != r['artist']]
            tracks.append({'title': t['title'].strip(), 'feat': feat, 'duration': t.get('duration') or '',
                           'plays': int(plays.get(t['file'], [0])[0]), 'url': track_url(t), '_file': t['file']})
        total = sum(seconds(t['duration']) for t in tracks)
        releases.append({'title': r['title'].strip(), 'artist': r['artist'].strip(), 'type': kind(len(tracks)), 'date': iso(r['date']),
                         'duration': f'{total // 60}:{total % 60:02}', 'url': release_url(r), 'tracks': tracks,
                         '_cover': r.get('cover') or 'placeholder.jpg', '_label': (r.get('label') or '').strip()})
    releases.sort(key=lambda r: (r['date'], r['title']), reverse=True)

    unique = OrderedDict()  # один и тот же трек бывает и синглом, и в альбоме
    for r in reversed(releases):
        for t in r['tracks']:
            u = unique.setdefault(t['_file'], {'title': t['title'], 'artist': r['artist'], 'feat': t['feat'], 'release': r['title'], 'release_url': r['url'],
                                               'duration': t['duration'], 'date': r['date'], 'plays': t['plays'], 'url': t['url'], '_size': 999})
            # обложка: своя, а если нет — от самого маленького релиза, как getBestTrackCover в js/share.js
            if len(r['tracks']) <= u['_size']:
                u['_size'], u['_cover'] = len(r['tracks']), covers.get(t['_file']) or r['_cover']
    top = sorted(unique.values(), key=lambda t: -t['plays'])

    artists = OrderedDict()
    for r in releases:
        artists.setdefault(r['artist'], {'name': r['artist'], 'url': f"{SITE}/Artist/{slug(r['artist'])}"})
    for a in artists.values():
        own = [r for r in releases if r['artist'] == a['name']]
        mine = sorted({t['_file']: t for r in own for t in r['tracks']}.values(), key=lambda t: -t['plays'])
        a.update(releases=len(own), tracks=len(mine), plays=sum(t['plays'] for t in mine), top_tracks=[t['title'] for t in mine[:3]])
        a['_cover'] = avatars.get(a['name']) or own[0]['_cover']
    for r in releases:
        r['plays'] = sum(t['plays'] for t in {t['_file']: t for t in r['tracks']}.values())
    # Чарт за самый свежий месяц, как buildChart в js/playlists.js
    month, chart = None, []
    for m in sorted(db.get('months') or {}, reverse=True):
        chart = [{**t, 'plays': int(db['months'][m][f])} for f, t in unique.items() if db['months'][m].get(f)]
        if chart:
            month = m
            break
    chart = sorted(chart, key=lambda t: -t['plays'])[:50]
    return {'month': month, 'month_tracks': chart, 'releases': releases, 'artists': sorted(artists.values(), key=lambda a: -a['plays']), 'tracks': top, 'top_tracks': top[:50],
            'top_releases': sorted(releases, key=lambda r: -r['plays'])[:10], 'track_count': len(unique)}


def public(x):
    """Каталог без служебных полей."""
    if isinstance(x, dict):
        return {k: public(v) for k, v in x.items() if not k.startswith('_')}
    return [public(v) for v in x] if isinstance(x, list) else x


def credit(artist, feat):
    return artist + (' feat. ' + ', '.join(feat) if feat else '')


def facts(c):
    live = sum(1 for _ in load('live_text.json'))
    return [
        ('Слушать музыку', 'Все треки открыты бесплатно и без регистрации, прямо в браузере на компьютере и на телефоне.'),
        ('Смотреть чарт', 'Fartify топ-50 собирается из самых прослушиваемых треков месяца. Можно открыть прошлые месяцы и топ за всё время.'),
        ('Петь караоке', f'У многих песен есть текст, который подсвечивается по ходу музыки: больше {live // 10 * 10} треков.'),
        ('Собирать своё', 'Избранное, очередь, готовые плейлисты и рекомендации по тому, что ты слушаешь.'),
        ('Играть в угадайку', 'Нужно узнать песню по отрывку, который начинается с одной секунды. В игре 10 раундов.'),
        ('Войти через Discord', 'С аккаунтом появляется личный кабинет со статистикой. Исполнители загружают через сайт свои релизы.'),
    ]


def about(c, today):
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
    rows = lambda tracks: '\n'.join(f"<tr><td>{i}</td><td><a href=\"{t['url']}\">{e(t['title'])}</a><span>{e(credit(t['artist'], t['feat']))}</span></td><td>{number(t['plays'])}</td></tr>" for i, t in enumerate(tracks, 1))
    table = lambda tracks: f'''<table>
<thead><tr><th>№</th><th>Трек</th><th>Прослушивания</th></tr></thead>
<tbody>
{rows(tracks)}
</tbody>
</table>'''
    monthly = f"<h2>Чарт за {month_name(c['month'])}</h2>\n{table(c['month_tracks'])}\n\n" if c['month'] else ''
    best = '\n'.join(f"<li><a href=\"{e(r['url'])}\">{e(r['title'])}</a> — {e(r['artist'])}, {r['type'].lower() if r['type'] != 'EP' else 'EP'}, прослушиваний: {number(r['plays'])}</li>" for r in c['top_releases'])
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
<meta property="og:image" content="{SITE}/cards/home.jpg">
<meta name="twitter:card" content="summary_large_image">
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

{monthly}<h2>Топ-50 за всё время</h2>
{table(c['top_tracks'])}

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
<p>Данные на <time datetime="{today}">{moment(today)}</time>, обновляются сами несколько раз в день. Для программ и ИИ есть <a href="/llms.txt">краткое описание</a> и <a href="/catalog.json">каталог в JSON</a>.</p>
</footer>
</main>
</body>
</html>
'''


def llms(c, today):
    lines = ['# Fartify', '', f'> {SHORT}', '', ENGLISH, '',
             f"Адрес: {SITE}/. Данные на {moment(today)}, обновляются несколько раз в день. В каталоге релизов: {len(c['releases'])}, треков: {c['track_count']}, исполнителей: {len(c['artists'])}.", '',
             NAMES, '', '## Страницы', '',
             f'- [О проекте]({SITE}/about.html): полное описание, чарт, исполнители, все релизы с треками',
             f'- [Каталог в JSON]({SITE}/catalog.json): те же данные для программ',
             f'- [Главная]({SITE}/): сам плеер, работает на JavaScript', f'- [Все релизы]({SITE}/releases)', f'- [Чарт топ-50]({SITE}/chart)', f'- [Угадайка]({SITE}/guess): игра «угадай песню»', '',
             '## Возможности', ''] + [f'- {a}: {b}' for a, b in facts(c)]
    if c['month']:
        lines += ['', f"## Чарт за {month_name(c['month'])}", ''] + [f"{i}. [{t['title']}]({t['url']}) — {credit(t['artist'], t['feat'])} (прослушивания: {t['plays']})" for i, t in enumerate(c['month_tracks'], 1)]
    lines += ['', '## Топ-50 за всё время', ''] + [f"{i}. [{t['title']}]({t['url']}) — {credit(t['artist'], t['feat'])} (прослушивания: {t['plays']})" for i, t in enumerate(c['top_tracks'], 1)]
    lines += ['', '## Популярные релизы', ''] + [f"{i}. {r['title']} — {r['artist']} ({r['type']}, прослушивания: {r['plays']})" for i, r in enumerate(c['top_releases'], 1)]
    lines += ['', '## Исполнители', ''] + [f"- [{a['name']}]({a['url']}): релизов {a['releases']}, треков {a['tracks']}" for a in c['artists']]
    lines += ['', '## Все релизы, сначала новые', '']
    for r in c['releases']:
        lines.append(f"- [{r['title']}]({r['url']}) — {r['artist']}, {r['type']}, {r['date']}. Треки: " + '; '.join(t['title'] for t in r['tracks']))
    return '\n'.join(lines) + '\n'


# ---------- Карточки (картинки для поиска и мессенджеров) ----------
def cards(c):
    """Путь картинки → что на ней нарисовать (поля как в generateShareCard, js/share.js)."""
    out = {
        'home': {'type': 'playlist', 'label': 'МУЗЫКА', 'title': 'Fartify', 'artist': 'Песни, пародии и мемы бесплатно', 'cover': 'style:rays:0'},
        'releases': {'type': 'playlist', 'label': 'РЕЛИЗЫ', 'title': 'Все релизы', 'artist': 'Fartify', 'cover': 'style:print:0'},
        'guess': {'type': 'playlist', 'label': 'ИГРА', 'title': 'Угадайка', 'artist': 'Узнай песню по отрывку', 'cover': 'style:rays:3'},
        'chart': {'type': 'playlist', 'label': 'ЧАРТ', 'title': 'Fartify топ-50', 'artist': 'Самые популярные треки', 'cover': 'photo/chart.png'},
    }
    for r in c['releases']:
        n = len(r['tracks'])
        out[r['url'][len(SITE) + 1:]] = {'type': 'release', 'releaseType': r['type'], 'title': r['title'], 'artist': r['artist'], 'cover': r['_cover'],
                                         'metaTracks': plural(n, 'трек', 'трека', 'треков'), 'metaDuration': r['duration'], 'metaDate': r['date'], 'metaLabel': r['_label']}
    for a in c['artists']:
        out[a['url'][len(SITE) + 1:]] = {'type': 'artist', 'label': 'ИСПОЛНИТЕЛЬ', 'title': a['name'], 'artist': 'Слушай на Fartify', 'cover': a['_cover']}
    for t in c['tracks']:
        out[t['url'][len(SITE) + 1:]] = {'type': 'track', 'title': t['title'], 'artist': credit(t['artist'], t['feat']), 'cover': t['_cover'],
                                         'metaDuration': t['duration'], 'metaDate': t['date']}
    return out


CARD_VERSION = 1  # увеличить, если изменился рисунок карточки, тогда все перерисуются


def fingerprint(config):
    return hashlib.sha1(json.dumps([CARD_VERSION, config], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:8]


# ---------- Страницы на основе index.html ----------
def replace_block(text, name, body):
    start, end = text.index(f'<!-- {name}:'), text.index(f'<!-- /{name} -->')
    return text[:start] + body + text[end + len(f'<!-- /{name} -->'):]


def shell(index, path, title, description, image, text, ld, og='website'):
    e = html.escape
    url = f'{SITE}/{path}'
    head = f'''<title>{e(title)}</title>
    <meta name="description" content="{e(description)}">
    <meta name="robots" content="max-image-preview:large">
    <link rel="canonical" href="{url}">
    <meta property="og:type" content="{og}">
    <meta property="og:site_name" content="Fartify">
    <meta property="og:title" content="{e(title.replace(' | Fartify', ''))}">
    <meta property="og:description" content="{e(description)}">
    <meta property="og:url" content="{url}">
    <meta property="og:image" content="{e(image)}">
    <meta property="og:image:width" content="1080">
    <meta property="og:image:height" content="1350">
    <meta name="twitter:card" content="summary_large_image">
    <script type="application/ld+json">{json.dumps({'@context': 'https://schema.org', **ld}, ensure_ascii=False).replace('</', '<\\/')}</script>'''
    out = replace_block(index, 'seo', head)
    out = replace_block(out, 'seo-text', f'''<div id="seo-text">
        {text}
        <p><a href="/">Fartify</a>, <a href="/releases">Все релизы</a>, <a href="/chart">Топ-50 треков</a>, <a href="/guess">Угадайка</a>, <a href="/about.html">О проекте</a></p>
    </div>''')
    # страница лежит в папке, а пути в index.html — от корня сайта
    return out.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n    <base href="/">', 1)


def stamp_index():
    """Дописывает к адресам скриптов и стилей метку содержимого (?v=...).
    Без неё браузер и Cloudflare до четырёх часов отдают старые файлы, и сайт работает вперемешку."""
    f = ROOT / 'index.html'
    old = f.read_bytes().decode('utf-8')

    def mark(m):
        file = ROOT / m[2]
        return f'{m[1]}="{m[2]}?v={hashlib.sha1(file.read_bytes()).hexdigest()[:8]}"' if file.exists() else m[0]

    new = re.sub(r'(src|href)="((?:js|css)/[\w.-]+\.(?:js|css)|style\.css)(?:\?v=\w+)?"', mark, old)
    if new != old:
        f.write_bytes(new.encode('utf-8'))
    return new.replace('\r\n', '\n')


def pages(c, index, image):
    e = html.escape
    link = lambda x, name: f'<a href="{x["url"]}">{e(name)}</a>'
    out = {}

    def add(path, *args, **kw):
        out[path + '.html'] = shell(index, path, args[0], args[1], image(path), args[2], args[3], **kw)

    listing = ''.join(f"<li>{link(r, r['title'])} — {e(r['artist'])}, {r['type']}, {human(r['date'])}</li>" for r in c['releases'])
    add('releases', 'Все релизы | Fartify', f"Все релизы Fartify: альбомы, EP и синглы. Сейчас их {len(c['releases'])}, слушать можно бесплатно.",
        f'<h1>Все релизы на Fartify</h1><ul>{listing}</ul>', {'@type': 'CollectionPage', 'name': 'Все релизы на Fartify', 'url': f'{SITE}/releases'})
    items = lambda tracks: '<ol>' + ''.join(f"<li>{link(t, t['title'])} — {e(credit(t['artist'], t['feat']))}</li>" for t in tracks) + '</ol>'
    monthly = f"<h2>{month_name(c['month']).capitalize()}</h2>{items(c['month_tracks'])}" if c['month'] else ''
    add('chart', 'Топ-50 треков | Fartify', 'Чарт Fartify: самые популярные треки месяца и за всё время. Слушать онлайн бесплатно.',
        f"<h1>Fartify топ-50</h1>{monthly}<h2>За всё время</h2>{items(c['top_tracks'])}", {'@type': 'CollectionPage', 'name': 'Fartify топ-50', 'url': f'{SITE}/chart'})
    add('guess', 'Угадайка: угадай песню по отрывку | Fartify', 'Музыкальная игра Fartify: узнай песню по отрывку, который начинается с одной секунды. 10 раундов, бесплатно и без регистрации.',
        '<h1>Угадайка</h1><p>Музыкальная игра: слушаешь короткий отрывок и угадываешь песню. Каждая подсказка делает отрывок длиннее. В игре 10 раундов.</p>',
        {'@type': 'WebPage', 'name': 'Угадайка', 'url': f'{SITE}/guess'})

    group = lambda name: {'@type': 'MusicGroup', 'name': name, 'url': f'{SITE}/Artist/{slug(name)}'}
    iso_time = lambda d: f'PT{seconds(d) // 60}M{seconds(d) % 60}S'
    for r in c['releases']:
        path, n = r['url'][len(SITE) + 1:], len(r['tracks'])
        word = r['type'] if r['type'] == 'EP' else r['type'].lower()
        names = ', '.join(t['title'] for t in r['tracks'][:4]) + (' и другие' if n > 4 else '')
        tracks = ''.join(f"<li>{link(t, t['title'])}{e(' feat. ' + ', '.join(t['feat'])) if t['feat'] else ''} {t['duration']}</li>" for t in r['tracks'])
        add(path, f"{r['title']} — {r['artist']} | Fartify", f"{r['artist']}, {word}, {human(r['date'])}. {plural(n, 'трек', 'трека', 'треков')}, {r['duration']}: {names}. Слушать онлайн на Fartify.",
            f"<h1>{e(r['title'])}</h1><p><a href=\"/Artist/{slug(r['artist'])}\">{e(r['artist'])}</a>, {word}, {human(r['date'])}, {plural(n, 'трек', 'трека', 'треков')}, {r['duration']}</p>"
            f"<img src=\"{e(image(path))}\" alt=\"{e(r['title'])}, {e(r['artist'])}\" width=\"540\" height=\"675\"><ol>{tracks}</ol>",
            {'@type': 'MusicAlbum', 'name': r['title'], 'url': r['url'], 'image': image(path), 'datePublished': r['date'], 'numTracks': n, 'byArtist': group(r['artist']),
             'track': [{'@type': 'MusicRecording', 'name': t['title'], 'url': t['url'], **({'duration': iso_time(t['duration'])} if t['duration'] else {})} for t in r['tracks']]}, og='music.album')
    for a in c['artists']:
        path = a['url'][len(SITE) + 1:]
        own = ''.join(f"<li>{link(r, r['title'])}, {r['type']}, {human(r['date'])}</li>" for r in c['releases'] if r['artist'] == a['name'])
        add(path, f"{a['name']}: треки и релизы | Fartify", f"{a['name']} на Fartify: {plural(a['releases'], 'релиз', 'релиза', 'релизов')}, {plural(a['tracks'], 'трек', 'трека', 'треков')}. Слушать онлайн бесплатно.",
            f"<h1>{e(a['name'])}</h1><img src=\"{e(image(path))}\" alt=\"{e(a['name'])}\" width=\"540\" height=\"675\"><ul>{own}</ul>",
            {**group(a['name']), 'image': image(path)}, og='profile')
    for t in c['tracks']:
        path = t['url'][len(SITE) + 1:]
        add(path, f"{t['title']} — {t['artist']} | Fartify", f"{credit(t['artist'], t['feat'])}, релиз «{t['release']}»{', ' + t['duration'] if t['duration'] else ''}. Слушать онлайн на Fartify.",
            f"<h1>{e(t['title'])}</h1><p>{e(credit(t['artist'], t['feat']))}, релиз <a href=\"{t['release_url']}\">{e(t['release'])}</a>, {human(t['date'])} {t['duration']}</p>"
            f"<img src=\"{e(image(path))}\" alt=\"{e(t['title'])}, {e(t['artist'])}\" width=\"540\" height=\"675\">",
            {'@type': 'MusicRecording', 'name': t['title'], 'url': t['url'], 'image': image(path), 'byArtist': group(t['artist']),
             'inAlbum': {'@type': 'MusicAlbum', 'name': t['release'], 'url': t['release_url']}, **({'duration': iso_time(t['duration'])} if t['duration'] else {})}, og='music.song')
    return out


def sitemap(c, today, image):
    rows = [('', today, 'home'), ('about.html', today, None), ('releases', c['releases'][0]['date'], 'releases'), ('chart', today, 'chart'), ('guess', None, 'guess')]
    rows += [(r['url'][len(SITE) + 1:], r['date'], r['url'][len(SITE) + 1:]) for r in c['releases']]
    rows += [(a['url'][len(SITE) + 1:], None, a['url'][len(SITE) + 1:]) for a in c['artists']]
    rows += [(t['url'][len(SITE) + 1:], t['date'], t['url'][len(SITE) + 1:]) for t in c['tracks']]
    line = lambda p, d, i: (f'  <url><loc>{SITE}/{p}</loc>' + (f'<lastmod>{d[:10]}</lastmod>' if d else '')
                            + (f'<image:image><image:loc>{html.escape(image(i))}</image:loc></image:image>' if i else '') + '</url>\n')
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" '
            'xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' + ''.join(line(*r) for r in rows) + '</urlset>\n')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--db')
    ap.add_argument('--todo')
    args = ap.parse_args()
    c = build_catalog(database(args.db))

    # Если ничего не изменилось, оставляем прежнее время, чтобы не было пустых обновлений
    data = {'name': 'Fartify', 'url': SITE + '/', 'description': SHORT, 'notice': NAMES, 'track_count': c['track_count'],
            'artists': c['artists'], 'month_chart': {'month': c['month'], 'tracks': c['month_tracks']},
            'top_tracks': c['top_tracks'], 'releases': c['releases']}
    data = public(data)
    try:
        old = load('catalog.json')
        now = old.pop('updated')
        fresh = old == data
    except (FileNotFoundError, KeyError):
        fresh = False
    if not fresh:
        now = datetime.datetime.now(ZoneInfo('Europe/Kyiv')).isoformat(timespec='minutes')

    ready_file = ROOT / 'cards/ready.json'  # какие карточки уже нарисованы и по каким данным
    ready = json.loads(ready_file.read_text('utf-8')) if ready_file.exists() else {}
    wanted = cards(c)
    todo = {p: {'config': v, 'mark': fingerprint(v)} for p, v in wanted.items() if ready.get(p) != fingerprint(v)}
    if args.todo:
        Path(args.todo).write_text(json.dumps(todo, ensure_ascii=False), 'utf-8')

    def image(path):  # метка в адресе меняется вместе с картинкой, иначе мессенджеры покажут старую
        if path in ready:
            return f'{SITE}/cards/{path}.jpg?v={ready[path]}'
        cover = wanted[path]['cover']
        return cover if cover.startswith('http') else f'{SITE}/cards/home.jpg' if cover.startswith('style:') else f"{SITE}/{cover if cover.startswith('photo/') else 'photo/' + cover}"

    index = stamp_index()
    files = pages(c, index, image)
    files.update({'about.html': about(c, now), 'llms.txt': llms(c, now), 'sitemap.xml': sitemap(c, now, image),
                  'catalog.json': json.dumps({**data, 'updated': now}, ensure_ascii=False, indent=1) + '\n'})
    changed = 0
    for name, text in files.items():
        f = ROOT / name
        if not f.exists() or f.read_text('utf-8') != text:
            f.parent.mkdir(exist_ok=True)
            f.write_text(text, 'utf-8')
            changed += 1
    for folder in ('release', 'Artist', 'song'):  # страницы того, чего больше нет
        for f in (ROOT / folder).glob('*.html'):
            if f'{folder}/{f.name}' not in files:
                f.unlink()
                (ROOT / 'cards' / folder / f'{f.stem}.jpg').unlink(missing_ok=True)
                changed += 1
    print(f"Релизов {len(c['releases'])}, треков {c['track_count']}, исполнителей {len(c['artists'])}. Обновлено файлов: {changed}. Не хватает карточек: {len(todo)}")


if __name__ == '__main__':
    main()
