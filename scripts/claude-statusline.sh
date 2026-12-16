#!/bin/sh
# Hub IA · Claude Code status line (ADR-0011).
# Claude Code passes the session JSON on stdin; since it carries the account's
# rate limits (5-hour and 7-day windows), this script saves them to
# ~/.hub/claude-usage.json for Hub IA and prints a short status line.
# It never reads or touches credentials.
input=$(cat)
dir="$HOME/.hub"
usage=$(printf '%s' "$input" | jq -c --argjson now "$(date +%s)" '
  if (.rate_limits.five_hour // .rate_limits.seven_day) then
    {five_hour: .rate_limits.five_hour, seven_day: .rate_limits.seven_day, updated_at: $now}
  else empty end' 2>/dev/null)
if [ -n "$usage" ]; then
  mkdir -p "$dir"
  printf '%s\n' "$usage" > "$dir/claude-usage.json.tmp" && mv "$dir/claude-usage.json.tmp" "$dir/claude-usage.json"
fi
printf '%s' "$input" | jq -r '
  def pct(w): if w then "\(w.used_percentage | floor)%" else "—" end;
  [ (.model.display_name // "Claude"),
    (if .rate_limits then "5h \(pct(.rate_limits.five_hour)) · 7d \(pct(.rate_limits.seven_day))" else empty end)
  ] | join(" · ")' 2>/dev/null
