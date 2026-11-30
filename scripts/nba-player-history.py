"""Verified prior-competition statistics for players lacking recent NBA samples.

Display evidence only. This file never writes the NBA strength snapshot, minutes,
rating, availability, coverage gates or calibrated model. Competition and season
stay separate, including G League Showcase and regular season statistics.
"""
import argparse
import hashlib
import importlib.util
import json
import math
import re
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('identities', ROOT / 'scripts/nba-player-identities.py')
identity = importlib.util.module_from_spec(spec)
spec.loader.exec_module(identity)
PHASES = {'SeasonTotalsRegularSeason': '例行賽', 'SeasonTotalsPostSeason': '季後賽',
          'SeasonTotalsShowcaseSeason': '開季盃'}
EURO_URL = 'https://www.nba.com/mavs/news/mavericks-acquire-santi-aldama-tarik-biberovic-and-marcus-sasser'


def normal(value):
    return re.sub('[^a-z0-9]', '', unicodedata.normalize('NFKD', value).lower())


def number(value, nullable=False):
    if value in (None, '', '-', '--') and nullable:
        return None
    if isinstance(value, bool):
        raise ValueError('Boolean statistic')
    n = float(value)
    if not math.isfinite(n) or n < 0:
        raise ValueError('Invalid statistic')
    return int(n) if n.is_integer() else n


def season(value, now):
    if not isinstance(value, str) or not re.fullmatch(r'20\d\d-\d\d', value):
        raise ValueError('Invalid season')
    year = int(value[:4])
    if int(value[-2:]) != (year + 1) % 100 or year > now.year or (year == now.year and now.month < 7):
        raise ValueError('Future or inconsistent season')
    return value


def stat_row(league, phase, year, team, games, points, rebounds, assists, minutes, now):
    row = dict(league=league, phase=phase, season=season(year, now), team=team,
               games=number(games), points=number(points), rebounds=number(rebounds),
               assists=number(assists), minutes=number(minutes, True))
    if (not team or row['games'] <= 0 or row['games'] != int(row['games']) or row['games'] > 150
            or row['points'] > 100 or row['rebounds'] > 60 or row['assists'] > 40
            or row['minutes'] is not None and not 0 < row['minutes'] < 70):
        raise ValueError('Implausible season statistics')
    return row


def parse_gleague(data, nba_id, person, now):
    if data.get('page', {}).get('props', {}).get('site') != 'gleague':
        raise ValueError('Wrong G League page')
    info_set = next(s for s in data['stats']['resultSets'] if s['name'] == 'CommonPlayerInfo')
    if len(info_set['rowSet']) != 1:
        raise ValueError('Ambiguous G League identity')
    info = dict(zip(info_set['headers'], info_set['rowSet'][0]))
    if (str(info['PERSON_ID']) != nba_id or normal(info['DISPLAY_FIRST_LAST']) != normal(person['name'])
            or person.get('birthDate') != str(info['BIRTHDATE'])[:10]):
        raise ValueError('G League identity discrepancy')
    params = data['careerStats']['parameters']
    if str(params['PlayerID']) != nba_id or str(params['LeagueID']) != '20' or params['PerMode'] != 'PerGame':
        raise ValueError('Wrong G League statistics scope')
    rows = []
    for result in data['careerStats']['resultSets']:
        if result['name'] not in PHASES:
            continue
        values = [dict(zip(result['headers'], v)) for v in result['rowSet']]
        for v in values:
            if str(v['PLAYER_ID']) != nba_id or str(v['LEAGUE_ID']) != '20':
                raise ValueError('Wrong player or league in season row')
        for year in sorted({v['SEASON_ID'] for v in values}, reverse=True)[:2]:
            selected = [v for v in values if v['SEASON_ID'] == year and number(v['GP']) > 0]
            totals = [v for v in selected if v['TEAM_ID'] == 0 and v['TEAM_ABBREVIATION'] == 'TOT']
            if len(totals) > 1 or len(selected) > 1 and len(totals) != 1:
                raise ValueError('Missing or duplicate multi-team total')
            for v in totals or selected:
                rows.append(stat_row('NBA G League 發展聯盟', PHASES[result['name']], year,
                    '多隊合計' if v['TEAM_ID'] == 0 else v['TEAM_ABBREVIATION'],
                    v['GP'], v['PTS'], v['REB'], v['AST'], v['MIN'], now))
    return rows


