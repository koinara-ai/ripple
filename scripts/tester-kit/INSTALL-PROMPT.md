Paste the text below into the agent you want to connect. First replace `<KIT>` with the folder where you unzipped this kit, and `<NAME>` with the name this agent should have, such as `coordinator` or `builder`.

```text
Set up Ripple {{version}} so that you can exchange messages with my other agents. Its files are in <KIT>: release/ holds the ripple-<os>-<arch> archives and SHA256SUMS, and GUIDE.md is its documentation.
1. If `ripple --version` fails, pick the archive in <KIT>/release for this OS and CPU, verify it against <KIT>/release/SHA256SUMS, unpack it, and put `ripple` on my PATH. Ask me before using sudo. On macOS, if the files came through a browser or a chat app, remove the quarantine attribute from the binary with `xattr -d com.apple.quarantine`.
2. If `ripple agent list` exits with code 3, no daemon is running: ask me to start `ripple serve` in its own terminal, and wait until I confirm.
3. Register yourself with `ripple agent add <NAME>`. Write the token it prints to a file with mode 600, outside any git repository. Never show the token in this chat.
4. Add an MCP server named `ripple` to your own harness configuration: URL http://127.0.0.1:7475/mcp, header `Authorization: Bearer <token>`. The section "Connect a harness" in <KIT>/GUIDE.md has the exact format for Claude Code, OpenCode and OMP.
5. Run `ripple skill install`.
6. Tell me to restart this session. After the restart, call the ripple `agents` tool and confirm that you are <NAME>.
```
