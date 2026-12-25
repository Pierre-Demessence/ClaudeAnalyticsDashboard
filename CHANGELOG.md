# Changelog

Noteworthy changes for users. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.7.2]

### Added

- Models, in the Usage menu and the phone's Browse, shows each model's prompts, subagents, tokens, API cost and versions.
- The By model card of Tokens has an All models link to it.

### Changed

- Model ratios moved from Calibration to Models, where they follow the dates, project and branch you pick.

## [0.7.1]

### Added

- Share, on Year in review, makes a fifth image: your kind of user.

### Changed

- Year in review gives everyone a kind of user in its own section, picked by what stands out most, with up to two more traits.
- The Hours chart of Year in review and its image no longer highlight the hours of your kind of user.

## [0.7.0]

### Added

- Achievements, in the Usage menu and in the phone's Browse, gives bronze to diamond medals for everything you have done, with the day each was reached and what the next one takes.
- Year in review, in the Usage menu and in the phone's Browse, sums up a calendar year on one page, with four images to share: the year, its top projects, its hours and its numbers.
- Share, on Tokens, Year in review, Achievements and in the phone's My dashboard menu, makes an image to copy or download, with its own Hide names switch.
- A refresh icon beside the version in the My dashboard menu checks for a new version right away, instead of waiting for the daily check. The icon appears only where the dashboard checks for updates.
- Projects lists every project of the period with its conversations, active days, tokens, cost, cache hit and last active day, sorting on every column and a CSV download.
- On a phone, a Summary view shows the weekly and 5-hour use, this week's tokens, output, conversations and your streak, then your three latest conversations.
- On a phone, a Browse view lists the Limits and Usage views with their current values ("62% · cap likely", "1.72bn in 4 weeks", "12-day streak"), and searches all your projects and conversations.
- Tokens opens on input, output, cache read, cache write, conversations and prompts, each with its change against the previous period and a trend line that names a day under the pointer or a tap.
- A button on Tokens' daily chart downloads the range as a CSV file: tokens and API cost per day and model.
- The taskbar widget can leave the taskbar: drag it out to make it a card you can put anywhere, and drop it on the taskbar to put it back. It stays on top and hides while something is full screen; untick "Always on top" to let windows cover it, and bring it back with Alt+Tab or by starting the widget again.
- Tokens' chart marks Claude Code upgrades on its weekly bars too.
- Tokens ranks the period's tokens by model, project, branch, entrypoint and Claude Code version.
- Activity shows your active days, current and longest streak, busiest day and hour, and a calendar of the past 12 months.
- A day blocked by the weekly limit keeps your streak going, and shows striped in Activity's calendar.
- Calibration says when a model newer than the price list is counted at an older model's price.
- Forecasts, time left, Calibration and Plans count Anthropic's 2× usage offer (21 December to 3 January), and its end.
- Tokens, Activity, Projects, Conversations, Tools and Insights can be filtered by project, model and branch; on a phone, from a Filters button.
- A Tokens | API $ switch shows Tokens, Activity, Projects, Conversations, Tools and Insights in dollars at API prices.
- Tools opens on your tool calls, the share that failed, calls per prompt and lines changed, each compared with the previous period.
- Tools lists every tool with its calls, failures and output; point at or tap one to see why its calls failed.
- Tools shows why calls fail, which kinds of shell command fail, and how many calls your prompts take, with how often you interrupted.
- Conversations lists every conversation of the period, with search, sorting on every column and a view of how their sizes spread.
- Picking a conversation opens its page: its figures, the size of each call for the main agent and each type of subagent, its compactions, tools and skills.
- A conversation's page shows how many calls of each tool failed; point at or tap one to see why.
- On a phone, Browse's Tools row says the share of your tool calls that failed in the last 4 weeks.
- Picking a project, on Projects or on Tokens, opens its page: figures, daily use, branches and largest conversations.
- Insights opens on What to change: what long pauses, model switches, large tool results, small prompts and a project that reads little from the cache cost you, with a link to where it cost the most.
- Insights shows your cache hit day by day against your usual one, what the cache writes cost and why they were written, in place of Cache efficiency.
- Insights shows what the same usage would have cost without the cache, and on Opus.
- Insights lists the conversations and calls far above your usual, each with why; picking one opens its conversation.
- Insights shows the size of your conversations' first prompt over time, and how it changed.
- Insights shows what each tool's results added to the context, and how much of it was read again.
- Insights says when Claude was overloaded, and how many times.
- A conversation's page grades its cache use from A to F, with the share of its cost lost to writing the cache again.
- On a phone, Summary names this week's biggest lever, and Browse shows the number of tips beside Insights.

