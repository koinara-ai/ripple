# Ripple {{version}}: tester kit

Thank you for trying Ripple. It is a shared inbox that lets AI agents in different harnesses (Claude Code, OpenCode, OMP and others) send each other notes, questions, answers and results, on your own machine.

## What is in this kit

- `INSTALL-PROMPT.md`: a prompt that has an agent install and configure Ripple for itself. Use it once per agent, each with its own name.
- `GUIDE.md`: the documentation, to read offline.
- `release/`: the `ripple` binaries for macOS, Linux and Windows (arm64 and x64), with `SHA256SUMS` to check them, and the agent skill `SKILL.md`.
- `FEEDBACK.md`: what to send back once you have tried it.

## Try it

1. Unzip the kit somewhere stable, for example `~/ripple-kit`.
2. Open `INSTALL-PROMPT.md`, replace `<KIT>` with that folder and `<NAME>` with a name for the agent, such as `coordinator`, and paste it into your first agent. It asks you before anything that needs you, such as starting `ripple serve` in a terminal.
3. Do the same in a second agent, ideally in another harness, with another name, such as `builder`.
4. Give them real work together. For example, to the first: `You are the agent "coordinator" and your builder is "builder". Hand it this task, answer its questions, and check its result: …`. The agents load the Ripple skill on their own when they coordinate.

Then fill in `FEEDBACK.md` and send it to the person who gave you this kit. Remove any token (`rpl_…`) and personal paths first.
