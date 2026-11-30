"""Offline regressions for refreshing NBA statistics with verified identity pairs."""
import copy
import importlib.util
import unittest
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('nba_refresh', ROOT / 'scripts/nba-player-strength.py')
core = importlib.util.module_from_spec(spec)
spec.loader.exec_module(core)
identity_spec = importlib.util.spec_from_file_location('nba_identities', ROOT / 'scripts/nba-player-identities.py')
identities = importlib.util.module_from_spec(identity_spec)
identity_spec.loader.exec_module(identities)
NOW = core.timestamp('2026-10-05T12:00:00+00:00')
VERIFIED = '2026-10-03T08:40:23+00:00'


def previous():
    return {'schema': 1, 'capturedAt': VERIFIED, 'players': {
        '1001': {'sourceId': '201', 'name': 'First Player', 'points': 999},
        '1002': {'sourceId': '202', 'name': 'Second Player', 'points': 999},
    }}


def observed_row():
    return {'at': NOW - 86400, 'm': 30, 'gs': 15, 'pts': 21,
            'reb': 6, 'ast': 4, 'stl': 1, 'blk': 1, 'tov': 2}


def roster_observations():
    observations = []
    for team_id, (code, nba_id, slug) in identities.TEAMS.items():
        espn, nba = [], []
        for i in range(8):
            person_id = int(team_id)*100+i+10000
            source_id = str(person_id+20000)
            name = f'Observed Player {person_id}'
            espn.append({'id': source_id, 'uid': f's:40~l:46~a:{source_id}', 'fullName': name, 'dateOfBirth': '2000-01-01T08:00Z'})
            nba.append({'PLAYER_ID': person_id, 'PLAYER': name, 'BIRTH_DATE': 'JAN 01, 2000', 'TeamID': nba_id, 'SEASON': '2026', 'LeagueID': '00'})
        observations.append({'teamId': team_id,
                             'nbaUrl': f'https://www.nba.com/team/{nba_id}/{slug}',
                             'espnUrl': f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/teams/{team_id}/roster',
                             'espn': {'team': {'id': team_id, 'abbreviation': code}, 'season': {'year': 2027}, 'athletes': espn},
                             'nba': {'id': str(nba_id), 'info': {'TEAM_ID': nba_id, 'SEASON_YEAR': '2026-27'}, 'roster': nba}})
    return observations


def registry(observations=None, saved=None):
    return identities.build_registry(previous(), saved, observations or roster_observations(), '2026-10-05T12:00:00+00:00', 2027)


