---
title: Upgrade Ripple
description: Stop the daemon, back up its data directory, replace the binary and start it again, so it migrates the store.
sidebar:
  order: 4.5
---

The end result: the [daemon](/ripple/learn/agents-and-addresses/#daemon) runs the release you installed on the same store, with every agent, message and conversation it had. A store written by any release opens in a later one. The daemon migrates it when it starts, and nothing else changes it.

The examples use the default data directory, `~/.local/share/ripple` on Linux and macOS. [`RIPPLE_DATA_DIR`](/ripple/reference/cli/#ripple_data_dir) names it when you set another, and `%LOCALAPPDATA%\ripple` is the default on Windows.

## 1. Stop the daemon

Stop [`ripple serve`](/ripple/reference/cli/#ripple-serve) with Ctrl-C, or stop its service as [Keep the daemon running](/ripple/guides/keep-the-daemon-running/) sets it up:

```sh
launchctl bootout gui/$(id -u)/dev.ripple.serve   # macOS
systemctl --user stop ripple.service              # Linux
```

Your agents' sessions can stay open. Their calls fail while the daemon is down, and work again once it is back, with the same tokens.

## 2. Back up the data directory

Copy the whole data directory, keeping its mode:

```sh
cp -Rp ~/.local/share/ripple ~/.local/share/ripple-backup
```

It holds the store, `ripple.db`. The migration is one way: once a release has started on the store, an older binary refuses it, so this copy is the only way back.

## 3. Replace the binary

Install the release as the [quick start](/ripple/start/quick-start/) does. Check it:

```sh
ripple --version
```

## 4. Start the daemon

Start [`ripple serve`](/ripple/reference/cli/#ripple-serve), or its service, again. It migrates the store before it serves, then prints [its startup line](/ripple/reference/cli/#ripple-serve), which names the version you installed.

Run every `ripple` command with the binary you installed. An operator command of another release is refused, as the [CLI refusals](/ripple/reference/cli/#refusals) say.

## 5. Update what each agent reads

Run [`ripple skill install`](/ripple/reference/cli/#ripple-skill-install), or [`ripple apply`](/ripple/reference/cli/#ripple-apply) with a `ripple.toml`, so the agent skill matches the release, as [Install the agent skill](/ripple/guides/install-the-agent-skill/#after-every-upgrade) says. Update a harness plugin as [Connect a harness](/ripple/guides/connect-a-harness/) says.

## Going back

An older binary refuses a migrated store and exits with `1`, as [`ripple serve`](/ripple/reference/cli/#ripple-serve) says.

To go back, stop the daemon, move the migrated data directory aside, copy the backup in its place, and start the older binary:

```sh
mv ~/.local/share/ripple ~/.local/share/ripple-migrated
cp -Rp ~/.local/share/ripple-backup ~/.local/share/ripple
```

Delete `ripple-migrated` once the older binary serves.

Messages sent after the upgrade are lost, since the backup was taken before them. [`ripple serve`](/ripple/reference/cli/#ripple-serve) refuses a data directory that other users can open, so restore it with its mode, `700`, as `cp -Rp` keeps it.
