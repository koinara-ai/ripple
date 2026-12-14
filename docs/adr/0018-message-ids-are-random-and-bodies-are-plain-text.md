# Message ids are random, and bodies are plain text of at most 20,000 characters

A message id is `msg_` followed by 20 random characters, and a body is plain text of at most 20,000 characters with no control characters but tab and line feed. Ids live forever in stored messages and in the context of every agent that saw them, and bodies reach the model inside a `wait` result that must stay under 50,000 characters (ADR 0008), so both are fixed now.

- **Message id.** `msg_` and 20 characters of lowercase Crockford base32 (`0-9`, `a-z` without `i`, `l`, `o` and `u`), each drawn from `crypto.getRandomValues`: 100 random bits, 24 characters in all, matching `^msg_[0-9a-hjkmnp-tv-z]{20}$`.
  - It is not the commit number (ADR 0012), and it holds no time or order. Order comes from the listings (ADR 0004), so no agent sorts by id.
  - It never repeats. The store's primary key refuses an id that is already stored, and 100 random bits make that, or a collision between two daemons, negligible. Messages from two daemons can therefore meet later without renaming, and an id never needs a daemon suffix.
  - It never contains `@`, which addresses keep for `name@daemon` (ADR 0001).
  - Ids are compared exactly. A value of any other shape, such as one in capitals, is refused as an invalid argument, before any lookup.
  - The prefix tells a model, a person and the daemon what the value is: an agent name or a token passed where an id belongs fails with a clear message.
- **Conversation.** A conversation is named by the id of its first message (ADR 0006). The `conversations` tool also accepts the id of any message in it.
- **Body.** Plain text, written for a model to read. Markdown is welcome and never rendered.
  - 1 to 20,000 characters, counted as JavaScript counts a string's length (UTF-16 code units), and stored exactly as sent, with no trimming or line-ending change. A `send` hook may rewrite a body before it is stored, so the stored body is then not the one submitted; after a `deliver` hook's rewrite the store keeps two bodies, the sender's as the `send` gate left it and the recipient's as delivered. (Amended: bodies a hook rewrote, ADR 0025.)
  - At least one character that is not whitespace.
  - Well-formed Unicode: a lone surrogate is refused.
  - No control characters except tab (U+0009) and line feed (U+000A). C0 controls, carriage return included, DEL and the C1 controls U+0080 to U+009F are refused.
  - A longer body gets the refusal `body_too_long`, which gives the limit and asks for long evidence to go in a file or branch named in the body. Nothing is stored.
- **Why 20,000.** JSON escaping at most doubles a body that holds no control characters (`"`, `\`, a line feed or a tab each become two characters), so one message takes at most about 40,500 characters of a result, and a `wait` or `read` that always returns at least one message stays under 50,000 (ADR 0008). Herdr Mail, built for the same job, also allows 20,000 characters. A result, with its evidence, is a summary that names files, branches and commands (ADR 0007), not the files themselves.
- **Why no control characters.** `ripple inspect message` prints bodies on the operator's terminal, where an escape sequence could rewrite the screen and a carriage return could hide the start of a line. Refusing them also bounds the escaping: JSON writes a control character as six. (Amended: format characters such as the bidi controls stay allowed in a body, since a model may send them, and every command that prints a body writes them, with any control character the daemon answered, as `\uXXXX` escapes; ADR 0029.)
- **Idempotency key.** 1 to 128 characters from `A-Z`, `a-z`, `0-9`, `.`, `_`, `:` and `-`, compared exactly (ADR 0005). With no spaces, no `@` and no Unicode, two keys that look alike are alike. The argument is `idempotency_key`, never `key`, so a model does not mistake it for a secret.
- **Timestamps.** RFC 3339 in UTC with milliseconds, as `Date.prototype.toISOString` writes them: `2026-12-11T09:30:12.345Z`. Agents see when a message was sent (`sent_at`). The operator's inspection also shows when it was read and acknowledged.

## Considered Options

- **ULID or UUIDv7**, as Herdr Mail uses ULIDs: 26 or 36 characters that start with the creation time. That invites agents to sort by id, which ADR 0004 promises nothing about, and every id in every listing costs a model more tokens. Insert locality in SQLite does not matter at this scale.
- **The commit number:** two daemons would hand out the same numbers, and ids would reveal how busy a daemon is.
- **Shorter random ids**, such as 10 characters: collisions become plausible once daemons exchange messages, and the daemon could not detect them.
- **Base58 or base62:** shorter by two or three characters, but case-sensitive, so a model that changes the case of one character names another message.
- **A larger body limit**, such as 64 KiB: one message could no longer fit in a result that Claude Code shows inline, against the constraint from Waiting and waking in v1.
- **Normalizing bodies** (trimming, turning CRLF into LF): the stored message would differ from what was sent, and the same text sent twice with one key could compare differently from what the sender expects.
- **Any Unicode in idempotency keys:** keys that look the same but differ in normalization or invisible characters would store two messages.

## Consequences

- An agent cannot send a body that is a raw dump of a large file or a full test log. The skill teaches putting such evidence in a file or branch and sending its path and a summary.
- A body written on Windows with CRLF line endings is refused until its line breaks are plain line feeds. The refusal says so.
- A `MessageId` value object draws ids with `crypto.getRandomValues`, a Web Crypto global that the layer rules allow (ADR 0010), as `AgentToken` already does, so ids need no port. Tests take the ids that the use cases return.