### Changed

- The taskbar widget shrinks to the room your windows' buttons leave; rest the pointer on it to see everything.
- Tokens' daily chart counts tokens rather than dollars and shows every day up to today; the range sets days or weeks, with no switch.
- When you work, on Activity, counts tokens rather than dollars.
- The collector also records which tool calls fail and why, interruptions, lines changed and the kind of shell commands, as counts and labels only; its next run reads every transcript once more.
- The side menu has two groups, Limits and Usage, and the usage views are Tokens, Activity, Projects, Conversations, Tools and Insights. The Costs tab is gone: its figures join Tokens, its tables move to Projects, Conversations and Tools, and a `#/costs` bookmark opens Tokens.
- Tokens holds the daily chart by model, Activity keeps When you work, Where output goes is on Tools, and Who spends it is on the new Insights view.
- Insights replaces Cost per message and Where context grows with Far above your usual and What stays in the context.
- Who spends it, on Insights, counts tokens rather than dollars, lists effort levels and subagent types with their amounts, and no longer splits by entrypoint.
- Skills and commands, on Tools, shows in how many prompts each one ran, and counts all its tokens rather than its output alone.
- On Tokens, Value for the price is one card with the API value and what the plan cost for the same days; the % of the weekly limit stays on Overview.
- The 5-hour sessions are a view of their own in the Limits group, no longer on Activity. They show 7 days at a time, opening on the 7 days ending today, with arrows to step back; the date range does not apply to them.
- Conversations shows active time instead of the time from the first message to the last: pauses over 15 minutes no longer count.
- Conversations counts Calls where it said Messages, no longer names the skills each conversation ran, and its subagent share follows the Tokens | API $ switch.
- Projects no longer splits a project by model or branch, nor gives its share of the cost; Tokens ranks your tokens by model and by branch.
- On a phone, the dashboard opens on Summary, and the bottom bar holds Summary, Conversations and Browse in place of Overview, Tokens, Activity, Weeks and More. Every other view opens from Browse and has a Browse link above its title.
- Weeks keeps its own date range: picking one on a usage view no longer changes it, nor the other way round. The usage views open on Last 4 weeks instead of This week.
- With months of history stored, pages and the taskbar widget answer faster between collector runs.
- Tokens, Activity, Projects, Conversations and Tools can show Loading… for a moment the first time you open them.

### Fixed

- Opus 5.6 and Sonnet 5.6 are counted at their own prices; they were priced too high.
- When the weekly % falls partway mid-week and then keeps rising, the Weekly limit forecast no longer jumps far above 100%.
- In the first weeks after a plan change, the Weekly limit forecast no longer follows how much you worked on the old plan. After an upgrade it ran well below where the week ended.
- On a phone, going Back with the range list open no longer leaves it on screen, empty.
- With Hide names on, a project, branch or conversation keeps the same label on every view.
- On Weeks, Unused value no longer counts the room a free reset adds: a week that reached 100% before it shows none.

## [0.6.5]

### Added

- Every conversation gets a title: the name set with `claude --name` or `/rename` comes first, then Claude Code's own title, then the first line of the conversation's first prompt (80 characters at most). The next collector run reads every transcript once more to find them.
- The Subscription cost tile on the Costs tab breaks its amount down per plan behind its info icon: days, price per day and total.

### Changed

- The Unused value tile on the Weeks tab shows its share of the plan's price, such as "6% of $116".

## [0.6.4]

### Added

- On a global npm install, Update now in the update dialog installs the newer version and restarts the dashboard on it.
- The version at the foot of the user menu links to its release notes on GitHub.

## [0.6.3]

### Added

- A global npm install and the Docker image check npm once a day for a newer version; "Check for new versions" in Settings turns it off.
- The dashboard shows its version at the foot of the user menu. When a newer one is out, a bar (a card on the phone) says so, and its Update button opens the steps to install it.

