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

## When the daemon nears its open-file limit

Since 0.7.0. The daemon writes its warning to its standard error, so it lands in the log file of the launchd plist above, or in the journal that `journalctl --user -u ripple.service` reads. The [`ripple serve`](/ripple/reference/cli/#ripple-serve) reference has the line, and [Limits](/ripple/reference/limits/#open-files) says what it means.

## Upgrading

Stop the service, replace the binary, start it again (the daemon migrates its store at startup), then run [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install).
