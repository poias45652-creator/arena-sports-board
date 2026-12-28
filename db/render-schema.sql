-- Additive and isolated: old public schema and old accounts are untouched.
CREATE SCHEMA IF NOT EXISTS yj_platform_v1;
SET LOCAL search_path TO yj_platform_v1, pg_catalog;
CREATE TABLE IF NOT EXISTS "analysis_results" (
	"game_id" bigint PRIMARY KEY NOT NULL,
	"away" bigint NOT NULL,
	"home" bigint NOT NULL,
	"fetched_at" text NOT NULL
);


CREATE TABLE IF NOT EXISTS "analysis_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"game_id" bigint NOT NULL,
	"start_time" text NOT NULL,
	"captured_at" text NOT NULL,
	"version" text NOT NULL,
	"payload" text NOT NULL
);


CREATE INDEX IF NOT EXISTS "analysis_game_captured" ON "analysis_snapshots" ("game_id","captured_at");

CREATE INDEX IF NOT EXISTS "analysis_start" ON "analysis_snapshots" ("start_time");
ALTER TABLE "analysis_results" ADD COLUMN IF NOT EXISTS "scheduled_start" text;
CREATE TABLE IF NOT EXISTS "tz_binding_attempts" (
	"member_id" text PRIMARY KEY NOT NULL,
	"allowed_at" bigint NOT NULL,
	"operation_id" text NOT NULL
);


CREATE TABLE IF NOT EXISTS "tz_bindings" (
	"member_id" text PRIMARY KEY NOT NULL,
	"source_user_id" text NOT NULL,
	"username" text NOT NULL,
	"device_id" text NOT NULL,
	"encrypted_token" text NOT NULL,
	"expires_at" bigint NOT NULL,
	"verified_at" bigint NOT NULL
);
ALTER TABLE "tz_bindings" ADD COLUMN IF NOT EXISTS "game_url" text;
CREATE TABLE IF NOT EXISTS "hr_connections" (
	"member_id" text PRIMARY KEY NOT NULL,
	"binding_version" bigint NOT NULL,
	"encrypted_session" text,
	"snapshot" text,
	"fetched_at" bigint,
	"last_error" text,
	"error_code" text,
	"busy_until" bigint DEFAULT 0 NOT NULL,
	"operation_id" text NOT NULL,
	FOREIGN KEY ("member_id") REFERENCES "tz_bindings"("member_id") ON UPDATE no action ON DELETE cascade
);
CREATE TABLE IF NOT EXISTS "arena_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"member_id" text NOT NULL,
	"expires_at" bigint NOT NULL,
	FOREIGN KEY ("member_id") REFERENCES "tz_bindings"("member_id") ON UPDATE no action ON DELETE cascade
);


CREATE INDEX IF NOT EXISTS "arena_sessions_member" ON "arena_sessions" ("member_id");