## [0.6.2]

### Added

- "By project" on the Costs tab opens a project to what each of its git branches cost.
- "Most expensive conversations" names the skills and slash commands each conversation ran, under its title.

### Changed

- The top status bar is shorter: it no longer shows the cap time or the daily advice, a projection over the limit turns red beside Cap likely, and the 5-hour reset reads "in 3 h 45 min" with the clock time on hover.
- The Plans tab's what-if prices Fable at the Fable 5.2 price instead of Fable 5.1's.

### Fixed

- Claude Fable 5.2 messages cost their own API price, not Fable 5's: their dollar figures read 20% or more lower.
- All time no longer leaves your first week out of the Weeks and Plans tabs: the range starts when that week began.
- Tooltips in the Settings dialog now show in front of it instead of behind.
- Active use left per model and Model ratios count each subagent with its conversation's model, so Opus no longer looks heavier than it is.
- The taskbar widget finds a dashboard started on another port (`CCA_PORT` or `--port`), once both the widget and the dashboard are updated.
- "If you only use" Fable on the weekly card stops at Fable's own cap when that runs out first, and says so.
- "Where context grows" on the Tokens tab no longer reads too low: its token counts are about 1.7 times higher for current models, and a third higher for older ones such as Haiku 4.5.
- Refresh no longer fails with "A collector run is already in progress": it waits for that run to finish, then refreshes. After the Docker dashboard restarts in the middle of a run, Refresh waits about 20 seconds instead of failing for 2 minutes.

## [0.6.1]

### Changed

- The Overview's limit cards show the used % large in their first tile, with the verdict (On track, Tight, Cap likely) under it.
- On Ultra, the Overview drops the 5-hour session card: the Weekly limit card says there is no 5-hour limit, and This week sits beside it.
- Once 3 weeks of history exist, the weekly projection and cap time follow the weekdays and hours you usually work: Cap likely shows less often on weeks that end under the limit, and sometimes later on weeks that reach it.

## [0.6.0]

### Added

- The taskbar widget records in `widget.log` why it shows offline.
- The Activity tab's session list shows how high a session that hit its 5-hour limit would have gone without it.
- The Calibration tab shows the current week's own fit next to the overall one.
- The Weekly limit card shows the Fable cap, and the Calibration tab's readings get a Fable cap column.
- The Weeks tab shows what the weekly limit left unused at each reset was worth in plan money, per week and in total, and what the week in progress still has left. A week that hit the limit without reaching 100% keeps the value of what was left.
- The Plans tab's what-if moves the work of any model (Opus, Sonnet, Haiku or Fable) to any other, and shows the change in usage.

### Changed

