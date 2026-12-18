---
title: Keep the daemon running
description: Run ripple serve as a user service with launchd on macOS or systemd on Linux.
sidebar:
  order: 4
---

The end result: the [daemon](/ripple/learn/agents-and-addresses/#daemon), [`ripple serve`](/ripple/reference/cli/#ripple-serve), starts at login and restarts if it stops. Running it as a user service also keeps the port yours while you are logged in, so no other user on a shared machine can listen on it and collect the tokens your harnesses send.

## macOS: launchd

Save as `~/Library/LaunchAgents/dev.ripple.serve.plist`, with the path to your binary and your own home in the log path (launchd does not expand `~`; a log under `/tmp` would be readable by other users):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>dev.ripple.serve</string>
  <key>ProgramArguments</key>
  <array><string>/usr/local/bin/ripple</string><string>serve</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>/Users/ada/Library/Logs/ripple-serve.log</string>
</dict>
</plist>
```

```sh
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/dev.ripple.serve.plist
```

## Linux: systemd

Save as `~/.config/systemd/user/ripple.service`:

```ini
[Unit]
Description=Ripple daemon

[Service]
ExecStart=/usr/local/bin/ripple serve
Restart=on-failure

[Install]
WantedBy=default.target
```

```sh
systemctl --user enable --now ripple.service
journalctl --user -u ripple.service
```

## With hooks

The units above run [`ripple serve`](/ripple/reference/cli/#ripple-serve) without `--config`, so the daemon reads no file and runs no hook of yours, only the default hook `loop-guard`. To run the hooks of your `ripple.toml`, give the unit its absolute path. In the launchd plist:

```xml
  <key>ProgramArguments</key>
  <array><string>/usr/local/bin/ripple</string><string>serve</string><string>--config</string><string>/Users/ada/team/ripple.toml</string></array>
```

In the systemd unit:

```ini
ExecStart=/usr/local/bin/ripple serve --config /home/ada/team/ripple.toml
```

The file's [`[daemon]`](/ripple/reference/configuration-file/#daemon) settings apply to the service too, for its port and data directory.

- The daemon reads the file once, when it starts. After each edit, restart the service: `launchctl kickstart -k gui/$(id -u)/dev.ripple.serve` on macOS, or `systemctl --user restart ripple.service` on Linux.
- A `run` that names a bare command is looked up on the service's `PATH`, which is shorter than your shell's. Write the program's path instead, or put its interpreter first, by absolute path. A script that starts with `#!/usr/bin/env bun` passes the startup check, then exits `127`, because `env` cannot find `bun` on that `PATH`. Write `run = ["/Users/ada/.bun/bin/bun", "/Users/ada/hooks/scan.ts"]` instead.
- [`ripple serve`](/ripple/reference/cli/#ripple-serve) exits `1` before it listens when the file's hooks break a rule, and prints the errors that [`ripple config check`](/ripple/reference/cli/#ripple-config-check) prints. That includes a `run` that names no program: [`run`](/ripple/reference/configuration-file/#run) lists each refusal it can print.

## When the daemon nears its open-file limit

The daemon writes its warning to its standard error, so it lands in the log file of the launchd plist above, or in the journal that `journalctl --user -u ripple.service` reads. The [`ripple serve`](/ripple/reference/cli/#ripple-serve) reference has the line, and [Limits](/ripple/reference/limits/#open-files) says what it means.

## Upgrading

Stop the service, back up the data directory, replace the binary and start it again, as [Upgrade Ripple](/ripple/guides/upgrade-ripple/) explains: the daemon migrates its store at startup.
