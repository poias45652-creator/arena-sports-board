"""Refresh durable NBA/ESPN identity pairs using matching name, birthdate and team.

This registry is NOT a live roster or availability source for predictions. Old
verified pairs remain available after injury, transfer or a season without play.
Any failed team request leaves the last complete registry untouched.
"""
import argparse
import importlib.util
import json
import re
import subprocess
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('nba_strength', ROOT / 'scripts/nba-player-strength.py')
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)

# ESPN identifiers and NBA identifiers are distinct. Use the same established
# NBA team identifiers as lib/nba-official.ts; validate both source responses.
TEAMS = {
    '1': ('ATL', 1610612737, 'hawks'), '2': ('BOS', 1610612738, 'celtics'),
    '3': ('NOP', 1610612740, 'pelicans'), '4': ('CHI', 1610612741, 'bulls'),
    '5': ('CLE', 1610612739, 'cavaliers'), '6': ('DAL', 1610612742, 'mavericks'),
    '7': ('DEN', 1610612743, 'nuggets'), '8': ('DET', 1610612765, 'pistons'),
    '9': ('GSW', 1610612744, 'warriors'), '10': ('HOU', 1610612745, 'rockets'),
    '11': ('IND', 1610612754, 'pacers'), '12': ('LAC', 1610612746, 'clippers'),
    '13': ('LAL', 1610612747, 'lakers'), '14': ('MIA', 1610612748, 'heat'),
    '15': ('MIL', 1610612749, 'bucks'), '16': ('MIN', 1610612750, 'timberwolves'),
    '17': ('BKN', 1610612751, 'nets'), '18': ('NYK', 1610612752, 'knicks'),
    '19': ('ORL', 1610612753, 'magic'), '20': ('PHI', 1610612755, 'sixers'),
    '21': ('PHX', 1610612756, 'suns'), '22': ('POR', 1610612757, 'blazers'),
    '23': ('SAC', 1610612758, 'kings'), '24': ('SAS', 1610612759, 'spurs'),
    '25': ('OKC', 1610612760, 'thunder'), '26': ('UTA', 1610612762, 'jazz'),
    '27': ('WAS', 1610612764, 'wizards'), '28': ('TOR', 1610612761, 'raptors'),
    '29': ('MEM', 1610612763, 'grizzlies'), '30': ('CHA', 1610612766, 'hornets'),
}
ALIASES = {'GS': 'GSW', 'NO': 'NOP', 'NY': 'NYK', 'SA': 'SAS', 'UTAH': 'UTA', 'WSH': 'WAS'}


def source(url):
    # Use the application's standard Node fetch transport. NBA.com rejects the
    # Python urllib client on hosted runners even when the same public pages
    # are available to the production Node client. No retry of denied requests,
    # alternate identity endpoint, or relaxed source validation is involved.
    script = """
const response = await fetch(process.argv[1], {signal: AbortSignal.timeout(30000)});
if (!response.ok) { await response.body?.cancel(); throw Error('Identity source HTTP '+response.status); }
const chunks = []; let size = 0;
for await (const chunk of response.body) {
  size += chunk.length;
  if (size > 6000000) throw Error('Identity source too large');
  chunks.push(chunk);
}
process.stdout.write(Buffer.concat(chunks));
"""
    result = subprocess.run(['node', '--input-type=module', '-e', script, url],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=35)
    if result.returncode:
        raise ValueError('NBA identity transport failed: ' + result.stderr.decode(errors='replace')[-1500:])
    return result.stdout


def page(body):
    match = re.search(rb'<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)</script>', body)
    if not match:
        raise ValueError('NBA identity page data missing')
    return json.loads(match[1])['props']['pageProps']


def date_key(value, nba=False):
    try:
        return datetime.strptime(value, '%b %d, %Y').date().isoformat() if nba else datetime.fromisoformat(value.replace('Z', '+00:00')).date().isoformat()
    except (ValueError, TypeError, AttributeError):
        return None


