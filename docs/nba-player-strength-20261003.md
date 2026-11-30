# NBA player and opponent model

Current NBA.com team rosters determine membership, so incoming players carry
their own historical results from their former club. Current player pages plus
team reports supply published availability evidence. An absent report is
`unknown`, never an assertion that the player is healthy. Reports must be no
older than 72 hours and cannot be future-dated. Explicit minutes limits are hard
ceilings. NBA.com hosts third-party fantasy injury reports; these are not a
complete official active/inactive list.

Individual statistics are completed ESPN player boxes distributed by
SportsDataverse. NBA.com's full-season statistics endpoint returned HTTP 500
during this implementation; its five-game profile sample is not misrepresented
as a full season. Player identities join NBA.com by unique exact normalized
full name on both sources. Unmatched or ambiguous names are excluded.

Production per minute uses the explicit box-score Game Score equation in
`scripts/nba-player-strength.py`. It includes scoring efficiency, offensive and
defensive rebounds, assists, steals, blocks, turnovers and fouls. Up to 40 prior
appearances within 400 days are weighted by age and shrunk toward a stated
baseline for small samples. It is a box-score strength proxy, not a causal
defensive impact or adjusted plus-minus estimate.

Ridge regression predicts margin from home venue, projected player production,
recent net margin, opponents' recent net margins, and rest. Historical rotation
features use the previous ten team games; target-game participants and minutes
are never used as predictors. All games on a UTC day are predicted before that
day's outcomes enter the history. 2023 warms up histories; 2024 trains and 2025
selects regularization and residual spread. 2026 (1,307 games) is held out.
Results and exact coefficients are in `data/nba-player-model.json`. The named
comparison is a simple recent-net baseline, not an exact replay of the old
efficiency model. Holdout accuracy does not certify individual game win rates.

Live rosters, injury probabilities, rookies and preseason rotations have not
been independently historically calibrated. Preseason projections apply
16/20/24-minute starter-cap scenarios, distribute the remaining minutes to
teammates, and discount old team net margins after an offseason. Doubtful and
questionable statuses are scenario weights, not measured participation odds.
Every scenario totals 240 player-minutes; unavailable players get zero. All
minutes without explicit sourced caps remain estimates. The range shown is a
rotation sensitivity range, not a confidence interval. Preseason picks are
withheld; no claim of a calibrated preseason probability is made.

The previous efficiency model still supplies the total-points estimate. This
change is a margin/winner model; it does not claim a new calibrated totals
model. No bookmaker line or odds is a model input and no team is forced to win.

`nba-player-strength-sync.yml` refreshes individual results every three hours
(GitHub schedules can be delayed). Failed/invalid refreshes do not overwrite
the snapshot. Snapshots older than 36 hours, unavailable current rosters, or
less than 75% of estimated minutes supported by eight individual games
withhold a forecast. NBA.com page caches expire after 15 minutes. WNBA is
unchanged.

## 2026-11-30 identity refresh

`data/nba-player-identities.json` now persists verified NBA/ESPN identifier
pairs separately from the rolling production snapshot. The three-hour refresh
checks all 30 NBA.com and ESPN rosters: a new identity requires a unique
normalized full name, the same birthdate and the same current team. Both
responses must describe the current NBA season; duplicate IDs or conflicting
existing mappings fail closed. Birthdate/name/team discrepancies are reported,
not guessed. Previously verified pairs are retained even without recent play.

Each pair retains its own verification time and source URLs. The old snapshot's
`identitySourceCapturedAt` still describes its original verification baseline;
`identityRegistryCapturedAt` describes the newer roster cross-check. A failed
roster request leaves the registry untouched while observed statistics can
still refresh using previously verified identities. Roster membership in this
file is audit evidence only; runtime membership and injury checks still use
current NBA.com sources and existing freshness/coverage gates.

Identity downloads use the same standard Node fetch transport as the live
application. The Python urllib client received HTTP 403 on hosted runners;
the live Node checks successfully retrieved the same public NBA.com pages.
HTTP failures still abort identity refresh, without replacing the registry.

`identityCoverage` distinguishes current roster players without any qualifying
boxscore history, players with fewer than eight observed games, and unresolved
identity evidence. `unmatchedNames` also contains historical players and must
not be presented as the count of missing active players. Adding verified
identities changes data coverage, not the model's historical validation score.

