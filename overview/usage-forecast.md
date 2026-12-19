## What you get

Your Claude Code and Codex limits wherever you look in bb, each coloured by whether it lasts to its reset.

- **Page header.** The open thread's 5-hour and weekly windows at the top right, with the time to the 5-hour reset: «5H 4h 41m 97%  W 61%». Styles: numbers, bars, forecast first («out 14:20») or every provider by its icon. On a phone: a dot and the worst percent.
- **Sidebar icon.** Two rings (5-hour outside, weekly inside) or one ring for the worst window.
- **Band above the composer.** One row of bars while all is calm. When a window will not last or the context passes 80%, a headline, an auto-compact switch and a Compact button join it. Expanded: every window with a pace note, the context breakdown, other providers and token totals.
- **Floating widget.** Optional panel at the right edge: big numbers or a line per provider; folds to a badge.
- **Limits card.** The header and the sidebar icon open a card with every provider's windows, one tab per host: rows with bars, or big numbers. Refresh, style, settings.
- **Codex reset credits.** The limits card and the band show how many Codex limit-reset credits are left and redeem one only after you confirm.
- **Context card.** On the desktop, the thread context card shows the fill in tokens, the breakdown, Compact and the thread's auto-compact mode.
- **Tokens.** A home page widget (can be turned off): bb threads' tokens for All, 30d, 7d or Today with in, out and cache share, a daily heatmap, a table per agent, tokens per 1% of the weekly limit, an estimate at API prices and the top threads or projects, by period or limit window.

Indicators show the share left (default) or used; «How it looks» in settings previews each widget.

## How the forecast works

The server polls bb for limits every 2 minutes (1–10; 10 when idle) and right after a turn, even with every client closed. The forecast extends the window's pace once 5 % has passed and learns from the last eight windows. A window without a forecast stays grey; amber means tight or will not last, red means it runs out soon or is used up.

## Several hosts

Each connected host is polled on its own, with its own forecast; a thread shows its host's limits.

## Account pool

Off by default. With bb's Account Pooler, the limits card gets a Pool tab with each pooled account's windows. As the first tab, it also feeds the header, band, icon and widget with each provider's freest account.

## Push notifications

At 90 % of a window used (configurable) the server sends one push through bb's push-notifications plugin, and one more when it runs out. Also when the pace says it won't last, and when it is back. On by default.

## Auto-compact

Off by default. When on, the server compacts a thread that goes idle with its context at or above the threshold (80 % by default, 50–95). It never interrupts a turn and can wait until just before the prompt cache expires. The threshold (a percent of the working context limit) is set per thread, per provider or globally.

For a provider that cannot compact (custom ACP agents), an optional setting asks the agent for a summary, clears the context and sends the summary back. Nothing is cleared without a summary.

## CLI and agents

`bb usage-forecast` prints every provider's limits and a thread's context, compacts a thread, sets its auto-compact mode and redeems a Codex reset credit. `bb usage-forecast headroom` tells an agent which provider has room left until its reset. Agents in bb get it as a skill.

## Requirements

Limits appear only for providers that report them to bb: today Claude Code and Codex. Codex reports only the context total.

## Privacy

All limits come from bb itself; Codex reset credits come from the host's own Codex. The plugin reads no provider credentials. Account e-mails and keys are never stored. The cost estimate downloads LiteLLM's public price table from GitHub daily (can be turned off).

Source and issues: https://github.com/ponomr/bb-plugin-usage-forecast