- Weekly and 5-hour percentages are exact to one decimal, so they can read one point below claude.ai's.
- The dashboard has a new look: new colors in light and dark, the Figtree font, and restyled cards, buttons and toggles.
- Charts fill each model with a plain color instead of a pattern, and Fable is magenta. Stripes only mark an estimate (thin blue) or a limit hit (bold red, slanted the opposite way to the blue).
- The Overview gives the week's room left in % of the limit a day, with your pace so far, instead of dollars.
- The Costs tab lists your 20 most expensive conversations instead of 10, ten a page.
- The Costs tab opens with four figures for the chosen dates: the API value, the subscription cost for those days, the value for the price, and the conversations. They replace the "Subscription vs API prices" card, which counted from your billing dates.
- The tabs sit in a side menu with a status bar for your limits, and your plan, Hide names, the theme and Settings are in a menu at its foot. Settings opens as a dialog and confirms a save with a short message.
- Usage, Breakdown and Sessions are regrouped as Activity (usage, heatmap, sessions), Costs (what it cost) and Tokens (where the tokens go).
- Each history tab opens on its own date range, and the Default choice is gone.
- The Weeks tab's week list marks a week in progress, a free reset or a plan change with an icon only; its tooltip names it.
- The Weeks tab's week list drops the Messages and Source columns and the bar beside each peak, leaves an unused value of $0.00 empty, greys the week in progress's value instead of adding "left", and fits a 1280 px window without scrolling sideways.
- The Activity tab's 5-hour figures and session list follow the seven days shown on its timeline, ten sessions a page.
- The Activity chart marks a Claude Code upgrade with a small tick under its day, and the version shows when you point at that day. The When you work heatmap fills its card's height.
- The Overview shows each limit as a status tile and a reset tile, with your use left on each model beside them, and a new This week card with the week's cost, sessions and top projects. The model ratios are on the Calibration tab.
- The Overview's "If you only use" list no longer outlines the model of your latest message.
- The Tokens tab is grouped as Output and context, Cost and Cache, with its cards in pairs. The output table groups its rows under Text and Tool calls, the cache chart is a line per day around the 90% mark with its figures in four tiles, and one card splits the cost between the main agent, by effort level with a shade per level, and its subagents.
- The Weeks tab has summary tiles and a Peak per week bar chart with the median week and a short tooltip per week. Its list fits its card on one line per row, and marks plan changes, free resets and blocked sessions with small icons, their detail in a tooltip.
- The Plans tab recommends the cheapest plan that rarely blocks you, judged by the hours a month its limits would have kept you waiting, not by the weeks over the limit. It shows the best plan, one table of the plans with the recommended plan and your plan tagged, and a chart of each past week and the conversion check in the Weeks tab's style.
- Tooltips are shorter, and those that repeated what is already on screen are gone.
- The Calibration tab draws the limit drift as dots on a scale zoomed around your usual ratio, shows the fit as two tiles, and leaves out the source and Claude Code share columns when every reading has the same.
- The Calibration tab's Model ratios card names each model once: one row per heavier model, and one group of columns (hours, price, tokens per hour) per lighter one. The days measured show when you point at or tap the hours.
- The Calibration tab shows the collection status inside the Calibration card, and the readings table and its form take the whole width, so the "Weekly reset" field shows its full date and time.
- On a phone, the Overview names the parts of each limit bar in a row under it, and the pacing chart fits the screen.
- On a phone, the dashboard has a bottom bar with a More sheet, a range sheet and a My dashboard sheet, and long tables stack their rows.
- The Weeks and Activity tabs count a week or a 5-hour session at its limit as a limit hit, in red, even when its peak is an estimate (shown with "~"). A week whose readings stopped early at 100% shows 100%, not "~100%".
- The Tokens tab's "Who spends it" shows the surfaces as one split bar, like the main agent and subagents, and leaves out any part that rounds to 0%.
- The Weeks tab's week list shows the peak of a week that hit the limit in red instead of with a warning icon.
- The Activity tab's 5-hour sessions stand out more from the card, so the one you point at is easier to see.
- The Weeks tab draws a week whose usage restarted (a plan change or a free reset) as one bar per part, each on its plan with its own %, and names the restart under its date ("Pro → Max" or "free reset"). Each part has its own tooltip with its dates and times and its estimate without the limit, this week's parts before the reset included. The list shows each part's peak and estimate without the limit, such as "100% → 57%" and "136% → –", and the estimate no longer has a tooltip or a "≈". The Weeks and Overview tabs call a usage restart without a plan change a "free reset". The chart's legend reads "hit the limit (98% or more)".
- A 5-hour session blocked by a rate limit counts as hitting its limit, at 100%, in the Activity tab's figures, timeline and session list, the Weeks tab's session counts and the Plans tab's estimates. The Activity tab marks it with the blocked icon only.
- The Weeks tab shows a week's usage without the limit only when the limit stopped you, not for a week that only came close.
- The Weeks tab's Sessions column counts the blocked sessions only, not the weekly-limit hits, and says they are part of the sessions that hit the limit ("3 hit the limit, 2 of them blocked").

### Fixed

- The Overview's pacing chart names each weekday under its own day, and its labels no longer overlap the now line or each other.
- The taskbar widget no longer turns to offline while the Docker dashboard is running.
- Refresh is about twice as fast with the Docker dashboard.
- Refresh is faster with many conversations. A conversation picked up again after more than 3 days shows its new messages within the hour.
- The dashboard loads about five times faster, and a long history slows it far less.
- "Who spends it" names the type of subagents run by a workflow instead of "Unknown". The next refresh reads your conversations again once, which takes longer.
- The Docker dashboard and the npm one sharing your data on Windows no longer keep reading every conversation again, which kept a CPU core or more busy.
- An older Docker image or npm package sharing your data with a newer one stops collecting and says to update it, instead of slowing both down.

