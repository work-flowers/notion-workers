# buttondown-tools

One Notion custom-agent tool, `createSubscriber`, that adds someone to the
workFlowers Buttondown newsletter by email.

## What it does

`createSubscriber` takes an email plus optional notes, tags and key/value
metadata, and creates the subscriber in Buttondown through the Zapier SDK
(Buttondown's `subscriber` write action).

- **Merges by default.** An existing subscriber with the same email is updated
  rather than rejected (`merge: false` to fail instead).
- **No auto-activation by default.** New subscribers go through Buttondown's
  normal opt-in. The agent sets `automaticallyActivate` only when the person has
  clearly consented.

Each call runs one Zapier action, so it bills one Zapier task.

## Setup

| Variable | Value |
|---|---|
| `ZAPIER_CLIENT_ID` | Zapier SDK client credential |
| `ZAPIER_CLIENT_SECRET` | Zapier SDK client credential |
| `BUTTONDOWN_CONNECTION_ID` | optional; otherwise the first Buttondown connection on the Zapier account is used |

The Zapier credential pair is shared with other workers; see the rotation
checklist in the repo root `CLAUDE.md`.

## Deploy

```shell
./scripts/deploy.sh buttondown-tools   # from the repo root
```
