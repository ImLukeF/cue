import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

export interface ThreadViewersShape {
  /** Counts a client viewing `threadId` until the enclosing scope closes. */
  readonly view: (threadId: string) => Effect.Effect<void, never, Scope.Scope>;
  readonly isViewed: (threadId: string) => boolean;
  readonly track: <A, E, R>(
    threadId: string,
    stream: Stream.Stream<A, E, R>,
  ) => Stream.Stream<A, E, R>;
  readonly isWatched: (threadId: string) => Effect.Effect<boolean>;
}

export const make = (): ThreadViewersShape => {
  const counts = new Map<string, number>();
  const acquire = (threadId: string) => {
    counts.set(threadId, (counts.get(threadId) ?? 0) + 1);
  };
  const release = (threadId: string) => {
    const remaining = (counts.get(threadId) ?? 1) - 1;
    if (remaining > 0) counts.set(threadId, remaining);
    else counts.delete(threadId);
  };
  return {
    view: Effect.fn("ThreadViewers.view")(function* (threadId: string) {
      yield* Effect.acquireRelease(
        Effect.sync(() => acquire(threadId)),
        () => Effect.sync(() => release(threadId)),
      );
    }),
    isViewed: (threadId) => counts.has(threadId),
    track: (threadId, stream) =>
      Stream.suspend(() => {
        acquire(threadId);
        return stream.pipe(Stream.ensuring(Effect.sync(() => release(threadId))));
      }),
    isWatched: (threadId) => Effect.sync(() => counts.has(threadId)),
  };
};

/**
 * Counts the client subscriptions following each thread, so both commit scheduling and work
 * that needs the user's eyes on a thread (such as a sign-in terminal) share one counter.
 */
export class ThreadViewers extends Context.Service<ThreadViewers, ThreadViewersShape>()(
  "t3/orchestration-v2/ThreadViewers",
) {}

export const layer = Layer.sync(ThreadViewers, make);