class IdentityRefreshTests(unittest.TestCase):
    def test_existing_id_pairs_are_reused_without_old_statistics(self):
        saved = previous()
        original = copy.deepcopy(saved)
        index, date = core.verified_identity_index(saved, {'201': 'First Player', '202': 'Second Player'}, NOW)
        self.assertEqual(date, VERIFIED)
        self.assertEqual([row['PERSON_ID'] for row in index], ['1001', '1002'])
        self.assertTrue(all(set(row) == {'PERSON_ID', 'PLAYER_FIRST_NAME', 'PLAYER_LAST_NAME'} for row in index))
        self.assertEqual(saved, original)

    def test_normalized_names_allow_punctuation_not_new_identity(self):
        saved = previous()
        saved['players']['1001']['name'] = 'First Player Jr.'
        index, _ = core.verified_identity_index(saved, {'201': 'First Player', '999': 'Second Player'}, NOW)
        self.assertEqual([r['PERSON_ID'] for r in index], ['1001'])

    def test_unknown_renamed_and_missing_players_are_not_guessed(self):
        index, _ = core.verified_identity_index(previous(), {'201': 'Different Person', '999': 'Unknown Player'}, NOW)
        self.assertEqual(index, [])

    def test_duplicate_source_ids_fail_closed(self):
        saved = previous()
        saved['players']['1002']['sourceId'] = '201'
        with self.assertRaisesRegex(ValueError, 'Conflicting'):
            core.verified_identity_index(saved, {'201': 'First Player'}, NOW)

    def test_bad_schema_and_identity_fields_fail_closed(self):
        for mutate in [
            lambda s: s.update(schema=2),
            lambda s: s.update(players=[]),
            lambda s: s['players'].update({'bad-id': {'sourceId': '301', 'name': 'Player'}}),
            lambda s: s['players']['1001'].update(sourceId=''),
            lambda s: s['players']['1001'].update(name=''),
            lambda s: s['players'].update({'1003': None}),
        ]:
            with self.subTest(mutate=mutate):
                saved = previous()
                mutate(saved)
                with self.assertRaises(ValueError):
                    core.verified_identity_index(saved, {}, NOW)

    def test_invalid_and_future_identity_timestamps_fail_closed(self):
        for value in [None, 'bad-time', '2026-10-06T00:00:00+00:00']:
            with self.subTest(value=value):
                saved = previous()
                saved['capturedAt'] = value
                with self.assertRaises(ValueError):
                    core.verified_identity_index(saved, {}, NOW)

    def test_original_identity_verification_time_is_not_laundered(self):
        saved = previous()
        saved['capturedAt'] = '2026-10-05T11:00:00+00:00'
        saved['identitySourceCapturedAt'] = VERIFIED
        _, date = core.verified_identity_index(saved, {}, NOW)
        self.assertEqual(date, VERIFIED)

    def test_new_statistics_are_calculated_from_observed_rows(self):
        names = {'201': 'First Player'}
        index, _ = core.verified_identity_index(previous(), names, NOW)
        result = core.snapshot(defaultdict(list), {'201': [observed_row()]}, names, index, NOW)
        self.assertEqual(result['players']['1001']['points'], 21)
        self.assertEqual(result['players']['1001']['sourceId'], '201')
        self.assertEqual(result['players']['1001']['lastPlayed'], NOW - 86400)
        self.assertEqual(core.timestamp(result['capturedAt']), NOW)

    def test_ambiguous_names_in_fresh_archive_are_excluded(self):
        names = {'201': 'First Player', '999': 'First Player'}
        index, _ = core.verified_identity_index(previous(), names, NOW)
        result = core.snapshot(defaultdict(list), {k: [observed_row()] for k in names}, names, index, NOW)
        self.assertEqual(result['players'], {})

    def test_empty_fresh_history_does_not_reuse_saved_player_production(self):
        names = {'201': 'First Player'}
        index, _ = core.verified_identity_index(previous(), names, NOW)
        result = core.snapshot(defaultdict(list), {}, names, index, NOW)
        self.assertEqual(result['players'], {})
        self.assertEqual(result['teams'], {})

    def test_expired_player_history_is_not_reused(self):
        names = {'201': 'First Player'}
        index, _ = core.verified_identity_index(previous(), names, NOW)
        old_row = {**observed_row(), 'at': NOW - 401 * 86400}
        result = core.snapshot(defaultdict(list), {'201': [old_row]}, names, index, NOW)
        self.assertEqual(result['players'], {})

    def test_runtime_snapshot_and_roster_safety_gates_are_unchanged(self):
        runtime = (ROOT / 'lib/basketball-player-strength.ts').read_text()
        self.assertIn('36*3600000', runtime)
        self.assertIn('player_snapshot_missing_or_stale', runtime)
        source = (ROOT / 'lib/nba-player-strength-source.ts').read_text()
        self.assertIn('officialAnalysisTeam', source)
        self.assertIn('rosterSeason', source)
        self.assertIn('recommendationEligible:false', source)

    def test_new_verified_identity_joins_fresh_statistics(self):
        index, date = core.verified_identity_index(previous(), {'30100': 'Observed Player 10100'}, NOW, registry())
        result = core.snapshot(defaultdict(list), {'30100': [observed_row()]}, {'30100': 'Observed Player 10100'}, index, NOW)
        self.assertEqual(result['players']['10100']['points'], 21)
        self.assertEqual(result['players']['10100']['sourceId'], '30100')
        self.assertEqual(date, VERIFIED)

    def test_durable_identity_survives_missing_production_and_roster_membership(self):
        saved = registry()
        saved['players']['99999'] = {**saved['players']['1001'], 'name': 'Returning Player', 'sourceId': '88888'}
        updated = registry(saved=saved)
        empty_snapshot = {**previous(), 'players': {}}
        index, _ = core.verified_identity_index(empty_snapshot, {'88888': 'Returning Player'}, NOW, updated)
        self.assertEqual(index[0]['PERSON_ID'], '99999')
        self.assertEqual(updated['players']['99999']['verifiedAt'], VERIFIED)

    def test_real_reported_cameron_carr_birthdate_conflict_is_not_guessed(self):
        rows = roster_observations()
        rows[0]['nba']['roster'][0].update(PLAYER='Cameron Carr', BIRTH_DATE='NOV 24, 2004')
        rows[0]['espn']['athletes'][0].update(fullName='Cameron Carr', dateOfBirth='2004-11-21T08:00Z')
        result = registry(rows)
        self.assertNotIn('10100', result['players'])
        self.assertEqual(result['unresolved'][0]['reason'], 'birthdate_missing_or_conflicting')

    def test_missing_birthdate_and_duplicate_name_are_unresolved(self):
        for field in ('birthdate', 'name'):
            rows = roster_observations()
            if field == 'birthdate': rows[0]['espn']['athletes'][0].pop('dateOfBirth')
            else: rows[0]['espn']['athletes'][1]['fullName'] = rows[0]['espn']['athletes'][0]['fullName']
            self.assertNotIn('10100', registry(rows)['players'])

    def test_transfer_disagreement_does_not_create_a_new_pair(self):
        rows = roster_observations()
        rows[0]['espn']['athletes'][0], rows[1]['espn']['athletes'][0] = rows[1]['espn']['athletes'][0], rows[0]['espn']['athletes'][0]
        result = registry(rows)
        self.assertNotIn('10100', result['players'])
        self.assertEqual(result['unresolved'][0]['reason'], 'team_conflict')

    def test_incomplete_stale_cross_league_or_duplicate_rosters_fail_closed(self):
        for change in ('missing_team', 'old_season', 'wrong_league', 'duplicate_nba', 'duplicate_espn'):
            rows = roster_observations()
            if change == 'missing_team': rows.pop()
            elif change == 'old_season': rows[0]['espn']['season']['year'] = 2026
            elif change == 'wrong_league': rows[0]['espn']['athletes'][0]['uid'] = 's:40~l:59~a:30100'
            elif change == 'duplicate_nba': rows[1]['nba']['roster'][0]['PLAYER_ID'] = 10100
            else: rows[1]['espn']['athletes'][0] = copy.deepcopy(rows[0]['espn']['athletes'][0])
            with self.subTest(change=change), self.assertRaises(ValueError): registry(rows)

    def test_registry_conflicting_id_or_invalid_provenance_fails_closed(self):
        for change in ('nba_conflict', 'espn_conflict', 'future', 'later_than_capture', 'league', 'sources', 'evidence'):
            saved = registry()
            if change == 'nba_conflict': saved['players']['1001']['sourceId'] = '9999'
            elif change == 'espn_conflict': saved['players']['10100']['sourceId'] = '201'
            elif change == 'future': saved['capturedAt'] = '2026-10-06T00:00:00+00:00'
            elif change == 'later_than_capture': saved['players']['10100']['verifiedAt'] = '2026-10-05T13:00:00+00:00'
            elif change == 'league': saved['league'] = 'WNBA'
            elif change == 'sources': saved['players']['10100']['sources'] = []
            else: saved['players']['10100'].pop('birthDate')
            with self.subTest(change=change), self.assertRaises(ValueError): core.verified_identity_index(previous(), {}, NOW, saved)


if __name__ == '__main__':
    unittest.main(verbosity=2)

