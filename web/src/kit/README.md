# Bedrock UI 0.1.0

Copied from Bedrock UI (https://github.com/PassiveDesign/BedrockUI) by
its `scripts/vendor.mjs`. Do not edit these files here: change Bedrock UI,
then copy it in again, so every app stays on the same design language.

To update: clone Bedrock UI beside this repo and run
`node scripts/vendor.mjs --esm <path to this folder>` from it.

- `bedrockui.css`: tokens, fonts and the shared components.
- `bedrockui.mjs`: the timeline, as an ES module (`import { timeline } from "./kit/bedrockui.mjs"`), with types in `bedrockui.d.mts`.
- `tokens.json`: the tokens resolved per mode and accent.
- `fonts/`: IBM Plex Sans and JetBrains Mono, under the SIL Open Font
  License 1.1 (see the licence files and `fonts/README.md`).
