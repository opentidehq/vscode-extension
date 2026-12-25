---
name: backtest
license: EUPL-1.2
description: >-
  Alert budgets and backtesting with opentide: when to run opentide backtest (before merging a new or
  changed rule, --changed in CI, --all to measure the debt), how to read a result (status, level,
  fidelity native, replayed or estimated, lower bounds such as timed_out, truncated and partial, notes
  such as clipped, unsupported versus unreachable, grandfathered, no_data), how to write a
  backtest.toml budget, override and exception through the two-pull-request flow with CODEOWNERS, how
  to tune a noisy rule with --samples, the backtest_rule MCP tool, --plan for an offline look, and
  --calibrate. Never promises an accuracy: calibration is per platform. Use when a rule may raise too
  many alerts, when a pull request fails the backtest check, when a result says over, incomplete,
  unreachable or would_deactivate, or when setting or changing an alert budget.
---

# Backtest: how many alerts will this rule raise?

A rule can pass `opentide validate` and still put four hundred alerts a day in front of an analyst.
`opentide backtest` replays a rule over a past window on the tenants its release would deploy it to,
and counts the **alerts** it would have raised (not the rows its query returns). The **alert budget**
(`.opentide/configurations/backtest.toml`) is the limit a rule has to stay within, and the gate that
fails a pull request when it does not.

> **Pair with**: `opentide-rule` (the rule being tuned), `detection-engineering` (PR scope and
> lifecycle), and the platform skill of the block you are measuring (what the platform's alert model
> and tuning levers are).

> **The contract.** opentidehq/specifications holds the behaviour in `specs/backtest.md`; opentide's
> own pages are the reference: `docs/cli/backtest.md`, `docs/usage/concepts/alert-budgets.md`,
> `docs/usage/configuration.md` (the `backtest.toml` keys and validation codes) and `docs/mcp/tools.md`.
> Do not describe a flag, a key or a status that is not on those pages, and read the installed
> engine's own help (`opentide backtest --help`, `opentide --json commands`) before relying on one.

> **No accuracy is promised.** A backtest is a measurement with a method, and it can be wrong. How far
> to trust it is set per platform by its fidelity, its notes and its calibration, and the maintainers
> have not yet calibrated any platform on real tenants. Say so when you report a number, and never
> present a count as exact.

---

## 1. Is it available here?

Check the installed engine, never assume:

```bash
opentide --json info          # platforms[].backtest: {"state": ..., "fidelity": ...}
opentide backtest --help
```

`state` is `available` (a backtester has shipped at that `fidelity`), `pending` (a target fidelity,
nothing shipped: the command stays hidden) or `unsupported` (the platform has no backtest, `fidelity`
is `null`). The `backtest_rule` MCP tool is not listed, and answers `operation_unsupported`, until a
platform's backtest ships. `opentide doctor` shows the capability per enabled platform.

The fidelity each platform ships is in `coverage.json` (`backtest`) and in the "Backtest" note of
each platform skill (section 9 lists them).

---

## 2. When to run it

| Moment | Command | Why |
|---|---|---|
| Writing a new rule, or editing a rule's query, threshold, grouping or schedule | `opentide backtest --file <rule.yaml>` or `--uuid <uuid>` (add `--tenant <name>`) | Know the alert rate before review, not after deploy |
| Before merging, in CI | `opentide backtest --changed --platform <platform> --format markdown --output ...` | The rules the change touches, against the merge base. `opentide setup ci` generates one such step per enabled platform that can backtest on pull requests (`--backtest` is its default; `--no-backtest` removes it) |
| Measuring the catalogue's debt, scheduled or by hand | `opentide backtest --all` | Every rule against its budget with no base, so nothing is grandfathered. Generated pipelines add no scheduled job: a team schedules `--all` and `--calibrate` itself |
| Looking before touching a tenant | `opentide backtest ... --plan` | Offline (section 7) |
| Checking whether a platform's numbers deserve trust | `opentide backtest --calibrate --platform <platform> --window 30d` | A report, never a gate (section 8) |

Name what to measure with exactly one of `--changed`, `--all` or `--file`/`--uuid`; any other
combination, or none, is a usage error (exit `2`). `--platform` and `--tenant` narrow the run (a
tenant is never added that the rule does not reach). `--window 1d` to `90d` (default
`[backtest] window`, `14d`) or `--from`/`--to` (whole UTC days) set the window. `--as-deployed`
measures each rule where and as its current status deploys it (a `DEVELOPMENT` rule on its staging
tenant) instead of where its release would.

