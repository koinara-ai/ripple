# Real run: interrupting `ripple apply` on Windows

Run on 2026-12-18, for issue #15: [run 50346507159](https://github.com/koinara-ai/ripple/actions/runs/50346507159) of a temporary workflow on a branch, deleted after the run. Outcome: on Windows, **Ctrl+C stops `ripple apply` cleanly**. It behaves as SIGINT does on Linux and macOS: the step under way finishes, the run stops before the next one, prints the stop message and exits `130`. Ctrl+Break and every process kill end it at once, mid-step, with nothing printed. Plain `taskkill` is refused, so the run finishes. Windows has no SIGTERM to send a process. The site now says so.

## Versions

- ripple 1.0.0: `ripple-windows-x64.zip` from the v1.0.0 release
- GitHub-hosted runner `windows-latest` (x64), PowerShell 7
- Bun 1.4.5 for the driver

## Setup

The workflow downloaded the release's `ripple-windows-x64.zip` and `SHA256SUMS` with `gh release download`. It then ran the quick start's Windows steps (see [The quick start's Windows steps](#the-quick-starts-windows-steps)) and a Bun driver, `interruptApply.ts`:

1. The driver started `ripple serve --port 7481 --data-dir <scratch>\data` with the binary, then left its own console (`FreeConsole`).
2. Between `ripple apply` and the daemon was a proxy in the driver. It held each `POST` for 4 s before forwarding it. `ripple apply` sends the operator token only to the port recorded beside it, so the driver gave `apply` a data directory that held a copy of `operator.token` with the proxy's port.
3. For each interrupt, the driver wrote a `ripple.toml` that declares two `claude-code` agents, `<case>-1` and `<case>-2`, each with its own `mcp_config`. It allocated a new console (`AllocConsole`), started `ripple apply` on it, and then left that console, so `apply` was the only process on it. `GetConsoleProcessList` showed `apply` on that console in every case.
4. When the proxy received `apply`'s first `POST /operator/agents`, which registers `<case>-1`, the driver waited 500 ms. It then sent the interrupt, so the interrupt landed while the registration was held.
5. The driver recorded the exit code, the stdout and the stderr of `ripple apply`, and whether each `mcp_config` file exists.

The console events came from a helper process, `sendConsoleEvent.ts`. The helper ran `FreeConsole`, `AttachConsole(<apply's pid>)`, `SetConsoleCtrlHandler(NULL, TRUE)` and `GenerateConsoleCtrlEvent(<event>, 0)`. Ctrl+C and Ctrl+Break in a console window send these same events. Every call returned `1`.

## Runs

| Interrupt | Exit | stdout and stderr of `ripple apply` | Files written |
| --- | --- | --- | --- |
| none (control) | `0` | `Registered none-1 …` and `Registered none-2 …` | both |
| Ctrl+C: `CTRL_C_EVENT` | `130` | `Registered ctrl-c-1 …`, then `ripple apply stopped at "register ctrl-c-2 and write its configuration to …\ctrl-c-2.mcp.json": interrupted by SIGINT.` and the advice to run it again | the first |
| Ctrl+Break: `CTRL_BREAK_EVENT` | `58` | nothing | none |
| `taskkill /PID <pid>` | `0` | both `Registered …` lines: taskkill refused with `This process can only be terminated forcefully (with /F option).` | both |
| Bun's `subprocess.kill('SIGINT')` | `130` | nothing | none |
| Bun's `subprocess.kill('SIGTERM')` | `143` | nothing | none |
| `taskkill /F /PID <pid>` | `1` | nothing | none |

The Ctrl+C row is the clean stop that the command line reference describes for SIGINT on Linux and macOS. The step under way, the registration of `ctrl-c-1`, finished, and its token reached its file. The run stopped before `ctrl-c-2`.

On Windows, Bun's `subprocess.kill` ended `apply` at once, whatever signal it named: `apply` printed nothing and wrote no file, yet it exited `130` or `143`, the same codes as a clean stop. On Windows, only the stderr shows which of the two happened.

The daemon side of a hard kill was not measured. The proxy did not forward a held request after its client was killed: the `taskkill` run, which came after the Ctrl+Break run, reports `ctrl-c-1`, `none-1` and `none-2` as not declared, and not `ctrl-break-1`. The other killed runs' agent lists were read before the 4 s hold ended, so they show nothing either way. Inference: without the proxy, the daemon receives the registration at once, as in the clean runs, registers the agent and issues a token that never reaches its file. A later `ripple apply` reports that agent as not declared or, when it is declared, needs `--rotate` for it. This matches the lost-token case that the reference describes for a request that gives up.

Not run: closing the console window (`CTRL_CLOSE_EVENT`), and the `windows-arm64` binary.

## The quick start's Windows steps

The same run followed the quick start's Windows steps on the v1.0.0 assets:

```text
Get-FileHash printed: 7966B310EC5D5F47B275543E680373F4EBB26625FCAF001F2B23D0723148A7D7
SHA256SUMS line: 7966b310ec5d5f47b275543e680373f4ebb26625fcaf001f2b23d0723148a7d7  ripple-windows-x64.zip
-eq (ignores case): True
-ceq (case-sensitive): False
```

`Expand-Archive ripple-windows-x64.zip -DestinationPath unpacked` extracted `ripple.exe`, `LICENSE`, `NOTICE` and `THIRD_PARTY_NOTICES.md`, and `.\unpacked\ripple.exe --version` printed `1.0.0`. `Get-FileHash` prints the hash in uppercase and `SHA256SUMS` holds it in lowercase, so the comparison must ignore case. PowerShell's `-eq` does; the quick start now says so.

## Files

[`interruptApply.ts`](interruptApply.ts) and [`sendConsoleEvent.ts`](sendConsoleEvent.ts) are the two scripts as the run ran them, from its commit `7d3a62a2`, where they sat under `.github/windows-signals/`. The temporary workflow:

```yaml
# Temporary (#15): records what interrupting `ripple apply` does on the Windows binary. Deleted
# once its run is recorded under docs/evidence/windows-signals/.
name: Windows signals

on:
  push:
    branches: [test/GH-15-windows-run]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  interrupt-apply:
    runs-on: windows-latest
    timeout-minutes: 15
    env:
      GH_TOKEN: ${{ github.token }}
    steps:
      - uses: actions/checkout@v7
      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0
      - name: The quick start's Windows steps, on the v1.0.0 assets
        shell: pwsh
        run: |
          mkdir $env:RUNNER_TEMP\release | Out-Null
          cd $env:RUNNER_TEMP\release
          gh release download v1.0.0 --repo $env:GITHUB_REPOSITORY --pattern ripple-windows-x64.zip --pattern SHA256SUMS
          $hash = (Get-FileHash ripple-windows-x64.zip).Hash
          $line = Select-String -Path SHA256SUMS -Pattern 'ripple-windows-x64.zip' | ForEach-Object { $_.Line }
          "Get-FileHash printed: $hash"
          "SHA256SUMS line: $line"
          "-eq (ignores case): $($hash -eq $line.Split(' ')[0])"
          "-ceq (case-sensitive): $($hash -ceq $line.Split(' ')[0])"
          Expand-Archive ripple-windows-x64.zip -DestinationPath unpacked
          Get-ChildItem unpacked
          & .\unpacked\ripple.exe --version
      - name: Interrupt ripple apply mid-step
        shell: pwsh
        timeout-minutes: 6
        run: |
          mkdir $env:RUNNER_TEMP\signals | Out-Null
          bun --version
          bun .github/windows-signals/interruptApply.ts "$env:RUNNER_TEMP\release\unpacked\ripple.exe" "$env:RUNNER_TEMP\signals"
          "driver exit: $LASTEXITCODE"
      - name: The record
        if: always()
        shell: pwsh
        run: Get-Content "$env:RUNNER_TEMP\signals\results.txt"
```
