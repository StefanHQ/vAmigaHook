/*
 * vAmigaHook - editor access to the emulated Amiga.
 *
 * Lets a host page (an editor) read and write the running Amiga:
 *   - chip, slow and fast RAM, directly and without hardware side effects
 *   - custom chip registers, with the side effects a CPU write has
 *   - a callback after every emulated frame (the machine is in vertical blank)
 *
 * Addresses are Amiga addresses: chip RAM starts at $000000, slow RAM at
 * $C00000. Fast RAM sits wherever the ROM's autoconfig put it (usually
 * $200000); fastBase() tells where, and 0 means not mapped in yet.
 * All multi-byte values are big-endian, as on the 68000.
 *
 * The C++ side of this lives in main.cpp (wasm_hook_* functions).
 */
var vAmigaHook = (function () {
    const SLOW_BASE = 0xC00000;
    const frame_callbacks = [];

    // Views into the wasm heap. Never cached across calls: the heap view is
    // replaced when the wasm memory grows, and the RAM pointers move when the
    // emulated machine is reconfigured.
    function chip() {
        const ptr = Module._wasm_hook_chip_ptr(), size = Module._wasm_hook_chip_size();
        if (!ptr || !size) throw new Error("vAmigaHook: chip RAM is not available (emulator not started?)");
        return Module.HEAPU8.subarray(ptr, ptr + size);
    }
    function slow() {
        const ptr = Module._wasm_hook_slow_ptr(), size = Module._wasm_hook_slow_size();
        if (!ptr || !size) throw new Error("vAmigaHook: slow RAM is not available (not configured?)");
        return Module.HEAPU8.subarray(ptr, ptr + size);
    }
    function fast() {
        const ptr = Module._wasm_hook_fast_ptr(), size = Module._wasm_hook_fast_size();
        if (!ptr || !size) throw new Error("vAmigaHook: fast RAM is not available (not configured?)");
        return Module.HEAPU8.subarray(ptr, ptr + size);
    }
    // Amiga address of fast RAM, or 0 while autoconfig has not mapped it in.
    function fastBase() {
        return Module._wasm_hook_fast_base() >>> 0;
    }

    // Maps an Amiga address range onto the RAM that holds it.
    // Returns the RAM view and the offset of addr inside it.
    function locate(addr, len) {
        addr = addr >>> 0;
        const chip_size = Module._wasm_hook_chip_size();
        const slow_size = Module._wasm_hook_slow_size();
        if (addr + len <= chip_size) {
            return { ram: chip(), offset: addr };
        }
        if (addr >= SLOW_BASE && addr + len <= SLOW_BASE + slow_size) {
            return { ram: slow(), offset: addr - SLOW_BASE };
        }
        const fast_base = fastBase();
        const fast_size = Module._wasm_hook_fast_size();
        if (fast_base && addr >= fast_base && addr + len <= fast_base + fast_size) {
            return { ram: fast(), offset: addr - fast_base };
        }
        throw new RangeError("vAmigaHook: $" + addr.toString(16) + " (+" + len +
            " bytes) is outside chip, slow and fast RAM");
    }

    function read8(addr) {
        const m = locate(addr, 1);
        return m.ram[m.offset];
    }
    function read16(addr) {
        const m = locate(addr, 2), r = m.ram, o = m.offset;
        return (r[o] << 8) | r[o + 1];
    }
    function read32(addr) {
        const m = locate(addr, 4), r = m.ram, o = m.offset;
        return ((r[o] << 24) | (r[o + 1] << 16) | (r[o + 2] << 8) | r[o + 3]) >>> 0;
    }
    function write8(addr, value) {
        const m = locate(addr, 1);
        m.ram[m.offset] = value;
    }
    function write16(addr, value) {
        const m = locate(addr, 2), r = m.ram, o = m.offset;
        r[o] = value >>> 8; r[o + 1] = value;
    }
    function write32(addr, value) {
        const m = locate(addr, 4), r = m.ram, o = m.offset;
        r[o] = value >>> 24; r[o + 1] = value >>> 16; r[o + 2] = value >>> 8; r[o + 3] = value;
    }

    // Returns a copy of len bytes starting at addr.
    function readBytes(addr, len) {
        const m = locate(addr, len);
        return m.ram.slice(m.offset, m.offset + len);
    }
    // Copies bytes (Uint8Array or array of numbers) to addr.
    function writeBytes(addr, bytes) {
        const m = locate(addr, bytes.length);
        m.ram.set(bytes, m.offset);
    }
    // Copies 16-bit words to addr as big-endian words, e.g. a copper list.
    function writeWords(addr, words) {
        const m = locate(addr, words.length * 2), r = m.ram;
        let o = m.offset;
        for (let i = 0; i < words.length; i++) {
            r[o++] = words[i] >>> 8; r[o++] = words[i];
        }
    }

    // Writes a custom chip register like a CPU write does, with all hardware
    // side effects. reg is the offset ($180) or the full address ($DFF180).
    // Several writes in one frame hook take effect in the order they are made.
    function pokeReg(reg, value) {
        Module._wasm_hook_poke_reg(reg, value & 0xFFFF);
    }
    // Reads a custom chip register without side effects. Only registers that
    // are readable on real hardware return a meaningful value.
    function peekReg(reg) {
        return Module._wasm_hook_peek_reg(reg) & 0xFFFF;
    }

    // Returns the chip state the emulator actually holds, as text
    // (Agnus and Denise registers, display window in use, beam position).
    function debug() {
        return Module.cwrap('wasm_hook_debug', 'string', [])();
    }

    // Calls callback(frame) after every emulated frame, while the machine is
    // in vertical blank. Returns a function that removes the callback again.
    function onFrame(callback) {
        frame_callbacks.push(callback);
        Module._wasm_hook_set_frame_hook(1);
        return function () {
            const i = frame_callbacks.indexOf(callback);
            if (i >= 0) frame_callbacks.splice(i, 1);
            if (frame_callbacks.length == 0) Module._wasm_hook_set_frame_hook(0);
        };
    }

    // Called by the emulator core (main.cpp, hook_frame_cb).
    function _frame(frame) {
        for (const callback of frame_callbacks.slice()) {
            try {
                callback(frame);
            } catch (e) {
                // an error must never travel back into the emulator core
                console.error("vAmigaHook: frame callback failed", e);
            }
        }
    }

    return {
        SLOW_BASE,
        chip, slow, fast, fastBase,
        read8, read16, read32, write8, write16, write32,
        readBytes, writeBytes, writeWords,
        pokeReg, peekReg, debug,
        onFrame,
        _frame
    };
})();
