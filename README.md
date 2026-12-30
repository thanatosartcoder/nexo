English · [Español](README.es.md)

<div align="center">

# Nexo

**A desktop app for working with several AI agents at once: they share context, split your quota between them, and you see your code as a city.**

[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-c98a5e)](LICENSE)
![Platforms: macOS · Linux untested](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Linux%20(untested)-6b7280)
![Node 22.16+](https://img.shields.io/badge/node-22.16%2B-3c873a)
![pnpm 11](https://img.shields.io/badge/pnpm-11-f69220)
![Tauri 2](https://img.shields.io/badge/tauri-2-24c8db)

![Nexo's code city: each building is a module of the repository, with the task list on the left](docs/images/city.png)

</div>

> **Language:** the app is available in English and Spanish. It follows your system language, and you can change it at any time in Settings → Language. Agents write to you in that language; code, documents and commits keep the language of the project.

## What is Nexo?

Nexo is a desktop app (macOS today; Linux on the way) that orchestrates the **official AI CLIs** you already use (Claude Code, Antigravity and OpenCode) on top of your repository:

- **One context for every agent.** Decisions, handoffs and notes live in a local Context Hub (an MCP server) that all agents read from and write to.
- **Use the quota you have left.** A router picks the model based on task difficulty and the remaining quota of each subscription. If one runs out, the task **passes the baton** to another provider with its full context.
- **Every task in its own worktree.** Agents work in `.hub/worktrees/<task>` (branch `hub/<task>`); you review the diff and merge or discard.
- **Your code as a city.** Each module is a building, streets are imports, and agents show up as workers at the buildings they are working on.

Nexo does not use API keys and never touches the OAuth tokens of your CLIs: it launches the official binaries you have installed, with your own subscriptions.

> Nexo used to be called "Hub IA", which is why the internal paths are still `~/.hub-ia`, `.hub/` and the `@hub/*` packages.

## Contents

- [Features](#features)
- [Requirements](#requirements)
- [Getting started (development)](#getting-started-development)
- [Packaging](#packaging)
- [Who it is for](#who-it-is-for)
- [Architecture](#architecture)
- [Data and privacy](#data-and-privacy)
- [Status](#status)
- [Contributing](#contributing)
- [License](#license)

## Features

### The code city

Nexo analyzes your repository and draws each module as a 3D building: height comes from lines of code, streets are the imports between modules, and agents appear as workers at the building where they are working. As you finish workflows you earn extra floors for your buildings.

- Map layers: activity over the last 30 days, modules without tests, complexity and agent failures.
- **X-Ray**: highlights the buildings and streets a task or branch touches.
- Language breakdown for the repo and for each building, minimap, search and **Follow agent**.
- **Enter** a large building to see it as a sub-city, and **Organize with AI** to group modules.

![The city with agents at work: scaffolding on buildings with running tasks and the workflow progress at the top left (simulated orchestrator)](docs/images/city-agents.png)

### Building plan: Constellation and Floor plan

From a building's card, **Plan** shows its files and how they import each other (the code graph from phase 17). Rooms are files (bigger when more important), corridors are imports, and doors lead to other buildings.

- **Constellation** (the default): a force-directed graph where each folder has its own color and the doors to other modules sit around the edge.
- **Floor plan**: the same graph drawn as an architectural plan, with a wing per folder.
- From a task, the plan marks which files the agent was given (the delivered plan) and which it edited (shown as edits).

| Constellation | Floor plan |
|---|---|
| ![Constellation-style plan of the desktop module: files as stars grouped by folder and doors to shared, ui, workflows and other modules](docs/images/plan-constellation.png) | ![Floor-plan-style plan of the desktop module: files as rooms inside the src and src-tauri wings, with doors to other modules on the edges](docs/images/plan-floor.png) |

The same index gives agents a building's **key files** when they start a task, plus three MCP tools (`key_files`, `find_files`, `related_files`) so they don't explore the repo blindly. In Settings → Code graph you can measure whether this reduces exploration.

### Tasks, Kanban and worktrees

- Type a task in the top bar, or paste a **Jira, GitHub Issues or Linear** link to import it.
- Drag-and-drop Kanban: To do → Running → In review → Done.
- Checklists in the description (`- [ ]`) with progress shown on the card.
- A detail view with live agent output, tokens, equivalent cost, a **terminal in the worktree** and an IDE-style diff (side by side or unified, with comments that are sent to the agent).
- Merge or discard the worktree; an agent can resolve merge conflicts.
- A **Worktrees** screen to open them, clean up orphans and check their status.

![Task Kanban with the columns To do, Running, In review and Done](docs/images/kanban.png)

### Quota-aware router and Hand off

- A cheap classifier gives each task a level from 1 to 5, and an **editable table** decides which model from each provider handles it.
- The router checks how much quota is left in each window (5 h and 7 d) and chooses accordingly; it can wait for the quota to reset instead of burning the fallback.
- When a provider reaches the threshold (95% by default), a 6-second notice appears and the task moves to another provider **with its context**. You can stay or undo the switch.
- **Hand off** by hand: switch models mid-task, leaving a note for the next agent.
- Weekly budget for anything that launches on its own (scheduled, per-commit or per-PR workflows).

| Subscription switch notice | Assignment table |
|---|---|
| ![Switch notice: Claude Sonnet at 95% of the session, the task will move to Gemini 4 Neon and the context travels through the Context Hub (simulated orchestrator)](docs/images/subscription-switch.png) | ![Model routing table: a Claude model and a Gemini model for each task level](docs/images/router.png) |

### Model priority and local AI

- **Priority chains**: each complexity level (1–5) has an ordered list of 1 to 5 models, from any provider. The router tries them in strict order and takes the first one that is installed and has quota left. **Restore defaults** brings back the built-in table, and a live **"would use now"** preview shows which model each level would pick at this moment.
- **Local AI**: point Nexo at any OpenAI-compatible server by URL (Ollama, LM Studio). A local model works as an **agent** through OpenCode and for **internal work** (classifying, summarising) through `/chat/completions`, so it can cost no quota at all.
- A **connection test** lists the server's models and checks that the model answers and follows a schema.
- **Machine-aware estimates**: Nexo reads your RAM and disk and tells you whether each model fits, and suggests **recommended models** with the matching `ollama pull` command.
- **Privacy warning**: if the URL is not local, Nexo warns that your prompts and code will leave your machine.
- Tip: Ollama's default context (4096 tokens) is too small for agent use. Start it with a larger one, for example `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`.
- **Gemini models are dynamic**: the list comes from `agy models`, with a built-in fallback list when the CLI is not available.
- **Doctor** adds checks for the local server, OpenCode, the local context size and chain steps that point to models that no longer exist.

### Settings by section, Lumi and the first launch

- **Settings in 7 sections**: a vertical sidebar replaces the single long page, and Nexo remembers the last section you used.
- **Lumi, the octopus mascot**: a small floating companion that sits in a corner of the window. Drag it to any corner, minimize it, or turn it off in Settings. It lifts out of the way on the PRs screen so it never covers the checks.
  - It shows **notification bubbles** for important events (a task finishing or failing, a CI check turning red, a provider switch with Undo) and has a **panel** with the recent history.
  - The panel includes a **"First steps" checklist** that ticks itself off as you use Nexo, with a small celebration for each step.
  - Lumi also appears in the code city (in a pond, handing work to buildings) and in empty screens.
- **Welcome 2.0**, shown on first launch: 6 animated steps. Hello; feature stories; your AIs orbiting, with **priority presets**; a mini city built from your project; a quick setup with a **live theme and language picker**; and a first step with **starter ideas**.
- **First exploration of a repository**: the first time you open a repo, Lumi explores it and a starter card suggests where to begin (**StarterCard**).
- The welcome and checklist texts live in **lazily loaded i18n namespaces**, so they cost nothing until needed.
- To see the welcome again, open devtools on a repo with no tasks and run `localStorage.removeItem('nexo:onboarding-seen')`.

### Lumi aware and auto mode

- **Lumi says what matters on each screen**: PRs ready to merge or failing, tasks awaiting approval, quotas, flows and the impact on the city. How much she talks is configurable (Settings → Lumi & automation).
- **"Send to an agent" on errors**: a failed CI check, a failed task, failed tests or a merge conflict show a button in Lumi's bubble. The agent fixes the error in its own isolated worktree and stops at **In review**. It never pushes, never merges and never comments on GitHub.
- **Optional auto mode**, off by default, with these controls:
  - a switch per error kind;
  - a daily cap per repo (default 3);
  - scope: only my PRs, or all;
  - a loop guard: a task relaunched by automation is not relaunched again when it fails;
  - a quota check before launching.
- **New settings section, "Lumi & automation"**: how much Lumi talks, the per-kind switches, the daily cap and the scope.

### The brand knot and a theme that reaches everything

- **One brand mark, the knot**: the app icon is the knot on bronze, and the tray and the in-app logo use the same mark.
- **The welcome opens with the knot**: it draws itself, a spark detaches and becomes Lumi, the spark travels through the steps, and a closing pulse lights up the logo.
- **The whole UI follows the chosen theme**: text, the logo accent, the terminals, the agent canvas, and the city's buildings, roofs, streets and minimap.
- **City labels never stack**: overlapping labels are hidden instead of piling up.
- **Toolbars wrap instead of overlapping** when the window is narrow.

### GitHub profiles on PRs and CI

- **GitHub photos everywhere on the PRs screen**: next to each PR in the list, in the PR header, on reviewers, reviews, comments, threads and commits. If a photo doesn't load you see initials in the theme accent; bots get a bot icon; teams show as text with a team icon.
- **Profile card on hover or focus**: name, bio, company, location, followers and repos, the yearly contribution graph in your theme's color, and "In this repo": PRs opened, merged and reviewed, median time to merge and CI green rate over their last 30 merged PRs.
- **When GitHub hides someone's contributions** (private org repos), the graph is rebuilt from the activity you can see: their PRs, commits in their PRs and reviews, labelled "visible to you".
- **Your own profile next to the PRs title**: photo, name and your contributions in the last year.
- Everything goes through your own `gh`; profiles are cached (1 h, repo activity 10 min) and only GitHub's avatar host is allowed in the app's security policy.

### Merge state follows the repository's rules

- **The merge label and the Merge button obey GitHub's branch protection** (`mergeStateStatus`): "Ready to merge" only when GitHub would allow it; otherwise "Behind {base}", "Blocked: approval required", "Blocked: required checks missing", "Draft", "Conflicts with base", "Non-required checks failing" or "Checking…". Merge is disabled when GitHub would refuse, and its tooltip says why.
- **Mark ready, update branch, back to draft**: a header button marks a draft as ready (`gh pr ready`) or brings a behind branch up to date (`gh pr update-branch`, optionally by rebase); "Back to draft" lives in the Review menu. Each one asks for a confirmation click and never runs automatically.
- **Lumi follows the same rules**: she says a PR is behind or blocked, suggests marking a green draft as ready, and only calls a PR ready when GitHub does.

### Supervised flows

- **Flows stop after each step for your review**: the «Supervised» switch, on by default when you apply a flow by hand, pauses after every agent step without spending tokens. Mark a step with «Pause after this step» (`pause: true`) to always stop there. Automations never pause unless a step is marked.
- **A checkpoint card shows what the step did**: what the agent did and left pending, the risks it saw, the files it changed with `+/−`, the test result and the tokens, plus «View step diff» for exactly that step's changes.
- **You decide how it continues**: approve with instructions for the next step, redo this step with your corrections, edit the next step's instructions or skip it. Comments on the step diff redo the step with them.

### Publish step

End a flow with a **Publish** step, or press **Publish…** on any task that has already run. Nexo prepares the pull request and waits for you.

1. In a flow, an agent reads the changes and writes a draft: title, description, commit message and branch name. From a task, Nexo prepares a basic one without spending tokens.
2. The card shows the draft, the target and the files. Edit what you want and untick what should stay out. Files that look like secrets (`.env`, keys) start unticked.
3. Press **Publish as a draft**. Only then does Nexo commit, push the branch and open the pull request as a draft, or update the one the branch already has.

If something fails, the card says at which step and keeps what was done: publishing again continues from there. When a git hook rejects the change, **Send to an agent** has it fixed and the card comes back.

- Nexo never forces a push, skips hooks or pushes to the target or to a protected branch.
- It publishes to the `origin` remote only. Pull requests from forks are not supported, and the step cannot go inside a parallel step.
- It uses your `gh` session, like the PRs screen.

### Browser testing

A Tester or custom step can open your app in a browser and check the task on screen. It is off by default.

1. Start your app as you always do. Nexo never starts it.
2. Set the address in **Settings → Code & git → Browser testing** (for example `https://my-app.test/login`), and tick **Use browser** on the flow step.
3. When the flow reaches that step, Nexo opens a browser window. **Log in yourself**, then press **It's ready, start**. No agent runs until you do.
4. The agent checks the acceptance criteria in that window and leaves a report with screenshots on the task.

**Test the task's own code.** Your usual address normally serves the main checkout, not the task's worktree. Give the task its own **Test address**. With Laravel Valet, link each worktree once: run `valet link my-app-task` inside the folder shown on the task, then use `http://my-app-task.test`. That folder needs its own dependencies and configuration.

Know before using it:

- The agent acts with **your** session and can change real data. Use a test account.
- Every other site is blocked. Add your CDN, Vite server or login provider under **Other allowed sites**.
- Automatic flows with these steps wait until someone confirms.
- Nexo stores no passwords, refuses addresses that contain them, and deletes the window's profile when the flow ends.
- It needs Google Chrome or Chromium; Doctor offers to download Chromium if there is none. It does not work through a proxy, in parallel steps or in Arena.

### A readable agent console

- **What it is doing, in plain words**: “Reads 7 files”, “Runs the tests”, “Looks at the page”, or why a command was not allowed, in the app's language. **Show details** prints the exact commands and messages. Works for older runs too.
- **Click a row to see more**: the files it read (each opens in your editor), the files it changed with their `+` and `−` (each opens in the changes view), the full command to copy, or the exact reason of an error. Older Gemini runs did not save the names of the files read.
- **A bar while a command runs**: with its elapsed time; on a commit it says git may be running the project's checks. There is no percentage because agents don't report one.
- **Large preview**: the task's `.md` files and images open inside Nexo when clicked, from the changes view too.
- **Summary and filters**: how many files it read and changed, how many commands it ran and what did not work, with **All**, **Changes** and **Problems** to go straight there.
- **Every tool call on its own styled line**: file edits in green with the path and a `+added −removed` line count, shell commands in amber, reads and searches dimmed, plus to-do progress, subagents and MCP tools.
- **The agent's markdown, formatted**: headings in the accent color, bold, inline code, bullets, quotes and fenced code blocks, instead of raw asterisks.
- **Expanded view**: a button on the agent output opens it at near full window size with a larger font; Esc closes it.

### Quotas and usage

Percentage used in each window, when it resets and whether you will make it at the current pace; a weekly report with what it would have cost through the API, first-attempt success and waste; and a quality and cost comparison by model and role. The **menu bar** icon shows your quotas without opening the window.

![Quotas and usage screen with the 5-hour and 7-day windows for Gemini and Claude (simulated orchestrator)](docs/images/quotas.png)

Claude's quota is read from Claude Code's status line, without spending tokens (ADR-0011). Doctor installs it in one click; by hand it needs `jq`:

```sh
mkdir -p ~/.hub && cp scripts/claude-statusline.sh ~/.hub/ && chmod +x ~/.hub/claude-statusline.sh
```

and in `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "~/.hub/claude-statusline.sh" }
```

### Workflows and the agent canvas

Workflows chain agents with roles (Planner, Implementer, Reviewer, Tester, Docs…), each with its own model, fallback and token cap. They are stored as YAML in `.hub/flujos/` (*flujos* is Spanish for workflows; the folder name is the same in both languages) and versioned with git.

- Four templates (Full feature, Quick bugfix, Safe refactor, Cross-review of a PR), plus generating a workflow from a description or **from your `CLAUDE.md`**.
- Human approval steps, conditions and retries, parallel steps, and the project's tests as a traffic light.
- Triggers: manual, by task level, by schedule, by commit on a branch, by CI failure and by pull request.
- The **canvas** shows the workflow as nodes (React Flow), with a token timeline and live progress.

| Workflow editor | Agent canvas |
|---|---|
| ![Editor for the "Full feature" workflow: steps with role, model, fallback and MCP tools, and the trigger and budget on the right](docs/images/workflows.png) | ![Canvas with the Planner, Implementer, Reviewer and Tester nodes connected to the Context Hub, and the token timeline](docs/images/canvas.png) |

### Context Hub: memory, prompts and rules

A local MCP server that Nexo connects to every agent, with 11 tools (`get_project_context`, `search_memory`, `save_decision`, `get_handoff`, `write_handoff`, `key_files`, …).

- **Memory** with hybrid search (keywords + local embeddings): decisions, handoffs, notes, imported documents and `CONTEXT.md`, filterable by module.
- `CONTEXT.md` is the single source of truth: Nexo generates `CLAUDE.md`, `GEMINI.md` and `AGENTS.md` from it without overwriting your manual edits.
- Reusable **prompts** with variables (`{{tarea}}`, `{{rama}}`, `{{archivos}}`… i.e. task, branch, files; the variable names are the same in both languages) that you invoke with `/` when writing a task or from a workflow step.
- **Rules** (style, security, verification) that apply automatically by scope and role, or can be linked to prompts, workflows and tasks.

![Context Hub on the Prompts tab: the "Fix bug" prompt with its linked rules and detected variables](docs/images/context-hub-prompts.png)

### And more

- **Arena**: 2 or 3 models solve the same task in parallel, each in its own worktree; you compare and pick the winner.
- **PRs and CI**: a pull request and GitHub checks panel through `gh`; from a failing check you can launch an agent that fixes it.
- **Several repos** at once, with workspace profiles and shared quotas.
- **Live command approval**: if an agent asks for something outside the safe-command list, you decide (once, always in this repo, or deny).
- **⌘K** command palette, quick task capture with a global shortcut, and actionable native notifications.
- **Doctor**: checks CLIs, sessions, the status line, SQLite, worktrees, the local AI server and stale priority steps, and repairs them in one click.
- **Achievements**: XP rewards efficiency (finished workflows, tasks under budget, cross-reviews), never spending tokens. Unlock statues, parks and other decorations for the city.

![Achievements screen with the level, the weekly goals and achievements still to unlock](docs/images/achievements.png)

> The screenshots were taken with Nexo's own code as the sample project. Those labeled "simulated orchestrator" use the demo data the UI ships with when no orchestrator is connected (a fictional project called `reservas-app`, whose task and module names are in Spanish). Screenshots of the Spanish UI are in [README.es.md](README.es.md).

## Requirements

| Tool | Version | Used for |
|---|---|---|
| Node.js | 22.16 or newer | The orchestrator (uses `node:sqlite`). Also needed on the machine where the packaged app runs. |
| pnpm | 11 | Monorepo (`packageManager: pnpm@11.1.2`). |
| Rust | stable, 1.92+ | The desktop app (Tauri 2). Not needed for the browser UI. |
| git | any recent version | Worktrees, diff, merge, churn. |
| Tauri dependencies | depends on the OS | See [docs/PACKAGING.md](docs/PACKAGING.md). |

Supported AI CLIs (at least one, signed in):

| CLI | Binary | Models |
|---|---|---|
| [Claude Code](https://docs.claude.com/en/docs/claude-code) | `claude` | Claude Opus, Sonnet and Haiku |
| Antigravity CLI | `agy` (ACP mode) | Gemini 4 (Neon, Carbon, Hydrogen) |
| [OpenCode](https://opencode.ai) | `opencode` | Whichever models you have configured in OpenCode |

Optional: [`gh`](https://cli.github.com/) for PRs, CI and importing issues; `jq` for Claude's real quota.

## Getting started (development)

```bash
pnpm install
pnpm app                                  # desktop app: it launches the orchestrator itself
```

**Desktop app:** the first time, it asks for the project folder (saved in `~/.hub-ia/config.json`). From then on, opening the app starts the orchestrator on that folder and stops it on exit; if the app dies abruptly, the orchestrator shuts itself down within about 2 s. To switch project, click its name in the top bar. If an orchestrator is already running on port 4317 (for example, `pnpm core`), the app uses that one.

Other ways to run it:

```bash
pnpm --filter @hub/desktop dev            # UI only, in the browser: http://localhost:1420
pnpm core --repo /path/to/your/repo       # orchestrator by hand on :4317 (for the browser, or debugging)
pnpm fake-core                            # simulated orchestrator over WebSocket on :4317
pnpm test && pnpm typecheck               # tests and types for the whole monorepo
```

- **Browser only:** if no orchestrator is running, the UI uses a simulated one inside the page (a **Simulated** label appears). It lets you work on the interface without CLIs or quota.
- **With `pnpm core`:** type a task in the top bar, open it (**View details**), press **Start** and use **Hand off**. In development mode, the **Simulate: Claude at 95%** button on the map triggers the subscription switch notice.
- **Orchestrator options:** `--port` (or `HUB_PORT`), `--global-db <path>` (or `HUB_GLOBAL_DB`), and `HUB_NO_EMBED=1` for keyword-only memory.
- The orchestrator requires a token to connect (ADR-0012); it is stored in `~/.hub-ia/core-token` and the Vite dev server passes it to the UI in development.

## Packaging

```bash
pnpm --filter @hub/desktop tauri build
```

This builds the interface, bundles the orchestrator with `scripts/package-core.mjs` (ADR-0013) and produces `Nexo.app` and the `.dmg` in `apps/desktop/src-tauri/target/release/bundle/`.

- **macOS:** tested.
- **Linux:** should work, but it **has not been tested yet**: `tauri build --bundles deb,rpm,appimage` with the WebKitGTK dependencies.
- **Windows:** experimental, stage 1; not tested on a real computer yet (see [PACKAGING.md](docs/PACKAGING.md)).
- You have to package on each system: `onnxruntime-node` and `sqlite-vec` are native, per-platform binaries. The app uses the system `node` (22.16+).

The full step-by-step guide for each system, with troubleshooting, is in **[docs/PACKAGING.md](docs/PACKAGING.md)**.

## Who it is for

- **Anyone paying for more than one AI subscription** (for example, Claude and Gemini) who wants to make the most of both without copying context by hand every time one runs out.
- **Anyone who wants to delegate tasks to agents with control**: each task isolated in its own worktree, a diff before merging, budgets, command approval and cross-review between providers.
- **Anyone who wants to understand a repository**: the city, its layers and each building's plan help you see which modules carry weight, which ones change and how they connect.
- **Small teams** that want to share rules, prompts and workflows versioned in the repo (`.hub/flujos/`, `CONTEXT.md`).

What it is not: Nexo is not a cloud service or a model of its own. It does not replace the CLIs; it orchestrates them. Today it is a personal, local tool: each person runs it on their own machine with their own subscriptions.

## Architecture

A monorepo with pnpm and Turborepo. The desktop shell only starts and watches the orchestrator; all the logic lives in Node, and the interface talks to it over WebSocket (ADR-0001, ADR-0002).

```mermaid
flowchart LR
  subgraph App["Desktop app (Tauri 2 · Rust)"]
    UI["Interface<br/>React 19 · three.js · React Flow"]
    Shell["Shell: window, tray,<br/>notifications, global shortcut"]
  end
  Core["Orchestrator<br/>@hub/core (Node 22)"]
  Hub["Context Hub<br/>MCP server"]
  CLIs["Official CLIs<br/>claude · agy · opencode"]
  Repo[("Your repository<br/>worktrees · .hub/")]
  DB[("SQLite<br/>.hub/hub.sqlite<br/>~/.hub-ia/global.sqlite")]

  Shell -- "launches and watches" --> Core
  UI <-- "WebSocket + token" --> Core
  Core -- "launches" --> CLIs
  CLIs <-- "MCP" --> Hub
  Core --> Repo
  Core --> DB
  Hub --> DB
```

| Package | What it does |
|---|---|
| `apps/desktop` | Interface (React + Vite) and Tauri shell (`src-tauri/`). |
| `packages/core` | Orchestrator: tasks, runs, worktrees, router, workflows, Arena, PRs, WebSocket server. |
| `packages/adapters` | Adapters for Claude Code, Antigravity (ACP) and OpenCode; safe commands. |
| `packages/context-hub` | MCP server: hybrid memory, handoffs, code index, `CONTEXT.md` sync. |
| `packages/router` | Task classifier, assignment table and quota-based selection. |
| `packages/workflows` | YAML workflow format, validation and templates. |
| `packages/city` | Modules, imports, and the city and building-plan layouts. |
| `packages/gamification` | XP, levels, achievements and weekly goals. |
| `packages/db` | SQLite schema and migrations. |
| `packages/shared` | Shared types and event protocol. |
| `packages/ui` | Design tokens, themes and contrast checking. |
| `packages/fake-core` | Simulated orchestrator for the UI and tests. |

More context: [docs/SPEC.md](docs/SPEC.md), [docs/PLAN.md](docs/PLAN.md) and the decisions in [docs/decisions/](docs/decisions/). Note that these internal design documents are still written in Spanish.

## Data and privacy

Everything is stored on your machine. Nexo has no server and no telemetry.

| Where | What |
|---|---|
| `~/.hub-ia/config.json` | Project folder chosen in the desktop app. |
| `~/.hub-ia/global.sqlite` | Data shared between projects: usage and quotas, profiles, prompts and rules. |
| `~/.hub-ia/core-token` | Orchestrator token (readable only by your user). |
| `~/.hub-ia/models/` | Local embeddings model (~120 MB). |
| `~/.hub-ia/logs/core.log` | Orchestrator log. |
| `<project>/.hub/hub.sqlite` | The project's tasks, runs, memory, settings, city and code index. |
| `<project>/.hub/worktrees/`, `.hub/runs/` | Task worktrees and run outputs. |
| `<project>/.hub/flujos/*.yaml`, `.hub/city.json` | Workflows and city layout: meant to be versioned with git. |

Nexo adds `.hub/worktrees/`, `.hub/runs/`, `.hub/models/` and `.hub/*.sqlite*` to `.git/info/exclude` so it doesn't clutter your repo.

Optional Jira or Linear credentials (Settings → Integrations) are stored only on your machine, never in the repo.

Internet connections: the one-time download of the embeddings model (Hugging Face), `gh` if you use PRs/CI/issues, and Jira or Linear if you configure them. Keep in mind that **the AI CLIs do send your code to their providers** (Anthropic, Google, whichever you use in OpenCode), exactly as if you used them from the terminal.

## Status

Phases 0 through 27 are done: core, router and quotas, workflows and canvas, city and achievements, quota savings, code and git, Context Hub, multiple repos, lightweight IDE, analytics, native desktop, PRs and CI, prompts and rules, code graph and building plan, the English UI, model priority and local AI, and settings by section with Lumi and the new welcome, the brand knot with a theme that reaches everything, Lumi aware with an optional auto mode, GitHub profiles on PRs and CI, and a merge state that follows the repository's rules, a readable agent console, supervised flows with a checkpoint after each step, and browser testing with your own login.

The full list, with what was verified in each phase, is in **[docs/STATUS.md](docs/STATUS.md)**.

## Contributing

Contributions are welcome. Please read **[CONTRIBUTING.md](CONTRIBUTING.md)** before opening a pull request. In short:

- `main` is protected: direct `push` is not allowed; everything goes in through a **pull request**.
- Branches named `feat/…`, `fix/…`, `docs/…`; commits in English using *conventional commits*, signed off with `git commit -s`.
- Code, commits and public docs in English; UI text lives in the dictionaries in `apps/desktop/src/i18n/` (Spanish and English), and `pnpm check:i18n` must report no untranslated text.
- `pnpm test && pnpm typecheck` green and the [performance checklist](docs/PERFORMANCE.md) reviewed.

## License

Nexo is released under the **[PolyForm Noncommercial License 1.0.0](LICENSE)**.

Copyright (c) 2026 Roibert David Peñaloza Valencia ([@thanatosartcoder](https://github.com/thanatosartcoder)).

In short (the text in [LICENSE](LICENSE) is the one that governs):

- **You may** use, study, modify and share it for **noncommercial** purposes: personal use, learning, research, hobby projects, and use inside nonprofits, educational institutions, public research organizations or government bodies.
- If you share it or publish a modified version, it must carry this same license (or its URL) and the `Required Notice` line from the LICENSE file.
- **You may not** use it commercially: selling it, offering it as a paid service, bundling it into a commercial product, or using it for the work of a for-profit company.
- For any commercial use you need **written permission from the author**. Reach out through the author's [GitHub profile](https://github.com/thanatosartcoder).

Nexo is **source-available**, not open source under the OSI definition: you can read and modify the code, but the license restricts commercial use.
