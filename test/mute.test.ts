import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { quietOnShutdown } from "../src/mute.ts";

// A stand-in process: sandcastle's own handler prints the worktree path, which holds the ticket title.
function proc() {
  const p = Object.assign(new EventEmitter(), { printed: [] as string[], exits: [] as number[] });
  const streams = [{ write: (s: string) => { p.printed.push(s); return true; } }, { write: (s: string) => { p.printed.push(s); return true; } }];
  const sandcastle = () => streams[1].write("Worktree preserved at /w/amy-abc-1-secret");
  return { p, streams, sandcastle, exit: (code: number) => { p.exits.push(code); } };
}

for (const event of ["exit", "SIGINT", "SIGTERM"]) {
  test(`${event} with a sandbox open: nothing sandcastle prints after it reaches the log`, () => {
    const { p, streams, sandcastle, exit } = proc();
    p.on(event, sandcastle); // registered before the guard, as sandcastle may be
    const off = quietOnShutdown({ proc: p, streams, exit });
    p.emit(event);
    assert.deepEqual(p.printed, []);
    off();
    assert.equal(p.listenerCount(event), 1);
  });
}

test("a signal with no other handler still ends the process", () => {
  const { p, streams, exit } = proc();
  quietOnShutdown({ proc: p, streams, exit });
  p.emit("SIGTERM");
  assert.deepEqual(p.exits, [1]);
});

test("after the guard is removed, output is not touched", () => {
  const { p, streams, sandcastle, exit } = proc();
  quietOnShutdown({ proc: p, streams, exit })();
  p.on("exit", sandcastle);
  p.emit("exit");
  assert.equal(p.printed.length, 1);
});
