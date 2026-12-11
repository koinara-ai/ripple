# Security policy

## Supported versions

Ripple is before 1.0: security fixes go into the latest release only.

## Reporting a vulnerability

Report it privately, never in a public issue. On GitHub, open the repository's **Security** tab and choose **Report a vulnerability**.

Include:
- the version (`ripple --version`) and the platform;
- the steps that reproduce it;
- what an attacker gains.

Replace every token (`rpl_…`, `rpo_…`) and remove personal data before you send it. Expect a first reply within a week. The fix is released, and credited if you wish, before the report is made public.

## What Ripple protects today

Ripple runs on one machine and trusts its OS user. It serves loopback only, every agent call carries a bearer token, and messages are not encrypted at rest or end to end yet. The README's [Status](README.md#status) section has the details. A report that needs code already running as the same OS user is out of scope: that user can already read Ripple's data.