CREATE INDEX IF NOT EXISTS "arena_sessions_expiry" ON "arena_sessions" ("expires_at");
CREATE TABLE IF NOT EXISTS "account_login_activity" (
	"member_id" text PRIMARY KEY NOT NULL,
	"last_login_at" bigint NOT NULL,
	FOREIGN KEY ("member_id") REFERENCES "tz_bindings"("member_id") ON UPDATE no action ON DELETE cascade
);
CREATE TABLE IF NOT EXISTS "account_access" (
	"member_id" text PRIMARY KEY NOT NULL,
	"enabled" bigint DEFAULT 1 NOT NULL,
	"expires_at" bigint,
	"updated_at" bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS "turnstile_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"encrypted_secret" text NOT NULL,
	"enabled" bigint DEFAULT 0 NOT NULL,
	"updated_at" bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS "account_notes" (
 "member_id" text PRIMARY KEY NOT NULL,
 "note" text DEFAULT '' NOT NULL,
 "updated_at" bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS "account_preapprovals" (
 "username_key" text PRIMARY KEY NOT NULL,
 "username" text NOT NULL,
 "enabled" bigint DEFAULT 1 NOT NULL,
 "expires_at" bigint,
 "note" text DEFAULT '' NOT NULL,
 "claimed_member_id" text,
 "claim_token" text,
 "updated_at" bigint NOT NULL
);
ALTER TABLE "turnstile_settings" ADD COLUMN IF NOT EXISTS "site_key" text;
CREATE TABLE IF NOT EXISTS "baseball_current" (
	"key" text PRIMARY KEY NOT NULL,
	"league" text NOT NULL,
	"date" text NOT NULL,
	"fetched_at" text NOT NULL,
	"status" text NOT NULL,
	"payload" text NOT NULL
);


CREATE INDEX IF NOT EXISTS "baseball_current_league_date" ON "baseball_current" ("league","date");
CREATE TABLE IF NOT EXISTS "baseball_research" (
	"key" text PRIMARY KEY NOT NULL,
	"league" text NOT NULL,
	"section" text NOT NULL,
	"entity" text NOT NULL,
	"observed_at" text NOT NULL,
	"source_as_of" text,
	"source_url" text NOT NULL,
	"content_hash" text NOT NULL,
	"payload" text NOT NULL,
	"imported_at" text NOT NULL,
	"batch_id" text NOT NULL
);


CREATE INDEX IF NOT EXISTS "baseball_research_section_league" ON "baseball_research" ("section","league");
CREATE TABLE IF NOT EXISTS "baseball_pregame" (
	"key" text PRIMARY KEY NOT NULL,
	"league" text NOT NULL,
	"date" text NOT NULL,
	"observed_at" text NOT NULL,
	"payload" text NOT NULL
);


CREATE INDEX IF NOT EXISTS "baseball_pregame_league_date" ON "baseball_pregame" ("league","date");
CREATE TABLE IF NOT EXISTS "baseball_log_snapshots" (
	"key" text PRIMARY KEY NOT NULL,
	"league" text NOT NULL,
	"season" bigint NOT NULL,
	"observed_at" text NOT NULL,
	"payload" text NOT NULL
);
CREATE TABLE IF NOT EXISTS "international_forecasts" (
	"id" text PRIMARY KEY NOT NULL,
	"league" text NOT NULL,
	"fixture_key" text NOT NULL,
	"date" text NOT NULL,
	"start_time" text NOT NULL,
	"captured_at" text NOT NULL,
	"version" text NOT NULL,
	"payload" text NOT NULL
);


CREATE INDEX IF NOT EXISTS "international_forecast_fixture_version" ON "international_forecasts" ("fixture_key","version","captured_at");

CREATE INDEX IF NOT EXISTS "international_forecast_start" ON "international_forecasts" ("start_time");

-- Public football predictions only; no member/account/bet data is recorded.
CREATE TABLE IF NOT EXISTS "football_forecasts" (
  "id" text PRIMARY KEY NOT NULL,
  "league" text NOT NULL,
  "game_id" text NOT NULL,
  "start_time" text NOT NULL,
  "captured_at" text NOT NULL,
  "version" text NOT NULL,
  "payload" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "football_forecast_game" ON "football_forecasts" ("league","game_id","start_time");
-- Preserve custom-weight predictions without including them in public model results.
CREATE TABLE IF NOT EXISTS "football_custom_forecasts" (
  "id" text PRIMARY KEY NOT NULL,
  "league" text NOT NULL,
  "game_id" text NOT NULL,
  "start_time" text NOT NULL,
  "captured_at" text NOT NULL,
  "version" text NOT NULL,
  "settings_key" text NOT NULL,
  "payload" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "football_custom_forecast_game" ON "football_custom_forecasts" ("league","game_id","start_time","settings_key");
CREATE TABLE IF NOT EXISTS "football_results" (
  "id" text PRIMARY KEY NOT NULL,
  "league" text NOT NULL,
  "game_id" text NOT NULL,
  "start_time" text NOT NULL,
  "home_goals" bigint NOT NULL,
  "away_goals" bigint NOT NULL,
  "fetched_at" text NOT NULL
);

-- Public daily recommendation; existing member data remains in the YJ schema.
CREATE TABLE IF NOT EXISTS free_trial_selections(day text PRIMARY KEY NOT NULL, fixture_key text NOT NULL, created_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS free_trial_daily (
 day text PRIMARY KEY NOT NULL,
 fixture_key text NOT NULL,
 fixture text NOT NULL,
 forecast text,
 progress text,
 progress_at bigint NOT NULL DEFAULT 0,
 progress_rank bigint NOT NULL DEFAULT 0
);


-- Unified public-model daily win-rate ledger. No account/member data is stored here.
CREATE TABLE IF NOT EXISTS "daily_forecasts" (
  "id" text PRIMARY KEY NOT NULL,
  "sport" text NOT NULL,
  "game_id" text NOT NULL,
  "day" text NOT NULL,
  "start_time" text NOT NULL,
  "captured_at" text NOT NULL,
  "pick" text NOT NULL,
  "payload" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "daily_forecasts_day_sport" ON "daily_forecasts" ("day","sport");
CREATE TABLE IF NOT EXISTS "daily_results" (
  "id" text PRIMARY KEY NOT NULL,
  "sport" text NOT NULL,
  "game_id" text NOT NULL,
  "day" text NOT NULL,
  "start_time" text NOT NULL,
  "home_score" bigint NOT NULL,
  "away_score" bigint NOT NULL,
  "fetched_at" text NOT NULL
);
CREATE INDEX IF NOT EXISTS "daily_results_day_sport" ON "daily_results" ("day","sport");

-- Assistant secrets are encrypted with TZ_BINDING_KEY; never returned to clients.
CREATE TABLE IF NOT EXISTS ai_assistant_settings (
 id text PRIMARY KEY NOT NULL, encrypted_key text NOT NULL,
 enabled integer NOT NULL DEFAULT 0, updated_at bigint NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_assistant_usage (
 id text PRIMARY KEY NOT NULL, count integer NOT NULL, updated_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_assistant_usage_updated ON ai_assistant_usage(updated_at);
-- YJ-only local viewer; isolated from upstream accounts and credentials.
CREATE TABLE IF NOT EXISTS yj_viewer_accounts (
 member_id text PRIMARY KEY NOT NULL CHECK (member_id='yj-viewer:aa3344'),
 username text NOT NULL UNIQUE CHECK (username='aa3344'),
 password_hash text NOT NULL,
 version integer NOT NULL DEFAULT 1,
 enabled integer NOT NULL DEFAULT 1 CHECK (enabled IN (0,1)),
 updated_at bigint NOT NULL,
 last_login_at bigint
);
CREATE TABLE IF NOT EXISTS yj_viewer_sessions (
 token_hash text PRIMARY KEY NOT NULL,
 member_id text NOT NULL REFERENCES yj_viewer_accounts(member_id) ON DELETE CASCADE,
 version integer NOT NULL,
 expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS yj_viewer_sessions_member ON yj_viewer_sessions(member_id);
-- No usable default credential is published. The initial hash is supplied through
-- YJ's private deployment configuration or set by an administrator.
INSERT INTO yj_viewer_accounts (member_id,username,password_hash,updated_at)
VALUES ('yj-viewer:aa3344','aa3344','',0)
ON CONFLICT(member_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS regional_basketball_forecasts (
  id text PRIMARY KEY, league text NOT NULL, date text NOT NULL, fixture_key text NOT NULL,
  start_time text NOT NULL, captured_at text NOT NULL, payload text NOT NULL,
  CHECK (captured_at < start_time)
);
CREATE INDEX IF NOT EXISTS regional_basketball_forecast_day ON regional_basketball_forecasts(league,date);

CREATE TABLE IF NOT EXISTS xz_portal_sessions (
  token_hash text PRIMARY KEY,
  member_id text NOT NULL REFERENCES tz_bindings(member_id) ON DELETE CASCADE,
  expires_at bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS xz_portal_sessions_expiry ON xz_portal_sessions(expires_at);

-- Receipt deduplication uses one flag on the existing, expiring login session.
ALTER TABLE arena_sessions ADD COLUMN IF NOT EXISTS android_arrival_counted boolean NOT NULL DEFAULT false;
ALTER TABLE xz_portal_sessions ADD COLUMN IF NOT EXISTS android_arrival_counted boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS android_tz_platform_arrivals (
  day date PRIMARY KEY,
  total bigint NOT NULL CHECK(total>0)
);

-- This guest trial is separate from all member and admin identities.
CREATE TABLE IF NOT EXISTS mt_guest_ip_secret (
  singleton boolean PRIMARY KEY CHECK (singleton),
  secret text NOT NULL
);
INSERT INTO mt_guest_ip_secret (singleton, secret) VALUES (true, gen_random_uuid()::text)
  ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS mt_guest_ip_trials (
  ip_key text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);

ALTER TABLE mt_guest_ip_trials ADD COLUMN IF NOT EXISTS retry_ready boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS mt_guest_trial_retests (token_hash text PRIMARY KEY, claimed_by text);
INSERT INTO mt_guest_trial_retests (token_hash) VALUES ('5838064037ed3dc9693616ad302515a3e588b85902ca114ccfaa12bf99efb0ed') ON CONFLICT DO NOTHING;
INSERT INTO mt_guest_trial_retests (token_hash) VALUES ('f84f836cc8fdfa0c1f36b5ea536e08c5d08708f17af30b08526c4c54fbedbb40') ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS sports_login_devices (
  id text PRIMARY KEY, username_key text NOT NULL, grant_id text NOT NULL,
  device_hash text NOT NULL, label text NOT NULL, check_code text NOT NULL,
  requested_at bigint NOT NULL, approved_by text, approved_at bigint,
  valid_until bigint NOT NULL, session_hash text UNIQUE, session_until bigint,
  last_login bigint, UNIQUE(username_key,device_hash)
);
CREATE INDEX IF NOT EXISTS sports_device_expiry ON sports_login_devices(valid_until);

-- Access to shared sports pages only. No member identity or provider credentials.
CREATE TABLE IF NOT EXISTS sports_view_passes (
  token_hash text PRIMARY KEY, view_id text NOT NULL UNIQUE,
  username_key text NOT NULL, grant_id text NOT NULL, valid_until bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS sports_view_expiry ON sports_view_passes(valid_until);

CREATE TABLE IF NOT EXISTS xz_staff_sessions (
 token_hash text PRIMARY KEY, username_key text NOT NULL, grant_id text NOT NULL,
 valid_until bigint NOT NULL, password_version text NOT NULL
);
CREATE TABLE IF NOT EXISTS xz_staff_attempts (
 bucket bigint PRIMARY KEY, attempts integer NOT NULL
);

-- Last verified, open pregame quote for each regional full-game market.
CREATE TABLE IF NOT EXISTS regional_pregame_prices (
  league text NOT NULL CHECK (league IN ('NBL','KBL')),
  home text NOT NULL,
  away text NOT NULL CHECK (away <> home),
  tip timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('spread','total','moneyline')),
  observed timestamptz NOT NULL CHECK (observed < tip),
  quote jsonb NOT NULL,
  PRIMARY KEY (league,tip,home,away,kind)
);