def parse_espn(bio, stats, source_id, person, league, now, dob_format='%d/%m/%Y'):
    athlete = bio['athlete']
    league_id = '46' if league == 'nba' else '41'
    birthday = datetime.strptime(athlete['displayDOB'], dob_format).date().isoformat()
    if (str(athlete['id']) != source_id or athlete['uid'] != f's:40~l:{league_id}~a:{source_id}'
            or normal(athlete['displayName']) != normal(person['name']) or birthday != person.get('birthDate')):
        raise ValueError('ESPN cross-league identity discrepancy')
    if league != 'nba' and (str(athlete.get('proAthlete', {}).get('id')) != source_id
                           or athlete.get('proAthlete', {}).get('league') != 'nba'):
        raise ValueError('Unverified college-to-NBA identity')
    if next(f for f in stats['filters'] if f['name'] == 'league')['value'] != league:
        raise ValueError('Wrong ESPN league filter')
    if league == 'nba' and next(f for f in stats['filters'] if f['name'] == 'seasontype')['value'] != '2':
        raise ValueError('Non-regular NBA statistics')
    category = next(c for c in stats['categories'] if c['name'] == 'averages')
    values = category['statistics']
    years = sorted({v['season']['year'] for v in values}, reverse=True)[:2]
    rows = []
    for year in years:
        selected = [v for v in values if v['season']['year'] == year]
        totals = [v for v in selected if not v.get('teamId') and v.get('displayName', '').strip().endswith('Totals')]
        if len(totals) > 1 or len(selected) > 1 and len(totals) != 1:
            raise ValueError('Missing or duplicate ESPN multi-team total')
        for v in totals or selected:
            s = dict(zip(category['names'], v['stats']))
            if number(s['gamesPlayed']) == 0:
                continue
            if len(v['stats']) != len(category['names']) or year != int(v['season']['displayName'][:4]) + 1:
                raise ValueError('Inconsistent ESPN statistics columns/season')
            team = stats['teams'].get(v['teamSlug'], {})
            if v not in totals and (str(team.get('id')) != v.get('teamId') or f'~l:{league_id}~' not in team.get('uid', '')):
                raise ValueError('ESPN team scope discrepancy')
            rows.append(stat_row('NBA' if league == 'nba' else 'NCAA 大學籃球',
                '例行賽' if league == 'nba' else '賽季正式賽', v['season']['displayName'],
                '多隊合計' if v in totals else team['displayName'], s['gamesPlayed'], s['avgPoints'],
                s['avgRebounds'], s['avgAssists'], s['avgMinutes'], now))
    return rows


class ArticleText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'):
            self.skip += 1

    def handle_endtag(self, tag):
        if tag in ('script', 'style'):
            self.skip = max(0, self.skip - 1)
        if tag in ('p', 'div'):
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def parse_reviewed_euro(body, nba_id, person, now):
    # Single explicitly reviewed team announcement. No fuzzy name or inferred
    # EuroLeague ID. Scope is exactly the 36-game sample in the announcement.
    if nba_id != '1641844' or person['sourceId'] != '5148538' or normal(person['name']) != 'tarikbiberovic' or person.get('birthDate') != '2001-01-28':
        raise ValueError('Unreviewed overseas identity')
    text = ArticleText()
    text.feed(body.decode())
    paragraphs = [p for p in ''.join(text.parts).splitlines() if p.startswith('Biberović (6-7, 218)') and 'EuroLeague games' in p]
    if len(paragraphs) != 1 or 'Fenerbahçe' not in paragraphs[0]:
        raise ValueError('Reviewed announcement paragraph changed')
    m = re.search(r'in (20\d\d-\d\d), he averaged ([\d.]+) points, ([\d.]+) rebounds, ([\d.]+) assists and ([\d.]+) minutes .*? across (\d+) EuroLeague games', paragraphs[0])
    if not m:
        raise ValueError('Reviewed announcement sample unavailable')
    year, pts, reb, ast, minutes, games = m.groups()
    return [stat_row('EuroLeague 歐洲籃球聯賽', '球隊公告賽季樣本', year, 'Fenerbahçe', games, pts, reb, ast, minutes, now)]


