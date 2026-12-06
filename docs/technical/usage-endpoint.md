# Usage endpoint

The dashboard's readings of the plan limits come from
`GET https://api.anthropic.com/api/oauth/usage`, the undocumented endpoint behind
Claude Code's `/usage` and claude.ai's Settings > Usage. Its answer holds each bar
of that page (the 5-hour session, the week, a model's cap inside the week) with
its % used and reset time, the week split by product, and the state of paid usage
past the limits. `parseUsageResponse` (`src/collector/endpoint.ts`) reads a few of
these fields; this doc maps all of them, so a change to the parsing starts from
what the answer holds. `FULL_RESPONSE` in `src/collector/endpoint.test.ts` is a
whole answer with made-up values.

The request, its User-Agent and its throttle are in `AGENTS.md` ("Invariants"). A
field the collector starts reading is added to the README's "Privacy" table.

## Reading the values

- **Percentages** run from 0 to 100. A field without `_precise` is rounded **up** to
  a whole number (3.1 reads 4); its `_precise` twin has one decimal.
- **Times** are ISO 8601 in UTC with sub-second jitter: the same reset reads
  `19:59:59.835` in one field and `20:00:00.835` in another. `roundToMinute`
  removes it.
- **Status** in the tables: *confirmed* means checked against Settings > Usage at
  the time of the call; *inferred* means read from the name and the values only.
  Fields shown as null are null on a Max 5x account; other plans may fill them.

## Limits

| Field | Holds | Status | Read |
| --- | --- | --- | --- |
| `five_hour.utilization`, `utilization_precise` | % of the 5-hour session limit used ("Current session") | confirmed | `utilization_precise`, else `utilization` → `fiveHour` |
| `five_hour.resets_at` | When the session window ends | confirmed | → `fiveHourResetsAt` |
| `seven_day.utilization`, `utilization_precise` | % of the weekly all-models limit used ("This week") | confirmed | `utilization_precise`, else `utilization` → `weekly`; required (either one) |
| `seven_day.resets_at` | When the week ends | confirmed | → `weeklyResetsAt`; required |
| `five_hour.*`, `seven_day.*`: `limit_dollars`, `used_dollars`, `remaining_dollars`, `locked_reason` | Null. Likely a limit set in dollars, and why a limit is locked | inferred | no |
| `limits[]` | One entry per bar of Settings > Usage, in the page's order | confirmed | the `weekly_scoped` entries → `modelCaps` |
| `limits[].kind` | `session`, `weekly_all` or `weekly_scoped` (a cap on one model inside the week) | confirmed | `weekly_scoped` picks the caps |
| `limits[].group` | `session` or `weekly`: which window the entry resets with | confirmed | no |
| `limits[].percent`, `percent_precise` | % of that entry's own limit used; for `weekly_scoped`, of the model's cap, not of the week | confirmed | a scoped entry's `percent_precise`, else `percent` → `modelCaps[].percent` |
| `limits[].resets_at` | The entry's reset time, the same as its window's | confirmed | no |
| `limits[].scope` | Null, or what a scoped cap applies to: `model` (`display_name` `Fable`, `id` null) and `surface` (null) | confirmed for `model` | `model.display_name` → `modelCaps[].model` |
| `limits[].severity` | `normal` at low use; likely another value near the limit (unseen) | inferred | no |
| `limits[].is_active` | True on the session entry only, with both limits far from full; meaning unknown | unknown | no |
| `weekly_scoped_shares[]` | One per scoped cap: `limit_index` (its entry in `limits`), `used_percent_of_weekly` (its use as a % of the weekly limit, the lighter start of the weekly bar; likely rounded up), `allowance_percent_of_weekly` (the cap's size: 50 for Fable on Max) | confirmed | `allowance_percent_of_weekly` of the entry whose `limit_index` is the cap's index in `limits` → `modelCaps[].allowance` |
| `seven_day_opus`, `seven_day_sonnet` | Null. Per-model weekly windows, replaced by `limits` | inferred | no |
| `seven_day_oauth_apps`, `seven_day_cowork`, `seven_day_omelette`, `omelette_promotional` | Null. Separate weekly windows for other apps and products | inferred | no |

## The week by product

| Field | Holds | Status | Read |
| --- | --- | --- | --- |
| `seven_day_breakdown.as_of` | When the split was computed, minutes before the call | inferred | no |
| `seven_day_breakdown.window_started_at` | The week's start: `seven_day.resets_at` minus 7 days | inferred | no |
| `seven_day_breakdown.rows[].key`, `display_name` | `claude_code` (Claude Code), `chat` (Chats), `cowork` (Cowork), `other` (Other) | confirmed | `claude_code` row |
| `seven_day_breakdown.rows[].percent` | The product's share of the week's usage; the rows add up to 100 | inferred | `claude_code` → `claudeCodeShare` |
| `seven_day_breakdown.rows[].percent_of_limit` | The same share as a % of the weekly limit (a product with all of a 30% week reads 30) | inferred | no |

## Paid usage past the limits

Usage credits ("Usage credits cover you when you hit your plan limits") are off
on the account the fields come from, so most values are null.

| Field | Holds | Status | Read |
| --- | --- | --- | --- |
| `extra_usage.is_enabled`, `user_disabled`, `spend_limit_reached`, `credits_ever_enabled` | Booleans: credits on, turned off by the user, spending cap reached, ever turned on | inferred | no |
| `extra_usage.credits_can_pay` | `no` while off | inferred | no |
| `extra_usage.monthly_limit`, `used_credits`, `utilization`, `currency`, `decimal_places`, `disabled_reason`, `daily`, `weekly` | Null while off | inferred | no |
| `spend.used` | Amount spent: `amount_minor` in the currency's smallest unit, `currency` (`USD`), `exponent` (2: divide by 100) | inferred | no |
| `spend.percent`, `severity`, `enabled`, `can_purchase_credits`, `can_toggle` | % of the spending cap used, its level, and switches | inferred | no |
| `spend.disclaimer` | The settings page's sentence about credits, with a help link | confirmed | no |
| `spend.limit`, `cap`, `balance`, `auto_reload`, `spent`, `disabled_reason` | Null while off | inferred | no |
| `usage_credits_settings_path` | Null. A link to the credits settings | inferred | no |

## Other fields

| Field | Holds | Status |
| --- | --- | --- |
| `member_dashboard_available` | False. Likely a team plan's admin view | inferred |
| `pace`, `indicator`, `message_limit`, `usage_scopes`, `promo_credits` | Null; meaning unknown | unknown |
| `tangelo`, `iguana_necktie`, `nimbus_quill`, `cinder_cove`, `copper_kite`, `brass_thimble`, `harbor_lantern`, `maple_sundial`, `wattle_ember`, `amber_ladder`, `granite_teacup`, `amber_cistern`, `amber_cistern_offer`, `juniper_tide`, `cedar_ember`, `starry_waterfall`, `amber_gauge` | Null. Code names of features not live on the account | unknown |
