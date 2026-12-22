# Idle power saver (`dsh-power-idle`)

A DSH bundle (Host + one More-menu row): **arm one cycle before you leave,
and when DSH has nothing productive left running, this machine hibernates** so an
unattended PC does not stay awake all night.

Windows only. It reads the live agent registry (`agents.list()`, `agent/status`,
`agent/disposed`), the human-wait events (`approval/request`,
`user-questions/request`), and the background-job registry (`jobs.events`); it
performs the action with the standard Windows commands:

## Install

```sh
# from npm
dsh plugin --profile desktop add dsh-power-idle

# straight from this repository's release asset
dsh plugin --profile desktop add https://github.com/jusway/dsh-power-idle/releases/latest/download/dsh-power-idle-1.0.0.tgz

# from a checkout
dsh plugin --profile desktop add github:jusway/dsh-power-idle

# or from the packed tarball on any machine
dsh plugin --profile desktop add ./dsh-power-idle-1.0.0.tgz
```

In the app: **Plugins → Add plugin**, or `plugin_manager` `install_bundle` with
`dsh-power-idle` (npm) / an absolute tarball path.

## Development

`test/logic-test.mjs` builds a fake Cordis context and checks the human-wait
rule and the `enabled: false` path; it uses node builtins only:

```sh
npm test
```

The bundle is a linked local directory while developing: after editing files,
call `set_plugin` on the `power-idle` row (or edit the profile patch) to
recompose, then reload the page for the client half.

| action | command |
| --- | --- |
| `hibernate` (default) | `shutdown.exe /h` |
| `sleep` | `rundll32.exe powrprof.dll,SetSuspendState 0,1,0` |
| `shutdown` | `shutdown.exe /s /t 0` |
| `lock` | `rundll32.exe user32.dll,LockWorkStation` |
| `none` | nothing (status only) |

Windows converts a plain sleep request to hibernate while hibernation is enabled
(it is enabled on this machine), so `hibernate` is the predictable choice.

## The button (one-shot arming)

A **"Sleep after work, once" row sits in the sidebar panel list's More menu**
(slot `sidebar.panellist.actions`) — the shell's additive seat for extra menu
rows. The buttons in the very top window bar (应用 / 编辑) are the native
Electron menu, which a Web plugin cannot extend; the sidebar brand row's mark and
name are single-seat slots owned by the shipped UI; and the row holding the
account button and the update pill has no extension seat at all (the update
indicator is hard-coded). It is off by default and does nothing until you arm it:

- **Click once = arm one cycle.** The tooltip shows what the plugin sees (running
  sessions, busy jobs, idle countdown).
- While armed, the plugin waits for DSH to go quiet, then performs the action
  **once** and consumes the arm.
- After the machine wakes, the button is off again — one click never survives a
  sleep cycle, so waking the PC does not put it straight back to sleep.
- Armed state lives in the Host process, so it also resets on restart or on a
  full power cycle.

The row is root-scoped: it is reachable with or without an open session, and the
menu closes right after the click.

## What counts as "running"

A power action requires **none of these** for `graceSeconds`:

1. a session whose agent status is `running` **and** whose turn is not parked on
   a human — a turn waiting for your **approval** or your **answer** does not
   count, because nobody is there to unblock it after hours (`ignoreHumanWaits`);
2. a running background job (`run_in_background`, tool jobs; `considerJobs`);
3. the machine is being used: keyboard and mouse untouched for `awaySeconds`;
4. hibernation is available (`powercfg /a` lists `休眠` / registry
   `HibernateEnabled`).

Also required: the one-shot arm is set (or `requireArm: false` for the fully
automatic mode), and at least one session has run since the Host started.

## Configuration

The bundle inserts one row, `power-idle`; this profile also sets its config in
`cordis.patch.yml`. Every field is optional — omitted fields use the defaults
below. A matching `- id: power-idle` entry in the profile patch replaces the
row's complete config.

| field | default | meaning |
| --- | --- | --- |
| `enabled` | `true` | master switch; while `false` the routes stay up so the button can show "switched off", but no listener or countdown runs |
| `action` | `hibernate` | `hibernate` / `sleep` / `shutdown` / `lock` / `none` |
| `graceSeconds` | `300` | how long nothing may be working before acting |
| `dryRun` | `false` | `true` rehearses: it logs and writes status but never acts |
| `requireArm` | `true` | act only after the button armed one cycle; `false` = arm automatically whenever a session runs |
| `ignoreHumanWaits` | `true` | sessions parked on an approval or a question do not count as running |
| `considerJobs` | `true` | a running background job counts as busy |
| `requireActivity` | `true` | automatic mode only: never act before at least one session has run since boot |
| `requireUserAway` | `true` | postpone while you are still using the keyboard or mouse |
| `awaySeconds` | `120` | how long the keyboard and mouse must be untouched |
| `tickSeconds` | `5` | sampling interval |

## The two web routes

The button talks to the Host over two routes registered on the DSH web server:

| route | method | body |
| --- | --- | --- |
| `/dsh-power-idle/status` | GET | — |
| `/dsh-power-idle/arm` | POST | `{"armed": true\|false}` |

Both use `auth: 'required'` (the browser login cookie DSH mints for the page),
require an owner peer, and the POST additionally requires
`content-type: application/json` plus the `x-dsh-power-idle: 1` header. A random
web page in another tab cannot reach them; without the cookie the server answers
401/403.

## Diagnostics

`<DSH home>\plugin-data\dsh-power-idle\` (on this machine
`C:\Users\<you>\.dsh\plugin-data\dsh-power-idle\`):

| file | content |
| --- | --- |
| `status.json` | current decision state: working sessions, parked sessions, busy jobs, idle countdown, arm state, last action |
| `events.ndjson` | one JSON record per decision, deferral, arm, action and failure |

`shutdown.exe`/`rundll32` are frozen by the very suspend they request, so a
non-zero exit **after** a real hibernation is expected: the log records it as an
`exitNote` (an `info` line), not as a failure. A genuine rejection is visible as
`power action process ended:` with the command's message.

## Behaviour and limits

- "No session is running" means no live agent in this DSH host is doing work —
  across all workspaces, not one workspace. A session parked on your approval or
  question is excluded only because nobody can answer it overnight.
- The countdown restarts whenever work, a job, or the keyboard becomes active
  again; the machine is not put to sleep in the middle of a running turn.
- It cannot see non-DSH work: a compilation in another app, a download, or a
  Windows Update does not keep it awake. Raise `requireUserAway`/`graceSeconds`
  if that matters.
- A manual `/compact` runs in the agent's `maintenance` phase, which reports
  `idle`; keep `graceSeconds` well above the compaction time.
- With hibernation off the plugin logs the rejected action and stays armed-until-
  consumed, rather than sleeping.
