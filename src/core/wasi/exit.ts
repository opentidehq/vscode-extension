// When a WASI process under @vscode/wasm-wasi has ended. `WasmProcess.run()` settles only when the module calls
// `proc_exit`, and `terminate()` kills the worker without settling it (ms-vscode.wasm-wasi-core 1.0.4,
// common/process.ts and desktop/process.ts): a process the extension ended itself never reported an exit, so whoever
// waited for it (a restart stopping `opentide serve`, a language client reading the server's pipe) waited for ever.
// The exit is reported once, from whichever comes first: `run()` settling, or `terminate()` having settled. vscode-free.

/** How long `terminate()` may take before the process counts as stuck. */
export const STUCK_MS = 3000;

/**
 * The last part of `STUCK_MS`, on a timer of its own. When something blocks the extension host for seconds, the first
 * timer is overdue and fires before the worker's exit is seen; this one leaves the event loop time to see it.
 */
export const STUCK_GRACE_MS = 500;

/** How a process ended. */
export type ProcessExit =
  | { readonly kind: "exited"; readonly code: number }
  /** `run()` rejected. */
  | { readonly kind: "failed"; readonly error: unknown }
  /** The extension ended it (`terminate`), and `run()` had not settled. */
  | { readonly kind: "terminated" }
  /** The extension ended it, and its worker had not gone after `STUCK_MS`: no worker of the window ends any more. */
  | { readonly kind: "stuck" };

/** What of a `WasmProcess` the exit needs. */
export interface TerminableRun {
  run(): Promise<number>;
  terminate(): Promise<unknown>;
}

/**
 * Call `onExit` exactly once, when `run()` settles or when a `terminate()` made through the returned handle has
 * settled (whichever is first; the other is dropped), or has not after `STUCK_MS`. `terminate()` never rejects.
 *
 * Node ends a worker only once every background task of V8 in the whole process is done (nodejs/node#54918). Now and
 * then one task never is, and then no worker ends any more: in VS Code 1.91.0, once in some 1,000 restarts of the
 * language server in quick succession. They pile up until V8 has no room for another and the extension host crashes
 * (#202). So a process that does not go is reported as `stuck`, and the next process runs elsewhere where it can
 * (hostChoice.ts).
 */
export function watchExit(
  proc: TerminableRun,
  onExit: (exit: ProcessExit) => void,
): { terminate(): Promise<void> } {
  let ended = false;
  const end = (exit: ProcessExit): void => {
    if (ended) return;
    ended = true;
    onExit(exit);
  };
  void proc.run().then(
    (code) => end({ kind: "exited", code }),
    (error: unknown) => end({ kind: "failed", error }),
  );
  return {
    terminate: async () => {
      if (ended) return;
      let timer: NodeJS.Timeout | undefined;
      const stuck = new Promise<ProcessExit>((resolve) => {
        timer = setTimeout(() => {
          timer = setTimeout(() => resolve({ kind: "stuck" }), STUCK_GRACE_MS);
        }, STUCK_MS - STUCK_GRACE_MS);
      });
      const gone = Promise.resolve()
        .then(() => proc.terminate())
        .catch(() => undefined)
        .then((): ProcessExit => ({ kind: "terminated" }));
      const exit = await Promise.race([gone, stuck]);
      clearTimeout(timer);
      end(exit);
    },
  };
}