def validate_team(espn, nba, team_id, season):
    code, official_id, _ = TEAMS[team_id]
    abbreviation = espn.get('team', {}).get('abbreviation')
    if (str(espn.get('team', {}).get('id')) != team_id
            or ALIASES.get(abbreviation, abbreviation) != code
            or espn.get('season', {}).get('year') != season
            or str(nba.get('id')) != str(official_id) or nba.get('info', {}).get('TEAM_ID') != official_id
            or nba.get('info', {}).get('SEASON_YEAR') != f'{season-1}-{str(season)[-2:]}'):
        raise ValueError('Current NBA roster identity/season mismatch: ' + team_id)
    e, n = espn.get('athletes'), nba.get('roster')
    if not isinstance(e, list) or not isinstance(n, list) or not 8 <= len(e) <= 30 or not 8 <= len(n) <= 30:
        raise ValueError('Current NBA roster missing: ' + team_id)
    for row in n:
        if row.get('TeamID') != official_id or str(row.get('SEASON')) != str(season-1) or row.get('LeagueID') != '00':
            raise ValueError('NBA roster row team/season mismatch')
    for row in e:
        if not re.fullmatch(r'[1-9][0-9]*', str(row.get('id', ''))) or row.get('uid') != 's:40~l:46~a:' + str(row['id']):
            raise ValueError('ESPN roster league/identity mismatch')
    return e, n


