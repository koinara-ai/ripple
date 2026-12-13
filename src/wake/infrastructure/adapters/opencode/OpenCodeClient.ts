// The shared OpenCode service a wake talks to, as its service file named it and its pid check
// confirmed. Opaque to the notifier: it only hands it back to the client.
export type OpenCodeService = { readonly url: URL; readonly authorization: string | undefined };

// What a watch of the service's event stream reports: its subscription, each turn that ends, and
// its end for any reason other than its unwatch, saying whether it had subscribed. The end comes at
// most once, never after the unwatch, and never before watch() has returned. The first two settle
// once the checks they start are done.
export type OpenCodeWatch = {
  onSubscribed: () => Promise<void>;
  onTurnEnd: (session: string) => Promise<void>;
  onEnd: (subscribed: boolean, cause: string) => void;
};

// What the notifier needs from OpenCode's server API (ADR 0037).
export interface OpenCodeClient {
  // Reads the service file at each call and checks that its pid answers.
  service(): Promise<OpenCodeService>;
  activeSessions(service: OpenCodeService): Promise<ReadonlySet<string>>;
  // Whether a permission request or a form of the session waits on a person.
  waitsOnPerson(service: OpenCodeService, session: string): Promise<boolean>;
  // Queues a user message, which starts a turn of an idle session.
  prompt(service: OpenCodeService, session: string, text: string): Promise<void>;
  // Reports the ends of turns until it is unwatched: the returned function ends the watch.
  watch(service: OpenCodeService, watch: OpenCodeWatch): () => void;
  // Ends every call in flight and the stream; every later call fails at once.
  close(): void;
}

// A session-scoped call the service answered with "session not found": the session was deleted.
export class OpenCodeSessionNotFound extends Error {}
