import copy
import importlib.util
import json
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('history', ROOT / 'scripts/nba-player-history.py')
history = importlib.util.module_from_spec(spec)
spec.loader.exec_module(history)
FIXTURE = json.loads((ROOT / 'tests/fixtures/nba-player-history-source.json').read_text())
REGISTRY = json.loads((ROOT / 'data/nba-player-identities.json').read_text())['players']
NOW = datetime(2026, 11, 30, 18, tzinfo=timezone.utc)


class HistoricalEvidenceTests(unittest.TestCase):
    def test_actual_gleague_transfer_total_is_not_counted_twice(self):
        rows = history.parse_gleague(FIXTURE['gleague'], '1643572', REGISTRY['1643572'], NOW)
        self.assertEqual(len(rows), 1)
        self.assertEqual((rows[0]['games'], rows[0]['points'], rows[0]['team']), (9, 14.4, '多隊合計'))
        self.assertEqual(rows[0]['phase'], '開季盃')
        self.assertEqual(rows[0]['league'], 'NBA G League 發展聯盟')

    def test_gleague_wrong_id_birthdate_or_league_is_rejected(self):
        for key, value in [('PERSON_ID', 1643519), ('BIRTHDATE', '2000-01-01T00:00:00')]:
            data = copy.deepcopy(FIXTURE['gleague'])
            row = data['stats']['resultSets'][0]
            row['rowSet'][0][row['headers'].index(key)] = value
            with self.assertRaises(ValueError):
                history.parse_gleague(data, '1643572', REGISTRY['1643572'], NOW)
        data = copy.deepcopy(FIXTURE['gleague'])
        data['careerStats']['parameters']['LeagueID'] = '00'
        with self.assertRaises(ValueError):
            history.parse_gleague(data, '1643572', REGISTRY['1643572'], NOW)

    def test_missing_transfer_total_is_not_silently_summed(self):
        data = copy.deepcopy(FIXTURE['gleague'])
        rows = next(r for r in data['careerStats']['resultSets'] if r['name'] == 'SeasonTotalsShowcaseSeason')
        index = rows['headers'].index('TEAM_ID')
        rows['rowSet'] = [r for r in rows['rowSet'] if r[index] != 0]
        with self.assertRaises(ValueError):
            history.parse_gleague(data, '1643572', REGISTRY['1643572'], NOW)

    def test_actual_quaintance_four_game_season_and_prior_year_stay_separate(self):
        f = FIXTURE['college']
        rows = history.parse_espn(f['bio'], f['stats'], '5101845', REGISTRY['1643519'], 'mens-college-basketball', NOW)
        self.assertEqual([(r['season'], r['games']) for r in rows], [('2025-26', 4), ('2024-25', 24)])
        self.assertTrue(all(r['league'] == 'NCAA 大學籃球' for r in rows))

    def test_college_uid_and_pro_identity_must_match(self):
        for key, value in [('uid', 's:40~l:46~a:5101845'), ('displayDOB', '1/1/2000'), ('proAthlete', {'id': '123', 'league': 'nba'})]:
            f = copy.deepcopy(FIXTURE['college'])
            f['bio']['athlete'][key] = value
            with self.assertRaises(ValueError):
                history.parse_espn(f['bio'], f['stats'], '5101845', REGISTRY['1643519'], 'mens-college-basketball', NOW)

    def test_explicit_us_locale_does_not_swap_month_and_day(self):
        f = copy.deepcopy(FIXTURE['college'])
        f['bio']['athlete']['displayDOB'] = '7/11/2007'
        rows = history.parse_espn(f['bio'], f['stats'], '5101845', REGISTRY['1643519'], 'mens-college-basketball', NOW, '%m/%d/%Y')
        self.assertEqual(rows[0]['games'], 4)
        with self.assertRaises(ValueError):
            history.parse_espn(f['bio'], f['stats'], '5101845', REGISTRY['1643519'], 'mens-college-basketball', NOW)

    def test_actual_simmons_old_nba_season_retains_season_and_total(self):
        f = FIXTURE['nba']
        rows = history.parse_espn(f['bio'], f['stats'], '3907387', REGISTRY['1627732'], 'nba', NOW)
        self.assertEqual((rows[0]['season'], rows[0]['games'], rows[0]['points']), ('2024-25', 51, 5))
        self.assertEqual(rows[0]['team'], '多隊合計')

    def test_invalid_statistics_and_future_seasons_are_rejected(self):
        for invalid in [float('nan'), float('inf'), -1, True, None]:
            with self.assertRaises((ValueError, TypeError)):
                history.number(invalid)
        for invalid in ['2027-28', '2026-28', 'career']:
            with self.assertRaises(ValueError):
                history.season(invalid, NOW)

    def test_failed_refresh_keeps_original_evidence_time(self):
        row = {'league': 'NBA', 'season': '2024-25', 'phase': '例行賽', 'team': '多隊合計', 'games': 51, 'verifiedAt': '2026-11-01T00:00:00Z'}
        old = {'sourceId': '3907387', 'name': 'Ben Simmons', 'seasons': [row]}
        result = history.merge_player(old, '1627732', REGISTRY['1627732'], {}, [{'reason': 'HTTPError'}], NOW.isoformat())
        self.assertEqual(result['seasons'][0]['verifiedAt'], row['verifiedAt'])
        self.assertEqual(result['usage'], 'display_only')
        self.assertNotEqual(result['lastCheckedAt'], row['verifiedAt'])

    def test_changed_identity_does_not_retain_old_history(self):
        old = {'sourceId': '123', 'name': 'Ben Simmons', 'seasons': [{'league': 'NBA'}]}
        result = history.merge_player(old, '1627732', REGISTRY['1627732'], {}, [], NOW.isoformat())
        self.assertEqual(result['seasons'], [])


if __name__ == '__main__':
    unittest.main()