def build_registry(snapshot, previous, observations, captured_at, season, reviews=None):
    now = core.timestamp(captured_at)
    core.verified_identity_index(snapshot, {}, now, previous)
    if {r['teamId'] for r in observations} != set(TEAMS) or len(observations) != 30:
        raise ValueError('All 30 current rosters are required')
    verified_at = snapshot.get('identitySourceCapturedAt', snapshot['capturedAt'])
    records = {nba_id: {'name': row['name'], 'sourceId': row['sourceId'],
                       'verifiedAt': verified_at, 'method': 'legacy_snapshot',
                       'sourceSnapshotCapturedAt': snapshot['capturedAt'],
                       'sources': ['https://github.com/poias45652-creator/arena-sports-board/blob/main/data/nba-player-strength.json']}
               for nba_id, row in snapshot['players'].items()}
    records.update((previous or {}).get('players', {}))
    reviewed={}
    if reviews is not None:
        if reviews.get('schema')!=1 or reviews.get('league')!='NBA' or not isinstance(reviews.get('players'),dict):
            raise ValueError('Invalid NBA identity review file')
        for nba_id,review in reviews['players'].items():
            if not isinstance(review,dict):raise ValueError('Invalid NBA identity review')
            reviewed[nba_id]=core.validate_identity_review(review,nba_id,review.get('sourceId'),review.get('name',''),now)
    roster, unresolved, verified = [], [], []
    discrepancies=[]
    espn_names, nba_names = defaultdict(list), defaultdict(list)
    espn_ids, nba_ids = set(), set()
    for item in observations:
        e, n = validate_team(item['espn'], item['nba'], item['teamId'], season)
        for row in e:
            if str(row['id']) in espn_ids:
                raise ValueError('Duplicate ESPN roster identity')
            espn_ids.add(str(row['id']))
            espn_names[core.name_key(row.get('fullName', ''))].append((row, item))
        for row in n:
            nba_id = str(row.get('PLAYER_ID', ''))
            if not re.fullmatch(r'[1-9][0-9]*', nba_id) or nba_id in nba_ids or not row.get('PLAYER'):
                raise ValueError('Duplicate or invalid NBA roster identity')
            nba_ids.add(nba_id)
            nba_names[core.name_key(row['PLAYER'])].append((row, item))
            roster.append({'nbaId': nba_id, 'name': row['PLAYER'], 'teamId': item['teamId']})
    for key, rows in nba_names.items():
        for row, item in rows:
            matches = espn_names[key]
            reason = None
            review = None
            if len(rows) != 1 or len(matches) != 1:
                reason = 'name_missing_or_ambiguous'
            elif matches[0][1]['teamId'] != item['teamId']:
                reason = 'team_conflict'
            elif not date_key(row.get('BIRTH_DATE'), True) or date_key(row.get('BIRTH_DATE'), True) != date_key(matches[0][0].get('dateOfBirth')):
                reason = 'birthdate_missing_or_conflicting'
                candidate=reviewed.get(str(row['PLAYER_ID']))
                if (candidate and candidate['sourceId']==str(matches[0][0]['id'])
                    and core.name_key(candidate['name'])==key
                    and candidate['nbaBirthDate']==date_key(row.get('BIRTH_DATE'),True)
                    and candidate['espnBirthDate']==date_key(matches[0][0].get('dateOfBirth'))):
                    review=candidate
                    reason=None
            if reason:
                unresolved.append({'nbaId': str(row['PLAYER_ID']), 'name': row['PLAYER'], 'reason': reason})
                continue
            athlete = matches[0][0]
            nba_id, espn_id = str(row['PLAYER_ID']), str(athlete['id'])
            if nba_id in records and records[nba_id]['sourceId'] != espn_id:
                raise ValueError('Conflicting verified NBA identity')
            records[nba_id] = {'name': athlete['fullName'], 'nbaName': row['PLAYER'],
                               'sourceId': espn_id, 'birthDate': date_key(row['BIRTH_DATE'], True),
                               'verifiedAt': captured_at, 'method': 'name_birthdate_team',
                               'sources': [item['nbaUrl'], item['espnUrl']]}
            if review is not None:
                record=records[nba_id]
                record.pop('birthDate')
                record.update(method='name_team_reviewed_game_logs',identityReview=review,
                              birthDateDiscrepancy={'nba':review['nbaBirthDate'],'espn':review['espnBirthDate']})
                record['sources'] += [review['nbaProfileUrl']]+[g['espnUrl'] for g in review['games']]
                discrepancies.append({'nbaId':nba_id,'name':row['PLAYER'],**record['birthDateDiscrepancy'],
                                      'verifiedGames':len(review['games']),'reviewedAt':review['verifiedAt']})
            verified.append(nba_id)
    result = {'schema': 1, 'league': 'NBA', 'capturedAt': captured_at, 'season': season,
              'method': 'Unique normalized name and matching current team, plus matching birthdate or three explicitly reviewed matching game records; retain previously verified stable IDs and source discrepancies',
              'players': dict(sorted(records.items(), key=lambda r: int(r[0]))),
              'roster': sorted(roster, key=lambda r: (int(r['teamId']), int(r['nbaId']))),
              'verifiedRosterPlayers': len(verified), 'unresolved': unresolved,
              'reviewedBirthdateDiscrepancies':discrepancies}
    core.verified_identity_index(snapshot, {}, now, result)
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--evidence-dir', type=Path, help='Replay saved raw responses; requires --captured-at')
    parser.add_argument('--captured-at', help='Actual capture time of saved responses (not replay time)')
    args = parser.parse_args()
    if bool(args.evidence_dir) != bool(args.captured_at):
        parser.error('--evidence-dir and --captured-at must be used together')
    captured_at = args.captured_at or datetime.now(timezone.utc).isoformat()
    captured = datetime.fromisoformat(captured_at.replace('Z', '+00:00'))
    if captured.tzinfo is None or captured.timestamp() > datetime.now(timezone.utc).timestamp():
        raise ValueError('Invalid identity capture time')
    season = captured.year + (captured.month >= 9)
    def fetch_team(team_id):
        _, official_id, slug = TEAMS[team_id]
        nba_url = f'https://www.nba.com/team/{official_id}/{slug}'
        espn_url = f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/roster'
        nba_raw = (args.evidence_dir / f'nba-roster-{official_id}.html').read_bytes() if args.evidence_dir else source(nba_url)
        espn_raw = (args.evidence_dir / f'espn-roster-{team_id}.json').read_bytes() if args.evidence_dir else source(espn_url)
        return {'teamId': team_id, 'nbaUrl': nba_url, 'espnUrl': espn_url,
                'nba': page(nba_raw)['team'], 'espn': json.loads(espn_raw)}
    with ThreadPoolExecutor(max_workers=4) as pool:
        observations = list(pool.map(fetch_team, TEAMS))
    target = ROOT / 'data/nba-player-identities.json'
    previous = json.loads(target.read_text()) if target.exists() else None
    snapshot = json.loads((ROOT / 'data/nba-player-strength.json').read_text())
    review_path=ROOT/'data/nba-identity-reviews.json'
    reviews=json.loads(review_path.read_text()) if review_path.exists() else None
    result = build_registry(snapshot, previous, observations, captured_at, season, reviews)
    temp = target.with_suffix('.tmp')
    temp.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    temp.replace(target)
    print(json.dumps({'identities': len(result['players']), 'roster': len(result['roster']),
                      'verifiedRosterPlayers': result['verifiedRosterPlayers'], 'unresolved': result['unresolved']}))


if __name__ == '__main__':
    main()
