// The request for the problems of closed files (`workspace/diagnostic`), held back while nothing can have changed.
// vscode-languageclient sends it again two seconds after every answer, for as long as the window is open, with an id
// for each file: at 5,000 objects that alone kept an idle window at 5% of a core. An installed opentide from 1.6 holds
// the question itself until it has something new to say (`holdWorkspaceDiagnostics`); for the others (an older one,
// the bundled module, the engine) it is held here, and asked once something may have changed. vscode-free.
import { type CancellationToken, CancellationTokenSource } from "../util/cancellation";

/** How long a question is held when nothing says that anything changed: a change nobody announced shows by then. */
export const HOLD_LIMIT_MS = 30_000;

export class PullHold {
  /** Counts what can change the problems of a closed file: an edit, a file on disk, a setting, the server's word. */
  private changes = 0;
  /** `changes` when the last question that was answered was sent. Undefined (nothing was answered): ask at once. */
  private answered: number | undefined;
  private readonly held = new Set<() => void>();
  private asking: CancellationTokenSource | undefined;

  constructor(
    /** False for a server that holds the question itself: two holds would add up. */
    private readonly holds: boolean,
    private readonly limitMs = HOLD_LIMIT_MS,
  ) {}

  /** Something changed, and the server knows of it: call this after the notification that tells it was sent. */
  changed(): void {
    this.changes += 1;
    for (const release of [...this.held]) release();
  }

  /** A server that starts (again) has answered nothing yet. */
  restarted(): void {
    this.answered = undefined;
    this.changed();
  }

  /** The answer would be shown otherwise now (a setting): give up the question the server may be holding, and ask again. */
  askAgain(): void {
    this.restarted();
    this.asking?.cancel();
  }

  /**
   * Hold the question while nothing changed since the last answer, then `ask`. `nothing` is the answer when it was
   * given up on, which has the client ask again.
   */
  async pull<T>(
    token: CancellationToken,
    ask: (token: CancellationToken) => T | Promise<T>,
    nothing: T,
  ): Promise<T> {
    if (this.holds) await this.rest(token);
    // What changes from here on may miss this answer, so the next question is not held.
    const { changes } = this;
    this.answered = undefined;
    if (token.isCancellationRequested) return nothing;
    const asking = new CancellationTokenSource();
    const link = token.onCancellationRequested(() => asking.cancel());
    this.asking = asking;
    try {
      const answer = await ask(asking.token);
      if (!asking.token.isCancellationRequested) this.answered = changes;
      return answer;
    } catch (error) {
      if (asking.token.isCancellationRequested && !token.isCancellationRequested) return nothing;
      throw error;
    } finally {
      link.dispose();
      asking.dispose();
      if (this.asking === asking) this.asking = undefined;
    }
  }

  private rest(token: CancellationToken): Promise<void> {
    if (this.answered !== this.changes || token.isCancellationRequested) return Promise.resolve();
    return new Promise((resolve) => {
      const release = (): void => {
        clearTimeout(timer);
        cancelled.dispose();
        this.held.delete(release);
        resolve();
      };
      const timer = setTimeout(release, this.limitMs);
      const cancelled = token.onCancellationRequested(release);
      this.held.add(release);
    });
  }
}