def evidence(rows, bodies, urls, at):
    refs = [{'url': url, 'sha256': hashlib.sha256(body).hexdigest()} for body, url in zip(bodies, urls)]
    return [{**row, 'verifiedAt': at, 'sources': refs} for row in rows]


def merge_player(old, nba_id, person, groups, errors, at):
    if old and (old['sourceId'] != person['sourceId'] or normal(old['name']) != normal(person['name'])):
        old = None
    # Failed requests never refresh a previous row's verifiedAt/source hash.
    rows = [r for r in (old or {}).get('seasons', []) if r['league'] not in groups]
    rows += [r for group in groups.values() for r in group]
    unique = {(r['league'], r['season'], r['phase'], r['team']): r for r in rows}
    seasons = sorted(unique.values(), key=lambda r: (r['season'], r['league'].startswith('NBA G League'), r['games']), reverse=True)
    return {'nbaId': nba_id, 'sourceId': person['sourceId'], 'name': person['name'],
            'identityVerifiedAt': person['verifiedAt'], 'lastCheckedAt': at,
            'usage': 'display_only', 'seasons': seasons, 'sourceErrors': errors}


def refresh_player(nba_id, person, old, now):
    at, groups, errors = now.isoformat(), {}, []
    def collect(label, urls, parse):
        try:
            bodies = [identity.source(url) for url in urls]
            rows = parse(bodies)
            if rows:
                groups[label] = evidence(rows, bodies, urls, at)
        except Exception as exc:
            errors.append({'league': label, 'checkedAt': at, 'reason': type(exc).__name__})
    collect('NBA G League 發展聯盟', [f'https://gleague.nba.com/player/{nba_id}'],
            lambda b: parse_gleague(identity.page(b[0]), nba_id, person, now))
    if nba_id == '1641844':
        collect('EuroLeague 歐洲籃球聯賽', [EURO_URL], lambda b: parse_reviewed_euro(b[0], nba_id, person, now))
    elif nba_id != '1631215':
        league = 'nba' if nba_id == '1627732' else 'mens-college-basketball'
        base = f'https://site.web.api.espn.com/apis/common/v3/sports/basketball/{league}/athletes/{person["sourceId"]}'
        # Explicit US locale makes displayDOB month/day/year on every runner;
        # never guess whether an ambiguous date is day/month or month/day.
        collect('NBA' if league == 'nba' else 'NCAA 大學籃球', [base + '?region=us&lang=en', base + '/stats?region=us&lang=en'],
                lambda b: parse_espn(json.loads(b[0]), json.loads(b[1]), person['sourceId'], person, league, now, '%m/%d/%Y'))
    return merge_player(old, nba_id, person, groups, errors, at)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default=str(ROOT / 'data/nba-player-history.json'))
    args = parser.parse_args()
    registry = json.loads((ROOT / 'data/nba-player-identities.json').read_text())
    strength = json.loads((ROOT / 'data/nba-player-strength.json').read_text())
    output = Path(args.output)
    old = json.loads(output.read_text()).get('players', {}) if output.exists() else {}
    missing = {str(p['nbaId']) for p in strength['identityCoverage']['missingRosterPlayers']}
    ids = sorted((missing | set(old)) & set(registry['players']))
    now = datetime.now(timezone.utc)
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(lambda key: refresh_player(key, registry['players'][key], old.get(key), now), ids))
    players = {p['nbaId']: p for p in rows}
    unresolved = [key for key in sorted(missing) if not players.get(key, {}).get('seasons')]
    result = {'schema': 1, 'generatedAt': now.isoformat(), 'usage': 'display_only',
              'coverage': {'missingRecentNbaSamples': len(missing), 'withVerifiedPriorHistory': len(missing) - len(unresolved),
                           'withoutVerifiedPriorHistory': unresolved}, 'players': players}
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    temporary.replace(output)
    print(json.dumps(result['coverage']))
    if unresolved:
        print('Prior-competition evidence still missing for:', ','.join(unresolved))


if __name__ == '__main__':
    main()
