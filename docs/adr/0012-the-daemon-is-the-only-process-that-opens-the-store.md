# The daemon is the only process that opens the store

Ripple keeps all its state in one SQLite file, and only the daemon opens it. It holds the file exclusively for as long as it runs and runs every operation as one transaction, one at a time. Every other `ripple` command reaches the state through the daemon (ADR 0013). Three earlier decisions need a single owner. ADR 0004 asks for one transaction per operation and a daemon-wide commit order. ADR 0008 wakes waits with a signal raised after each commit, inside the process that committed. ADR 0008 also ends an agent's waits at once when its token is rotated. A second writer would make each of these cross a process boundary. Herdr Mail and Orca also make their daemon the only writer, with their CLI as its client.

- **One file.** `ripple.db` in the daemon's data directory (ADR 0013). Agents, tokens, messages, question states and idempotency keys all live in it.
- **Held exclusively.** The daemon sets `locking_mode = EXCLUSIVE` before its first access, then `journal_mode = WAL`, `synchronous = FULL` (ADR 0004) and `foreign_keys = ON`, on its one connection. No other process can read the file while the daemon runs. A second daemon on the same data directory fails to open the store and exits with an error. Measured on Bun 1.4.5: while one process held the file this way, a second process's first read failed with "database is locked". When the holder was killed with SIGKILL, the lock was released and the committed rows were all there.
- **Migrations.** The binary carries one ordered list of forward-only migrations for the whole file, and `PRAGMA user_version` records how many have run. At startup, before it listens, the daemon runs each missing migration in its own transaction, together with its version bump. A store whose version is higher than the binary knows is refused, with an error that names both versions. Each table belongs to one repository adapter, but the list is one, so the file has one version.
- **One transaction per operation.** A use case does all its store work inside one call to the `Transaction` application port, `run(work)`, reads included. The SQLite adapter runs one `work` at a time, in arrival order. It opens it with `BEGIN IMMEDIATE`, commits when the work resolves and rolls back when it rejects. Repositories are asynchronous, as the guides write them.
- **Why one at a time.** `bun:sqlite` is synchronous, and its `transaction()` helper takes a synchronous function: an `await` inside it lets the transaction commit before the rest of the work runs. With one connection, two operations whose `await`s interleave would also write into each other's transaction. Running whole operations in turn removes both hazards. At a few dozen agents, no operation waits long behind another. A `wait` holds no transaction while it blocks. It runs one short transaction each time it reads.
- **Decide, then write.** A use case checks every rule before its first write. A refusal therefore never leaves half a change, not even in the in-memory repositories, which cannot roll back.
- **Commit order.** A message gets a number at insert, from a counter that only grows. Transactions run one at a time, so insert order is commit order (ADR 0004).
- **After the commit.** Raising the news signal and calling the notifier happen only after `run` resolves (ADRs 0008 and 0009).

## Considered Options

- **The CLI writes the file too**, which WAL allows. The daemon would have to notice commits made by another process, for example by polling `PRAGMA data_version`, both to wake waits and to end the waits of a rotated token. A new `ripple` binary could also migrate the store under an older daemon that is still running. And a CLI that opens a file cannot follow the daemon to another machine.
- **Synchronous repositories inside `bun:sqlite`'s `transaction()`.** This needs no queue, because synchronous code cannot interleave. But a later networked store would change the signature of every repository and use case. Asynchronous ports keep that store a matter of new adapters, as the map's constraint on distribution asks.
- **One connection per operation, with SQLite's own locking** (`BEGIN IMMEDIATE` and a busy timeout): busy errors to retry inside one process, for no gain at this scale.
- **A lock file or the listening port as the single-instance guard.** Bun exposes no `flock`. The port guards only against a second daemon on the same port, not one on another port that uses the same data directory.

## Consequences

- No other process can read the store while the daemon runs, not even `sqlite3`. A backup copies the file while the daemon is stopped, until a later command makes one through the daemon.
- The daemon never needs to notice foreign commits. That settles the open question about a CLI that writes the store directly, left by Waiting and waking in v1.
- A binary older than the store refuses to start. Going back to it means restoring a backup.
- Use-case tests run on the in-memory repositories, with a stub `Transaction` that just runs the work. The SQLite repositories are tested against a real file in a temporary directory.