A rule is measured where its **release** would deploy it, because the budget protects the production
queue and a `DEVELOPMENT` rule is on its way there. A rule that is retired (file deleted, block
dropped, `DISABLEMENT`/`DELETION`) is `skipped` (`retired`); one byte-identical on base and head is
`skipped` (`unchanged`), so editing a description or a tag costs nothing.

A backtest never writes to a tenant: it uses search, preview and test endpoints only. The one
exception is a Datadog tenant that opts into `native_jobs` (a historical job, always deleted
afterwards). It reports counts, never rows.

---

## 3. How to read a result

Each rule on each tenant is one result with a **status**, a **level** (`off`, `info`, `warning`,
`error`; only `error` exits `1`), a **fidelity**, and optional **lower_bound** and **notes**. In the
JSON, `--json backtest` prints `{window, results, summary}`.

### Status (the first that applies)

| Status | Meaning | What to do |
|---|---|---|
| `within` | Within budget (a limit is breached only when strictly greater) | Nothing |
| `over` | `daily_mean`, `daily_peak` or `max_increase` breached (`breaches` names which) | Tune the rule (section 6), or, if it is noisy by design, an exception (section 5) |
| `grandfathered` | Over budget, but already over on the base and no worse (mean and peak each no higher). Never above `warning` | Passes. A touched rule should still be brought down when you can |
| `excepted` | Over budget, but a reviewed, unexpired exception covers it | Passes. Check the exception's `owner` and `expires` |
| `would_deactivate` | The platform would have disabled the rule: a volume guardrail was crossed | Cannot be excepted. Cut the volume |
| `incomplete` | A lower bound that looks within budget, or fewer than 3 days of data. Never reported as passing | Widen what limited it (below), then re-run |
| `no_data` | The rule's source had no events in the window: zero proves nothing | Check the source and the tenant's data, not the rule's quietness |
| `unsupported` | The platform, the rule type or the schedule has no backtest. Level `info`: it passes, and it is **not** "within budget" | Nothing to fix; say it was not measured |
| `unreachable` | The tenant could not be queried: an unset or refused credential, the network, or a query the tenant rejected (`query_rejected`) | Fix the credential or network; the result names the variables to set. Level `unmeasured` |
| `skipped` | `unchanged` or `retired`. Level `off` | Nothing |

**`unsupported` is not `unreachable`.** Unsupported has nothing to count and passes at `info`.
Unreachable could have been counted and was not: it fails once the gate is on (`unmeasured` resolves
to `breach` unless set).

### Fidelity: how the count was obtained

| Fidelity | In plain words |
|---|---|
| `native` | The platform's own engine replayed the rule (Elastic rule preview, Google SecOps test rule, Datadog historical job) |
| `replayed` | opentide ran every run of the rule and applied the platform's alert model itself |
| `estimated` | Anything less: a sample of runs (extrapolated, checked on the upper end of a 90% interval), a streaming rule approximated by one search, a span past retention, or time functions that could not be rebased. The notes say which |

All three are checked against the budget. An over-budget `estimated` result has its own level,
`estimated_breach`, so a team can fail the build on replays and warn on estimates. Until a platform
is calibrated on a real tenant, treat an `estimated` result as a warning, not a verdict.

### Lower bounds and notes

A **lower bound** means the count may be too low and more data can only add alerts. The result's
`lower_bound` lists why: `truncated` (a row cap was hit), `aborted`, `partial` (the platform answered
partially), `timed_out` (`[backtest] timeout` ran out), `quota_exhausted`. Already over budget, a
lower bound is `over`; within budget, it is `incomplete`, never a pass. In the table a `≥` before a
number marks it; the Markdown report says "at least".

**Notes** say what else a reader should know and never make a count a lower bound: `clipped` (the data
starts after the window does, so the rate is over fewer days), `sampled`, `streaming`,
`retention_limit` (the rule's lookback is longer than the platform keeps data: the result is
`estimated`), `time_relative_query`, `state_reset` (a chunked native backtest lost suppression state
at a boundary, so the count may be a little high), `config_changed`, `exception_pending`,
`exception_expired`, `job_may_remain` and `self_check_mismatch` (a folded replay disagreed with its
own check: a bug to report).

Read the **Table** for a person (one row per result above `off`, `*` marks the breached limit, `new`
means no base), `--format json` for scripts (every result at every level), `--format markdown` for a
pull-request comment (starts with `<!-- opentide-backtest -->`, never `--samples`) and
`--format sarif` for code scanning on the diff.

### Exit codes

