/**
 * Typed client for the check worker that discards stale replies whose `id`
 * is older than the latest submitted request.
 */

import type { CheckReply, CheckRequest } from "./checkWorker.ts";

export class CheckReplyTracker {
  private latestId = 0;

  nextId(): number {
    this.latestId += 1;
    return this.latestId;
  }

  /** Returns the reply only if it matches the newest submitted request id. */
  accept(reply: CheckReply): CheckReply | null {
    return reply.id === this.latestId ? reply : null;
  }

  currentId(): number {
    return this.latestId;
  }
}

export type WorkerRequestFactory = (
  id: number,
  terms: CheckRequest["terms"],
  bill: CheckRequest["bill"],
) => CheckRequest;

export const makeCheckRequest: WorkerRequestFactory = (id, terms, bill) => ({ id, terms, bill });
