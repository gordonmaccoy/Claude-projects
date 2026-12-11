# Game Media Trimming Implementation Plan
> **For agentic workers:** Use superpowers:executing-plans to implement task-by-task.

**Goal:** Reversible audio/video clip selection respected throughout game playback.
**Architecture:** Shared UMD module validates trim values and binds native media playback. Persist optional media.trim={start,end}; use the module in server validation and all three browser players. Editor controls mutate metadata, never source bytes.
**Tech Stack:** Existing vanilla JavaScript, Express, native HTML media, Node tests and Playwright.
**Spec:** ../specs/2026-12-11-game-media-trim.md

## Constraints and review focus
- Existing media without trim plays in full; replacing media clears trim.
- Reject negative, non-finite or inverted bounds; clamp controls to loaded duration.
- Replay starts at selected start; playback pauses at selected end and native seeking stays within clip.
- No timers or playback left running when editors/preview close.
- Preserve undo/redo, keyboard sliders and timestamp validation.

## Tasks
- [x] Write failing validation, timestamp and bounded playback tests in test/game-media-trim.test.js. Add public/game-media-trim.js; integrate server validation and script loading.
- [x] Add dual handles and timestamps in public/game-slide-editor.js/css, Preview clip and Reset trim. Use shared binding in editor, preview and public/game-client.js.
- [x] Browser regression with real audio/video, save/reload, reset, replacement, seek/replay and close. Run related tests and build.
- [ ] Read-only code review; address findings; commit, deploy and verify production assets.

## Execution ledger
- Approved approach: stored playback limits; no file transcoding or new dependencies.

- Verification: audio/video browser tests cover trim persistence, pointer/keyboard handles, invalid timestamps, preview/live playback, reset, replacement and undo/redo.
- Review: grouped slider history updates; removed early-stop tolerance for tiny clips; added media-load error feedback. No remaining important findings.
