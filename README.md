# BitWanderer

Animated pixel-art companions for your Claude Code sessions. Each chat session gets its own little character that wanders across your screen and acts out what the agent is doing — walking while Claude thinks, attacking while it runs tools, pushing at the screen edge when it needs your input, celebrating when the task lands.

<!-- screenshot/gif: docs/demo.gif -->

## How it works

- A transparent **Electron overlay** floats above your editor and renders the characters (5 to choose from: dog, wizard, blob, pc, red-b — each with 11 animation states).
- **Claude Code hooks** (`UserPromptSubmit`, `PreToolUse`, `Stop`, …) POST to a small local HTTP server inside the extension (port `58732` by default).
- A **window coordinator** routes each event to the right VS Code window based on the session's working directory, so multi-window setups show each character in the window it belongs to. Events with no matching window fall back to a catch-all window instead of leaking into unrelated projects.
- When the agent is blocked on you, the character raises escalating speech-bubble quips — playful first ("psst, they need you!"), then impatient, then dramatic.

### Character states

| State | Animation | Trigger |
|---|---|---|
| idle | wander | nothing happening |
| thinking | walk | Claude is streaming a response |
| working | attack | tool calls running |
| sprinting | double attack | rapid multi-tool execution |
| deploying | throw | terminal command running |
| navigating | climb | file opened / scroll |
| needs-input | push | waiting on your answer |
| celebrating / jumping | run / jump | task completion / milestone |
| shocked | hurt | error or test failure |
| sleeping | zzz | idle 5+ minutes |

## Setup

```bash
git clone https://github.com/patel-26meet/bit-wanderer
cd bit-wanderer
npm install
npm run compile
```

Then open the folder in VS Code and press `F5` to launch the extension development host.

Inside the dev host:

1. Run **BitWanderer: Setup Claude Code Hooks** from the command palette — it generates the hooks JSON to merge into `~/.claude/settings.json`.
2. Start a Claude Code chat; a character spawns for the session and starts reacting.

### Commands

- **BitWanderer: Toggle Characters** — show/hide the overlay
- **BitWanderer: Setup Claude Code Hooks** — generate the hooks config
- **BitWanderer: Reattach Overlay to This Display** — move the overlay after monitor changes

### Settings

- `bitwanderer.characterSize` — small / medium / large
- `bitwanderer.characterLabel` — label characters by number, workspace name, or chat title
- `bitwanderer.hookPort` — port for the hook event server (must match the hooks config)

## Project layout

```
src/
  extension.ts       activation, session tracking, state mapping
  hooks/             local hook server + multi-window coordinator
  overlay/           Electron overlay process & manager
  webview/           character rendering, animation, movement
assets/sprites/      source sprite sheets (8×11 frames per character)
media/               runtime assets (sprite atlas, overlay page, styles)
scripts/             sprite atlas builder
```

To rebuild the sprite atlas after changing source sheets:

```bash
node scripts/build-sprite-atlas.js
```