`0`: no result at `error`. `1`: a result at `error` (`backtest_over_budget` for `over` or
`would_deactivate`, `backtest_unmeasured` when only an `incomplete` or `unreachable` one is). `2`: a
usage error, a `backtest.toml` that fails validation, a checkout `--changed` cannot read, or a report
that cannot be written; never a pass. Ctrl-C ends with `130` and no report: not a pass either. The
bundled default budget measures and reports and fails nothing, so nothing is `error` until the team
turns the gate on.

---

## 4. Writing a `backtest.toml` budget

The file is `.opentide/configurations/backtest.toml`. Every key has a default, so state only what
differs. `opentide validate` checks it (codes `backtest_*`). `opentide
deploy` never reads it: the budget is a review gate, not a deploy gate.

```toml
[backtest]
window = "14d"                 # whole UTC days, "1d" to "90d"
max_queries_per_rule = 200     # past this, runs are sampled and the count is estimated
timeout = "30m"
max_exception_days = 90        # the furthest an exception may expire (1 to 365)

[budget]                       # every rule on every tenant, unless an override says otherwise
daily_mean = 5                 # mean alerts a day
daily_peak = 25                # alerts on the busiest UTC day
# max_increase = 2             # alerts a day a change may add to the base's mean; not set by default
breach = "error"               # "error" | "warning" | "info" | "off"; the bundled default is "warning"
# unmeasured = "error"         # incomplete or unreachable results; default: as breach
# estimated_breach = "warning" # an over-budget estimate, never above breach; default: as breach
grandfather = true             # a rule already over budget may change if it gets no worse
```

Turning the whole gate on is `[budget] breach = "error"`. The documented keys are exactly: `[backtest]`
`window`, `max_queries_per_rule`, `timeout`, `max_exception_days`; `[budget]` `daily_mean`,
`daily_peak`, `max_increase`, `breach`, `unmeasured`, `estimated_breach`, `grandfather`; `[[overrides]]`
`name`, `conditions` and at least one budget key; `[[exceptions]]` `name`, `rule`, `tenants`, `reason`,
`owner`, `expires` and at least one budget key. Use no other.

**Why two limits.** `daily_mean` is the load on the queue; `daily_peak` catches the rule that is quiet
for twelve days and floods on the thirteenth, which a mean hides. `daily_peak` may not be below
`daily_mean` for any resolved budget (`backtest_peak_below_mean`).

**Overrides** are applied top to bottom after `[budget]`, in file order; each sets only the keys it
names, and the later one wins a key both set. `conditions` match on `platforms`, `tenants`,
`severity` (exact case: `Informational`, `Low`, `Medium`, `High`, `Critical`), `status` and `flags`;
a condition matches when every key matches and a key matches when any value does. An empty
`conditions` is an error. There is no condition for one rule: that is an exception.

```toml
[[overrides]]
name = "precise-high"
conditions = { severity = ["High", "Critical"] }
daily_mean = 2
daily_peak = 10

[[overrides]]
name = "informational"         # last: not triaged, so never gated, whatever matched above
conditions = { severity = ["Informational"] }
breach = "off"
```

Put broad overrides first, specific ones last, and the override that switches a class of rules off
last, so that no later entry can turn it back on. `opentide backtest --plan` prints which source
(`[budget]`, `override <name>`, `exception <name>` or `as breach`) set each key of each rule, with no
tenant.

**Adopting the gate on a catalogue that is already noisy**, in this order, none of which blocks anyone
until the last:

1. Start with the bundled default (measure and report, fail nothing); `opentide setup ci` adds the pull-request steps.
2. Read a week of reports: which rules are `over`, how many results are `unreachable` or `incomplete`, and the fidelity of each platform.
3. Measure the debt: `opentide backtest --all --plan`, then `opentide backtest --all --platform <p> --format markdown --output backtest-debt.md`.
4. Set the budget to what the SOC can triage, with overrides per severity or tenant and `breach = "off"` for classes nobody triages. A budget set to today's noise is a budget nobody believes.
5. Turn the gate on one platform at a time with an override, so a platform whose calibration is not good enough yet stays at `warning`:

   ```toml
   [[overrides]]
   name = "gate-sentinel"
   conditions = { platforms = ["sentinel"] }
   breach = "error"
   ```

6. Burn down the grandfathered rules by tuning them; give a rule that is noisy by design an exception, not a higher budget for everyone.

A tenant may carry a `[tenants.backtest]` table of `$NAME` placeholders for a **read-only credential**
used for backtests alone (`docs/usage/configuration.md`, "A read-only credential for backtests"), so
CI never holds a write scope. Without it a backtest signs in with the tenant's `setup` credential.
Never write a literal secret there: it is refused (`backtest_invalid_value`).