## [0.5.2]

Fixes the release process only: the dashboard, the widget and the Docker image are
the same as in 0.5.1.

## [0.5.1]

### Added

- Install with Docker alone, no Node needed: each release publishes an image on
  GitHub's container registry. See the
  [README](https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard#docker).

## [0.5.0]

### Added

- Install from npm: `npm install -g claude-analytics-dashboard`, then
  `claude-analytics-dashboard setup`. Works on Windows, macOS and Linux.
- The taskbar widget is a download: `cca-widget.exe` on the release page.

### Changed

- The app is renamed "Claude Analytics Dashboard". If you installed the widget
  from a clone, reinstall it and tick "Start with Windows" again.
- The 5-hour forecast lands closer to the final %.

## [0.4.0]

### Changed

- Anthropic's renamed plans: Max 5× is "Max" and Max 20× is "Ultra".
- Ultra is compared at 10× Pro instead of 20×, so its weeks look about twice as
  full on the Plans tab.
- Ultra accounts show no 5-hour limit, in the dashboard and the widget.
- The dashboard keeps collecting after a reboot, with no tab or widget open.

### Fixed

- "By skill or command" no longer lists `${name}` or `…`.

## [0.3.0]

### Added

- Forecasts keep working right after a plan change, before the new plan has
  readings of its own.
- The cache card counts subagents' cache flushes too.

### Changed

- The Plans tab recommends the smallest plan that holds your weeks, instead of
  calling it "too big".
- Conversations in a Claude Code worktree count under their repository, and
  those in temp folders under one "Temporary folders" project.

### Fixed

- The weekly forecast no longer underestimates heavy weeks.
- A week where your usage restarted (a plan change, a free reset) is no longer
  left out; the Weeks tab marks it.
- Past weeks and sessions show on the plan they ran on, so an upgrade no longer
  makes them look nearly empty.
- Forecasts and the plan comparison are more accurate after a plan change.
- Turning on the usage endpoint no longer resets the weekly forecast's typical
  pace.
- Sonnet 5.5 cache reads cost $0.10 per million tokens, not $0.20.
- Claude Haiku 5.5 is priced; it counted as $0.
- "All time" on the Subscription card no longer counts months before your
  oldest transcript.
- The plan comparison no longer counts the week of your oldest transcript as a
  light week.
- The weekly projection no longer leaves out up to half an hour of recent usage.
- "Active use left" is more accurate for rarely used models, and never longer
  than the time to the reset.
- The cache card's savings and flush costs are more accurate.
- The costliest messages spot pauses correctly when subagents are at work.
- A week no longer shows twice when its readings' reset times differ by a minute.
- A failed write no longer leaves a `.tmp` file in the data folder; old ones can
  be deleted.
- Prompts quoting a slash command no longer create skills like `${name}`.
- On a phone, the Weeks tab's median peak card no longer overflows.
- On the Sessions tab, the "now" line no longer crosses the current window's %.

## [0.2.0]

### Changed

- **The Claude Code hook needs the always-on Docker dashboard**, so checking out
  a branch can no longer run its code as you. **Run
  `npm run hook:install -- --apply` again**, and `npm run docker:up` after
  updating. Without Docker, opening the dashboard imports new transcripts.
- Settings are saved together, with Save and Discard; the limit thresholds move
  to an Advanced section.
- Turning on the usage endpoint asks for confirmation first.

### Added

- Edit when a plan period starts, from the plan history.
- Upgrades are billed as Anthropic invoices them; the Subscription card shows the
  credit for unused time.
- Billing starts at the first plan period when you set it by hand.

### Fixed

- Settings fields no longer lose focus while you type.
- Small fixes to the settings' Save bar and the plan period editor.

## [0.1.0]

First public version: limit forecasts, budget pacing, subscription vs API
prices, usage breakdowns, session and week history, plan fit, a Windows taskbar
widget and a Docker setup.

[Unreleased]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.7.2...HEAD
[0.7.2]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.7.1...v0.7.2
[0.7.1]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.5...v0.7.0
[0.6.5]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.4...v0.6.5
[0.6.4]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.5.2...v0.6.0
[0.5.2]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.5.1...v0.5.2
[0.5.1]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/releases/tag/v0.1.0
