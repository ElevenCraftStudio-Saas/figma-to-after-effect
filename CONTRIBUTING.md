# Contributing

Thanks for your interest! This is a zero-dependency Figma plugin — no build step.

## Setup

1. Fork & clone the repo.
2. In Figma: **Plugins → Development → Import plugin from manifest…** → pick `manifest.json`.
3. Edit `code.js` (plugin logic) or `ui.html` (UI). Re-run the plugin to test.

## Project structure

| File | Purpose |
|---|---|
| `manifest.json` | Plugin metadata & permissions |
| `code.js` | Main thread — Figma node traversal + JSX generation |
| `ui.html` | UI panel (settings + download) |

## Guidelines

- Keep it dependency-free.
- Match existing code style.
- One feature/fix per PR. Describe what and why.
- Test against real Figma frames before submitting.

## Good first issues

See the [Roadmap](README.md#️-roadmap) — gradients, image export, and font fallback are great entry points.