---

## 5. Exceptions: the two-pull-request flow

An exception is a budget for **one rule**, on some tenants or all, with a reason, an owner and an end:

```toml
[[exceptions]]
name = "DET-1432"
rule = "9f3c2a1e-0d4b-4c6e-8a2f-1b7d5e3c9a40"
tenants = ["sentinel-prod"]    # optional; every tenant when absent
daily_mean = 60
daily_peak = 150
reason = "Noisy by design during the Entra ID migration; automated triage closes 95%."
owner = "soc-detection"
expires = 2027-01-15           # the last day it applies
```

The rule is that **a pull request cannot raise its own budget.** With `--changed`, the whole
`.opentide/configurations/` folder is read from the base commit through git, so budgets, exceptions and
tenants come from the default branch. A rule over budget whose exception the *same* pull request adds
stays `over`, with the note `exception_pending`. So:

1. **Pull request 1: the exception alone.** The `over` report prints the `[[exceptions]]` block to merge, filled in from the measurement with 20% headroom, rounded up (a sampled result on the upper bound of its 90% interval; `daily_peak` never below `daily_mean`; `expires` is today plus `max_exception_days`). Replace the `TODO` name, `reason` and `owner`. Open it as its own pull request; `CODEOWNERS` routes `/.opentide/configurations/backtest.toml` to the people who own the SOC's queue (for example `@example-org/soc-detection`), who review it.
2. **Pull request 2: the rule.** After the exception has merged, re-run the rule's check: the result is `excepted`, level `info`.

Properties to respect: an exception **ends** (`expires`; an expired one simply stops applying and
`validate` warns with `backtest_exception_expired`), **`would_deactivate` cannot be excepted**, two
exceptions for one rule that both list a tenant, or both list none, are an error
(`backtest_exception_overlap`), and an exception for a rule or tenant that does not exist is stale
(`backtest_exception_stale`). A change to a platform file's tenants or modifiers is likewise measured
with the base's, and every result carries `config_changed`.

Do not widen `[budget]` to make one rule pass, and do not pad `daily_mean` beyond the measurement:
the reviewers need the real number.

---

## 6. Tuning a noisy rule

1. **Measure and name the noise.** `opentide backtest --uuid <uuid> --tenant <tenant> --samples 5`
   adds the top N (1 to 20) grouping values: the entities that raised the most alerts, with exact
   counts. Compare the busiest day with the mean: a peak many times the mean is a burst (a deploy, a
   scanner, a migration), a high mean with a flat shape is a rule that is too broad.
2. **Fix the cause in the rule, with the platform's own levers** (the platform skill names them):
   narrow the query or exclude the benign population the samples show, raise a threshold, change the
   grouping so one entity is one alert, lengthen the suppression or throttle, set the right schedule
   and lookback so overlapping windows do not raise duplicates. Prefer a precise exclusion with a
   comment over a loose one: a silent exclusion is a detection gap.
3. **Re-run the same command** and compare `alerts/day`, the peak and the `base` column. Do not
   loop blindly: change one thing at a time and say what you changed.
4. **Do not tune only to the budget.** Check the rule still catches what its objective says (its
   signals, the true-positive scenario). A rule tuned to zero is `no_data` or `within` and useless.
5. **If it is noisy by design,** write down why and use an exception (section 5).

`--samples` values are entity names: they appear only in the table and the JSON, never in the
Markdown or SARIF a pull request shows, and a cached measurement taken with `--samples` is kept
readable by its owner only. Do not paste them into a pull request, an issue or a ticket unless the
people who read it may see those entities.

A measurement is cached in `.opentide/cache/backtest/` (git-ignored), one file per compiled rule,
alert model, tenant and window, so re-running an unchanged rule the same UTC day sends no query; a
changed rule is a miss. Delete the folder to measure again.

### The MCP tool `backtest_rule`

The MCP face of the command, for an agent tuning a rule to loop on its alert rate (edit, call, read).
It counts the alerts of **one rule**: give exactly one of `uuid` or `file`. Parameters: `platform`,
`tenant` (comma-separated), `window` (whole days, `1d` to `90d`), `as_deployed`, `samples` (0 to 20;
over 20 is capped and says so in `samples_capped`), `plan` and `live`.

- Without `live: true` it contacts no tenant. With `plan: true` it answers the plan; with neither it
  refuses (`isError: true`, `code: "usage_missing_option"`, `argument: "live"`) and the payload still
  carries the plan and the `next_actions` call that measures.
