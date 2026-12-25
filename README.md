# Claude Analytics Dashboard

**Will I last the week? Am I on the right plan? Where do my tokens go?**

A local dashboard for your Claude Code subscription. It reads the transcripts
Claude Code already writes on your machine, forecasts your 5-hour and weekly
limits, and shows where the usage goes. Nothing leaves your machine.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img alt="Overview tab: weekly and 5-hour limits with their projection at reset, and the budget pacing chart for the week" src="docs/screenshots/overview-light.png">
</picture>

## Contents

- [Highlights](#highlights)
- [Install](#install): [Node](#node), [Docker](#docker), [Limit readings](#limit-readings)
- [Tour](#tour)
- [Taskbar widget (Windows)](#taskbar-widget-windows)
- [Privacy](#privacy)
- [Good to know](#good-to-know)
- [Contributing](#contributing)

## Highlights

- **Limit forecasts**\
  Your weekly and 5-hour %, where they'll land at reset, and the active work time left.
- **Budget pacing**\
  This week against an even pace, and the room left per day.
- **Value for the price**\
  What your usage would cost at API prices, against what your plan cost for the same days.
- **Plan fit**\
  Whether Pro, Max or Ultra would have fit your last weeks.
- **Taskbar widget**\
  Both limits at a glance on Windows, always visible.
- **Something to show**\
  An image of any period to paste in a chat, your year in review, and achievements.
- **Costs no usage**\
  It never calls Claude, so it uses no tokens and doesn't count toward your limits.
- **Private by design**\
  Never stores message content beyond a short title from a conversation's first prompt; Hide names for screenshots.
- **Accessible**\
  Light and dark themes; every chart value shows on hover, focus or tap.

## Install

Pick Node or Docker, not both: each runs the same dashboard at <http://localhost:4747>.

### Node

Requires Node ≥ 22.18, on Windows, macOS or Linux.

```sh
npm install -g claude-analytics-dashboard
claude-analytics-dashboard setup
```

`setup` adds a hook to Claude Code that keeps the dashboard running whenever you
use Claude Code, and opens it at <http://localhost:4747>. The hook uses none of
your usage and adds nothing to your conversations.

- **Update:** the dashboard shows a bar when a newer version is out; its Update now
  button installs it and restarts the dashboard. Or run
  `npm install -g claude-analytics-dashboard@latest`, then
  `claude-analytics-dashboard start --background --no-open`.
- **Uninstall:** delete the Stop hook that posts to `localhost:4747/api/hook` from
  `~/.claude/settings.json` (or it restarts the dashboard), then run
  `claude-analytics-dashboard stop` and `npm uninstall -g claude-analytics-dashboard`.
- **Other commands:** `claude-analytics-dashboard` alone runs it in the terminal
  (Ctrl+C stops it); `install-hook` prints the hook (`--apply` adds it).
  `CCA_PORT` changes the port.

Your history lives in `~/.claude-code-analytics/` (`CCA_DATA_DIR` changes it). It
survives updates and uninstalls, and keeps your messages after Claude Code deletes
its old transcripts.

### Docker

Needs only Docker (Docker Desktop on Windows and macOS), on x64 or ARM.

```sh
mkdir claude-analytics-dashboard && cd claude-analytics-dashboard
curl -fsSLO https://raw.githubusercontent.com/Pierre-Demessence/ClaudeAnalyticsDashboard/main/docker/compose.yaml
docker compose up -d
```

In PowerShell, type `curl.exe`. The dashboard answers at <http://localhost:4747>,
imports your transcripts every minute (no hook needed) and restarts with Docker.

- **Update:** the dashboard shows a bar when a newer version is out, with these steps.
  Or run `docker compose pull`, then `docker compose up -d`.
- **Uninstall:** `docker compose down`.
- **Linux:** create `~/.claude-code-analytics` before the first `up`. If your user
  id isn't 1000, add `user: "<uid>:<gid>"` under `dashboard` in the compose file.

### Limit readings

The forecasts need your current % of each limit, set in the Calibration tab:
type in what `/usage` shows from time to time, or turn on the usage endpoint in
Settings (opt-in; Claude Code's undocumented endpoint, called with your login token, see
[Privacy](#privacy)), which reads the same numbers every 15 minutes. Everything
else works without readings.

## Tour

Fourteen views, in a side menu with two groups. **Limits** holds Overview, Weeks, 5-hour
sessions, Plans and Calibration; **Usage** holds Tokens, Activity, Projects, Models, Conversations,
Tools, Insights, Year in review and Achievements.
**Overview**, pictured at the top, shows both limits with their projection at reset, the
room left a day, and this week's cost and top projects.

<table>
  <tr>
    <td width="50%">
      <b>Tokens</b>: your usage against the period before, by day, model, project and branch, its value against your plan's price, and a CSV download.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tokens-dark.png">
        <img alt="Tokens view: six headline figures with their change, tokens per day by model, the API value against the plan's price, and the ranking of projects and branches" src="docs/screenshots/tokens-light.png">
      </picture>
    </td>
    <td width="50%">
      <b>Activity</b>: your streaks and busiest day, a calendar of the past 12 months, and when you work by hour and weekday.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/activity-dark.png">
        <img alt="Activity view: active days, streaks and records, a calendar of the past 12 months, and the hours you work by weekday" src="docs/screenshots/activity-light.png">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <b>Weeks</b>: each week day by day, its peak, and what you'd have used without the limit.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/weeks-dark.png">
        <img alt="Weeks view: the peak of each week against the limit, and the week list with the cost of each day" src="docs/screenshots/weeks-light.png">
      </picture>
    </td>
    <td width="50%">
      <b>Plans</b>: which plan would have fit your recent weeks, and what it would cost.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/plans-dark.png">
        <img alt="Plans view: the best plan for the last 10 weeks, and Pro, Max and Ultra compared on them" src="docs/screenshots/plans-light.png">
      </picture>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <b>Calibration</b>: your limit readings, how well the forecasts fit them, and your plan history.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/calibration-dark.png">
        <img alt="Calibration view: the weekly limit per $100 of usage over time, the fit of the forecasts, and the limit readings" src="docs/screenshots/calibration-light.png">
      </picture>
    </td>
    <td width="50%">
      <b>5-hour sessions</b>: each session of the last 7 days on its day, and the rate limits hit.
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/sessions-dark.png">
        <img alt="5-hour sessions view: the sessions of the last 7 days, each as a block on its day, and the session list" src="docs/screenshots/sessions-light.png">
      </picture>
    </td>
  </tr>
</table>

The other usage views: **Projects** (every project, with its tokens, cost, cache hit and a CSV
download), **Models** (each model's share of your prompts, subagents, tokens and API cost, version
by version, and how much of your limit an hour on one uses against another), **Conversations**
(every conversation, with search, sorting and how their sizes spread), **Tools** (how often each
tool fails and why, which kinds of shell command fail, how many calls your prompts take, the lines
changed, what each skill and slash command used and where the output goes) and **Insights** (what to
change, such as long pauses or large tool results, with what each one cost you, then your cache hit,
what stays in your context and what was far above your usual).

Pick a project to see its daily usage, branches and largest conversations. Pick a conversation to
see its calls for the main agent and each type of subagent, with its compactions, tools and skills,
and a grade from A to F for its cache use.

**Year in review** sums up a calendar year on one page: every day, the models, projects and hours
behind it, and the kind of user that makes you. **Achievements** gives bronze to diamond
medals for everything you have done, with the day you reached each and what the next one takes.

**Share**, on Tokens, Year in review and Achievements, makes an image to copy into a chat or download.
The year has five: the year itself, your kind of user, its top projects, its hours and its numbers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/share-dark.png">
  <img alt="A shared image of the last 4 weeks: its tokens, conversations and active days, a bar per day by model, and the current streak" src="docs/screenshots/share-light.png" width="600">
</picture>

The usage views and Weeks show the dates picked in the title row; the usage views share one range,
and Weeks keeps its own. Tokens, Activity, Projects, Conversations, Tools and Insights can be
filtered by project, model and branch, and switched from tokens to API dollars; Models filters by
project and branch. Your plan, Settings, Hide names and the theme are in the menu at the foot of the
side menu. On a narrow window the dashboard opens on Summary, with a bottom bar of Summary,
Conversations and Browse; Browse lists every other view with its current value and searches your
projects and conversations.

## Taskbar widget (Windows)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/widget-dark.png">
  <img alt="Taskbar widget: 5-hour usage at 26% resetting in 4h30m, weekly usage at 29% resetting in 5d03h" src="docs/screenshots/widget-light.png" width="300">
</picture>

Both limits next to the clock, with the time to reset. It shrinks as your windows'
buttons fill the taskbar; rest the pointer on it to see everything. Click to open
the dashboard; right-click for "Start with Windows" and "Quit". Drag it off the taskbar
to make it a small card on top of your windows, on any monitor; drop the card on the main
taskbar to put it back. It hides while something is full screen. Untick "Always on top" in the card's
menu to let windows cover it; Alt+Tab, or starting the widget again, brings it back.
It shows the data of the running dashboard, npm or Docker.

Download `cca-widget.exe` from the
[latest release](https://github.com/Pierre-Demessence/ClaudeAnalyticsDashboard/releases/latest),
put it somewhere it can stay, and run it. Windows SmartScreen asks once, since the
exe is not signed: choose "More info", then "Run anyway". To update, quit it and
replace the exe.

When the widget keeps showing offline,
`%LOCALAPPDATA%\Claude Analytics Dashboard Widget\widget.log` says why.

## Privacy

Everything runs locally. The network calls are the usage endpoint, only once you
turn it on, and a daily check for a newer version.

| Path | What is used | When |
| --- | --- | --- |
| `~/.claude/projects/**/*.jsonl` | Token counts, model, session and subagent ids, working directory, branch, tool names and sizes, skill and slash command names, conversation titles (the name set with `claude --name` or `/rename`, Claude Code's own title, or else the first 80 characters of the conversation's first prompt), and the times of rate-limit hits, overloads and compactions; which tool calls failed and the kind of failure, interruptions, lines added and removed by edits, the kind of each shell command (test, build, git, …) and the id of the prompt each call belongs to. Never message content beyond that title, nor tool inputs; error texts, commands and diffs are read but never kept. | Every collector run |
| `~/.claude/projects/**/*.meta.json` | A subagent's type, never its description. | Every collector run |
| `~/.claude.json` (or `~/.claude/.claude.json`) | `subscriptionCreatedAt` only (the day your subscription started, unless the plan history sets it), never the email or account ids. | Every collector run |
| `~/.claude/.credentials.json` | The OAuth access token, its expiry, the plan type and rate-limit tier. | Only with the usage endpoint on |
| The usage endpoint's answer | The weekly and 5-hour percentages with their reset times, Claude Code's share of the week, and the weekly caps on single models (name, % used, size). Nothing else in it is kept. | Only with the usage endpoint on |
| `~/.claude/settings.json` | Read and edited, with a backup, to add the hook. | Only when you run `setup` or `install-hook --apply` |

The token is held in memory, sent only to
`https://api.anthropic.com/api/oauth/usage`, and never logged, stored or
refreshed. The whole client is [`src/collector/endpoint.ts`](src/collector/endpoint.ts).
The check, for a global npm install and the Docker image only, sends one anonymous GET to
`https://registry.npmjs.org/claude-analytics-dashboard/latest` at start and then once a
day, and keeps the answer in memory. Turn it off with "Check for new versions" in Settings.
The Docker setup listens on `127.0.0.1` only and mounts `~/.claude` read-only.

Hide names, in the menu at the foot of the side menu, masks project names, paths,
branches and conversation titles, for sharing screenshots. A shared image is made in your
browser and sent nowhere, and has its own Hide names switch.

## Good to know

- Usage is priced at public API rates, as a common unit across models; plan
  limits are assumed to scale with those prices.
- Only this machine's transcripts count. claude.ai chat shares your limits: the
  usage endpoint tells it apart, otherwise it counts as Claude Code.
- Other plans' figures are estimates from Anthropic's advertised limits.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Built with Vite, React and TypeScript,
scaffolded with [create-corniflex](https://github.com/Pierre-Demessence/create-corniflex);
the widget is Rust.

## License

[MIT](LICENSE)
