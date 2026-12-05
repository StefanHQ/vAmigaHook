# vAmigaHook

**vAmigaWeb with hooks:** the vAmiga Amiga emulator in the browser, plus a small JS API so outside
code can read and write the running Amiga: chip/slow/fast RAM, custom registers, and a callback
every frame.

Live build: https://stefanhq.github.io/vAmigaHook/

Used by [ASCO](https://github.com/StefanHQ/ASCO) (Amiga Creator Studio), an editor that drives the
emulated Amiga from JS. Any tool can use the hooks: debuggers, trainers, automated tests, AI agents.

## The `vAmigaHook` API

Available as `window.vAmigaHook` in the emulator page (same-origin frames can reach it too).

| Call | What it does |
|---|---|
| `chip()`, `slow()`, `fast()` | The RAM as a `Uint8Array` (live view, re-fetch after a restore) |
| `read8/16/32(addr)`, `write8/16/32(addr, v)` | Big-endian access at Amiga addresses (chip at 0, slow at `$C00000`, fast at `fastBase()`) |
| `readBytes(addr, n)`, `writeBytes(addr, bytes)`, `writeWords(addr, words)` | Block access |
| `pokeReg(reg, v)`, `peekReg(reg)` | Write / read a custom register, with its real side effects |
| `onFrame(cb)` | Call `cb` after every emulated frame (in vertical blank); returns a remover |
| `debug()` | Text dump of the chip registers the emulator really holds |

Code: `js/vAmiga_hook.js` (JS side), `main.cpp` (`wasm_hook_*` exports).

## Changes against vAmigaWeb

- The `vAmigaHook` API and the frame hook (above).
- **Fix:** register changes due at the same moment were applied newest-first; now in order
  (`SortedRingBuffer::insert`). This could leave a stale display window after several writes.
- The register-change queue holds 256 entries instead of 8, so many writes in one frame are not lost.
- No service worker: the page is meant to be embedded, and the worker reloaded it after each update.
- Built on GitHub Actions and published to GitHub Pages (`.github/workflows/build.yml`).

## Credits and licence

Based on [vAmigaWeb](https://github.com/vAmigaWeb/vAmigaWeb) by mithrendal, which is built on
[vAmiga](https://github.com/dirkwhoffmann/vAmiga) by Dirk W. Hoffmann. Same licence as upstream: GPL v3 (`LICENSE`).