- `live: true` queries the tenants' data with the configured credentials. **Ask a person first.**
- The result is the command's `--json` document without its envelope, plus `supported`, `mode`
  (`plan` or `backtest`) and `exit_code`. A run whose gate failed (`exit_code` `1`) is an answer, not a
  failed call: read `status` and `failure` (`backtest_over_budget` or `backtest_unmeasured`).
- `job_may_remain` means a Datadog job the run created may still exist on the tenant: tell the
  person, and never claim it was cleaned up.

---

## 7. `--plan`: the offline look

`opentide backtest --changed --plan` (or `--all`, `--file`, `--uuid`, with `--platform` and
`--tenant`) runs the selection and the routing and extracts each block's schedule and alert model with
**no tenant, no credential and no network**. For each rule on each tenant it reports the status and
the strategy it maps to, the schedule (`every`, `lookback`, `delay`, the clock, or streaming), the
alert model and where its source is named, behaviours the model leaves off because no vendor source
confirms them, why a rule's alerts are not counted, the budget that applies with each key's source,
`unsupported` with the reason, `retired`, and the rules that reach no tenant and why. Use it first on
an unfamiliar catalogue, to check a new override resolves as intended, and whenever a person has not
approved a live run. `--plan` prints a table or JSON.

---

## 8. When to trust the number

Trust a count only as far as its fidelity, its notes and its platform's calibration allow. What a
backtest cannot know:

- **The past is not the future.** It counts what the rule would have done over the window; a new attack, log source or migration moves the rate. The budget is a guardrail, not a forecast.
- **Late data** and **lookups and watchlists as they are now** (a rule reading a lookup, watchlist, TI table or time-varying function is replayed against what they hold today).
- **State the platform keeps and the API does not show** (suppression windows, open signals, cool-offs) is reproduced from documentation where no vendor engine can replay it; unverified behaviours are listed by `--plan` and left off, and an unverified guardrail never produces `would_deactivate`.
- **Retention**: a lookback longer than the data kept gives an `estimated` result with `retention_limit`.

**Calibration is per platform, and the maintainers have not yet calibrated any platform on a real
tenant.** `opentide backtest --calibrate` compares the backtest of each deployed, unchanged rule with
the alerts the platform really raised, and reports per platform and fidelity the number of rules,
the ratio of backtest to real total, the median and 90th-percentile absolute error and the rules
furthest off. It is a report, never a gate (exit `0` when produced, `2` for a usage error, never
`1`), counts only. Run it on the default branch's checkout with full history (`fetch-depth: 0`).
opentide's documented bar for turning `breach = "error"` on for a platform is a median error of 10%
or less and a 90th percentile of 25% or less over at least 20 rules; below 20 rules a report is
indicative only. Until then keep estimates at `warning`, and keep the gate on `replayed` and `native`
results.

---

## 9. What each platform ships

Fidelity, as recorded in `coverage.json`. Confirm on the installed engine with `opentide --json info`.

| Fidelity | Platforms |
|---|---|
| `native` | `elastic`, `google_secops` |
| `replayed` | `sentinel`, `microsoft_defender`, `splunk`, `crowdstrike`, `graylog`, `exabeam` |
| `estimated` | `sentinel_one`, `carbon_black_cloud`, `datadog` (`native` on a tenant with `native_jobs`) |
| `unsupported` | `harfanglab`, `sysdig`, `bitdefender` |

Some results are `estimated` on a platform that is otherwise `replayed` (Microsoft Defender when the
read span exceeds its 30 days of retention, Splunk `Real Time` rules), and Elastic falls back to a
replay when the credential is read-only. What cannot be backtested is `unsupported` with a reason,
never a count: HarfangLab, Sysdig and Bitdefender (nothing queryable to replay), Splunk risk-based
detections, Datadog `from: signals` and `third_party` rules, `anomaly` and `impossible_travel`,
Elastic `machine_learning`, and plugin platforms.

---

## 10. Checklist

1. Run `opentide --json info`: is `backtest` `available` for this platform? If `unsupported`, say the rule cannot be backtested; do not invent a count.
2. `opentide backtest --uuid <uuid> --plan` first; confirm the tenants, strategy, schedule and budget.
3. Get a person's approval before a live run or `backtest_rule` with `live: true`.
4. Report each result's status, level, fidelity, lower bounds and notes, not only the mean.
5. `over`: tune with `--samples`, re-run, keep the rule's detection intent. Exception only as its own prior pull request, owned by the budget's reviewers.
6. Treat `unsupported`, `unreachable`, `incomplete` and `no_data` as not measured, never as within budget.
7. Never state an accuracy; say the platform's calibration is not yet done on real tenants.
