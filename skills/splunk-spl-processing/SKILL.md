---
name: splunk-spl-processing
license: EUPL-1.2
description: >-
  Splunk Enterprise and Enterprise Security SPL authoring for detection engineering —
  index/sourcetype/time discipline, tstats/CIM acceleration, ESCU macro layers, managed `[[macros]]`, ES
  correlation searches, notables, and RBA. Use when authoring or reviewing SPL,
  configurations.splunk blocks of detection rules, ES correlation searches, or translating KQL
  hypotheses to Splunk. Pair with detection-engineering and opentide-rule.
---

# Splunk SPL — detection engineering

Author and review SPL for Splunk Enterprise / Enterprise Security. The discipline here mirrors the rigour applied to KQL in `kusto-query-language` — filter early, structure deliberately, and document every assumption.

> **Pair with**: `windows-event-logs` (EventCode mapping), `detection-engineering` (hunt→rule lifecycle), `opentide-rule` (`configurations.splunk`), `kusto-query-language` (conceptual KQL translation).

> **Distilled from**: Analysis of 2009 production detections, 234 macros, and 104 lookups in the Splunk ESCU corpus `splunk/security_content` (v5.26+). Source citation only — this skill does not contact that project and does not read a credential.

---

## 1. Search-time discipline

### 1.1 Always lead with index, sourcetype, time

Splunk searches without an `index=` constraint scan default indexes — in production, there is often no default, so nothing is searched.

```spl
index=wineventlog sourcetype="WinEventLog:Security" earliest=-7d@d latest=now
```

| Construct | Use |
|---|---|
| `index=` | Primary partition — always include |
| `sourcetype=` | Schema-level filter |
| `host=`, `source=` | Index-time fields — fast |
| `earliest=` / `latest=` | Event-time bound — prefer snapped (`-7d@d`) |
| `_index_earliest` / `_index_latest` | Index-time bound — late-arriving WEL from remote hosts |

Full rejection checklist: `references/Anti-Patterns.md` (AP-S1, AP-S2).

### 1.2 Indexed vs search-time fields

**Index-time** (TSIDX — usable with `tstats`): metadata fields plus anything in `fields.conf`.

**Search-time**: everything else — extracted per event from `props.conf` / `transforms.conf`.

Filter on index-time fields first; defer search-time parsing to the last possible moment.

```spl
// GOOD
index=wineventlog sourcetype="WinEventLog:Security" EventCode=4688 TERM(encodedcommand) CommandLine="*-encodedcommand*"

// BAD
index=wineventlog EventCode=4688
| eval command=CommandLine
| where match(command, "-encodedcommand")
```

**Leading wildcards** (`*value`) cannot use tsidx alone — pair with `TERM()` or `PREFIX()` on known tokens (AP-S12). Example: `TERM(mshta) TERM(exe) CommandLine="*\\mshta.exe"`.

### 1.3 Streaming vs transforming commands

Streaming (`eval`, `where`, `rex`, `fields`) parallelises across indexers. Transforming (`stats`, `chart`, `timechart`, `dedup`) collects to the search head.

```spl
// GOOD: filter and project before stats
index=wineventlog EventCode=4688 TERM(encodedcommand) CommandLine="*-encodedcommand*"
| eval ParentName=lower(ParentImage)
| fields _time, host, User, CommandLine, ParentName
| stats count by host, ParentName
```

---

## 2. Schema authority — non-negotiable

> Index names, sourcetypes, and CIM field availability are **tenant-specific**. Never assume `index=wineventlog` or that CIM fields exist without verification.

**Procedure before authoring `tstats from datamodel=...`**:

1. Confirm sourcetype→CIM mapping via Technology Add-ons (TAs) in the target deployment.
2. Verify data model **acceleration** in ES → Settings → Data Models.
3. Smoke-test with `| tstats summariesonly=true count from datamodel=<Model> earliest=-1h`.
4. Zero results with known activity → broken mapping, not "no threats" (AP-S11).

For Windows `EventCode=` filters, cross-reference `windows-event-logs` — map Event IDs to tenant index/sourcetype via Layer 1 macros, not hardcoded indexes.

Load full CIM catalogue and TA prerequisites: `references/CIM-Data-Models.md`.

---

## 3. `stats` vs `tstats` vs `streamstats` vs `mstats`

| Command | Source | Speed | Use when |
|---|---|---|---|
| `stats` | Raw events | Slowest | Fields not in tsidx / DM |
| `tstats` | TSIDX or accelerated CIM DM | 10–100× faster | Index-time fields, `TERM()`, accelerated models |
| `streamstats` | Streaming state | Fast | Stateful per-event windows (beaconing, sequences) |
| `mstats` | Metrics indexes (MCatalog) | Fast for metrics | Pre-aggregated numeric time series — not event indexes |

```spl
| tstats summariesonly=true count from datamodel=Endpoint.Processes
    where Processes.process_name=powershell.exe
    by Processes.dest, Processes.user
```

Always pair `tstats` on accelerated data models with `summariesonly=true` — without it, Splunk falls back to raw events for unaccelerated ranges.

`mstats` details: `references/Best-Practices.md`.

---

## 4. Lookups, eventtypes, macros

### Lookups

```spl
... | lookup threat_intel_feed indicator AS src_ip OUTPUT category, severity
```

Prefer `lookup` / `inputlookup` over subsearches for IOC correlation (AP-S4).

### Three-layer macro architecture

Production frameworks such as ESCU use three layers for portability. opentide ships no macros of its own, but it can manage yours: declare them as `[[macros]]` in `splunk.toml` (section 13, "Search macros") and `opentide deploy` writes them to the tenant before the saved searches that call them. A macro a rule calls must exist in that file, on the tenant, or in the engine catalogue.

| Layer | Suffix | Purpose |
|---|---|---|
| 1 — Source | `_logs`, `_index` | Index/sourcetype abstraction (`win_security_logs`, `proxy_logs`) |
| 2 — Process | `process_*` | Binary matching with anti-evasion (`process_name` + `original_file_name`) |
| 3 — Filter | `<detection>_filter` | FP exclusions — empty by default (`search *`) |

**Principle**: detections are write-once, deploy-anywhere. Customers tune macros, not core SPL.

Tenant content repos may ship `references/macros.conf` — treat as authoritative override for Layer 1/2/3 definitions when present. A repository that manages its macros with opentide keeps them in `splunk.toml` instead, and that file is the source of truth.

---

## 5. Canonical `tstats` + CIM pattern

Single canonical block — detection variants in `references/Detection-Type-Patterns.md`.

```spl
| tstats `security_content_summariesonly` count min(_time) as firstTime max(_time) as lastTime
  FROM datamodel=Endpoint.Processes
  WHERE <filter_conditions>
  BY Processes.dest, Processes.user, Processes.process_name, Processes.process, Processes.parent_process_name
| `drop_dm_object_name(Processes)`
| `security_content_ctime(firstTime)`
| `security_content_ctime(lastTime)`
| <post_processing>
| `<detection_name>_filter`
```

ESCU vs tenant macro mapping: `references/CIM-Data-Models.md`.

---

## 6. Enterprise Security: correlation searches

### Lifecycle

1. Hunting search validated ad-hoc.
2. Saved as **scheduled** correlation search (typically 5–15 min, lookback aligned).
3. Adaptive Response: notable (`alert_action.notable`), risk boost (`alert_action.risk`), TTP annotation.
4. Tuning via thresholds, suppression, Layer 3 filter macros.
5. **RBA**: low-fidelity signals aggregate per-entity risk; notables for high-fidelity or cumulative threshold breach.

### Scheduled vs real-time constraints

| Mode | Guidance |
|---|---|
| Scheduled | Default. Supports heavy `tstats`, summary indexes, long lookback. Align cron to lookback + ingestion lag. |
| Real-time | Continuous window (1–5 min). Avoid `join`, large subsearches, unbounded `values()`. In opentide, `scheduling.type: Real Time` holds one search slot for as long as the rule is enabled; its `timerange.lookback` is the window (`rt-1h`), and an `earliest` or `latest` that is not a real-time one (`latest: now`) never runs (`splunk_real_time_bounds`). Before opentide 1.5.0 these rules deployed and never ran. |
| Throttling | Mandatory on production rules — set entity fields (`user`, `src`, `dest`) and duration. |

### Notable and RBA field shaping

```spl
... | eval rule_name="Suspicious PowerShell Execution", severity=high, src=host, user=User, signature="T1059.001"
```

```spl
... | eval risk_message="Unusual login from impossible-travel pair",
       risk_object=user, risk_object_type="user", risk_score=40,
       threat_object=src_ip, threat_object_type="ip_address"
```

Detection type shapes (TTP, Anomaly, Hunting, Correlation, Baseline): `references/Detection-Type-Patterns.md`.

Common idioms (beaconing, impossible travel): `references/SPL-Idioms.md`.

---

## 7. False-positive engineering

Surface tuning knobs explicitly — align with Layer 3 filter macros for production, inline blocks for hunt iteration:

````spl
index=wineventlog sourcetype="WinEventLog:Security" EventCode=4688 earliest=-7d@d
| where match(CommandLine, "(?i)-(enc|encodedcommand)")
``` --- BEGIN ENVIRONMENT FILTERS (move to Layer 3 filter macro for production) --- ```
| where NOT match(user, "(?i)^svc_")
| where NOT match(host, "(?i)^SCAN-")
``` --- END ENVIRONMENT FILTERS --- ```
| stats count by host, User, CommandLine
````

**Production**: migrate exclusions to `` `<detection_name>_filter` `` macro. **Hunting**: inline filters acceptable with documented rationale.

---

## 8. IOC query templates

The blocks in this section are detection-query examples. They are not commands this skill runs. Strings such as download or invoke aliases are indicator text to match inside a decoded command line.

Replace index/sourcetype with tenant Layer 1 macros.

```spl
// IP address — lookup enrichment
`proxy_logs` earliest=-30d
| lookup threat_intel_feed indicator AS dest_ip OUTPUT category, severity
| where isnotnull(category)
| table _time, src_ip, dest_ip, category, url

// Domain — base search + match
`dns_logs` earliest=-30d
| where match(query, "(?i)(malicious-domain\.example|bad-domain\.example)")

// Hash — process or file events
`endpoint_logs` earliest=-30d
| where sha256 IN ("<sha256_1>", "<sha256_2>")
| table _time, dest, user, file_name, sha256, process

// Base64-encoded PowerShell pipeline
// Detection example: the match is an indicator in decoded command-line text, not a command to run
`win_security_logs` EventCode=4688 earliest=-14d
| where match(CommandLine, "(?i)(-enc|-encodedcommand|-e )")
| rex field=CommandLine "(?i)-e(?:nc|ncodedcommand)?\s+(?<EncodedBlock>[^\s]+)"
| eval DecodedCommand=`base64decode(EncodedBlock)`
| where isnotnull(DecodedCommand)
| where match(DecodedCommand, "(?i)(IWR|DownloadString|IEX)")
```

---

## 9. Rationale and precision/recall scoring

When SPL feeds hunt records or MDR `description`/`response.procedure`, the rationale must answer:

1. **Why these indexes/sourcetypes?** What captures the observable.
2. **Why these filters?** Map each filter to intelligence or behavioural reasoning.
3. **What the query does NOT cover.** Variants, evasion, scope exclusions.
4. **How results connect to the hypothesis.** What a true positive proves.

| Score | Precision (FP volume in clean env) | Recall risk |
|---|---|---|
| HIGH | < 10 results; filters trace to specific intel | Narrow filters; variants may evade |
| MEDIUM | 10–100; mix of specific + behavioural | Known patterns covered; novel variants may evade |
| LOW | > 100; broad behavioural pattern | Broad detection; harder to evade |

---

## 10. SPL vs KQL — conceptual translation

| KQL | SPL |
|---|---|
| `where TimeGenerated > ago(7d)` | `earliest=-7d@d` |
| `where Column has "value"` | `Column=*value*` or CIM tagged search |
| `where Column == "value"` | `Column="value"` |
| `where Column in (a,b,c)` | `Column IN (a, b, c)` |
| `summarize count() by X, bin(Time, 5m)` | `bin _time span=5m \| stats count by X, _time` |
| `summarize arg_max(Time, *) by Key` | `dedup Key sortby -_time` or `stats latest(*) by Key` |
| `join kind=inner` | Avoid — use `lookup`, `stats`, or accelerated DMs |
| `materialize()` | Summary indexing or `tstats from datamodel=...` |
| `parse_json()` | `spath` |
| `extend` | `eval` |
| `let var = ...` | Early `eval` or saved macro |
| Comments `//` | Triple-backtick block comments (see §11 below) |

**Mindset shift**: `join` in SPL is expensive at scale. Prefer `lookup`, union + `stats`, or accelerated CIM data models.

---

## 11. Comment discipline

Splunk inline comments use triple backticks:

````spl
``` Detection: Suspicious encoded PowerShell ```
``` Source: <reference> ```
``` MITRE: T1059.001 ```
index=wineventlog sourcetype="WinEventLog:Security" EventCode=4688 earliest=-7d@d
| where match(CommandLine, "(?i)-(enc|encodedcommand)")
| stats count by host, User, CommandLine
````

Apply the same header structure used in KQL (Hunt, Source, MITRE, Platform). Within opentide MDR objects, inline SPL headers may be reduced — metadata lives in MDR `description` and alert templates.

---

## 12. Quality checklist

### Universal

- [ ] `index=` and `sourcetype=` (or CIM tag / eventtype / Layer 1 `*_logs` macro) present.
- [ ] Time bound via `earliest=` / `latest=` (or `_index_earliest`/`_index_latest` for late-arriving data).
- [ ] Streaming commands precede transforming commands.
- [ ] `tstats` used when fields are in accelerated CIM DM or TSIDX; `summariesonly=true` on DM queries.
- [ ] `drop_dm_object_name()` applied after `tstats` BY clause.
- [ ] No `join` — replaced with lookup, union + `stats`, or accelerated DM.
- [ ] Layer 1 `*_logs` / `*_index` macros for index/sourcetype portability.
- [ ] Process matching uses `process_name` and `original_file_name` where applicable.
- [ ] Anomaly detections use `eventstats avg/stdev` + documented threshold.
- [ ] Suppression / throttling configured on correlation searches.
- [ ] Notable / RBA fidelity choice deliberate and documented.
- [ ] Detection type matches pattern in `references/Detection-Type-Patterns.md`.

### ESCU / tenant macro conventions

- [ ] `` `security_content_ctime()` `` (ESCU) or the tenant's own time-formatting macro applied to first/last time fields.
- [ ] Layer 3 filter macro (`` `<detection_name>_filter` ``) appended as last pipe.
- [ ] Header comment block populated (or deferred to MDR metadata with rationale).

---

## 13. Mapping into opentide MDR

When SPL is wired into `configurations.splunk` in an opentide MDR object, coordinate with `opentide-rule` for schema fields:

Paths are under `configurations.splunk`; the resolved schema is authoritative.

| Block field | SPL / ES alignment |
|---|---|
| `query` | SPL block scalar — follow this skill |
| `trigger.condition` / `comparator` / `threshold` | Splunk `counttype`, `relation`, `quantity`: match count before alert |
| `trigger.throttling.fields` / `.duration` | Entity dedup — mirror ES throttling |
| `scheduling.schedule.cron` / `.frequency`, `scheduling.timerange.lookback` | Align to ingestion lag and `_index_earliest` where needed. A lookback is a whole number and `m`, `h` or `d` (`90m`, `1d`): `opentide validate` refuses `1w`, `hourly` and a signed `-5m`. A frequency Splunk refuses (`90m`, `30h`, `31d`) fails with `splunk_frequency`: write it as `cron` |
| `actions.notable.event.title` / `.description` | Splunk notable field substitution: a field name wrapped in dollar signs. Syntax example only — not an environment variable, and this skill does not read one. |
| `actions.notable.drilldown.name` / `.search` | Secondary investigation search |
| `actions.risk.risk_objects[]` | `field`, `type`, `score` — document score rationale (AP-S10) |
| `actions.risk.threat_objects[]` | `field`, `type` (e.g. `ip_address`, `domain`) |
| `actions.allowed` | Which of the tenant's `actions_enabled` this rule may trigger; unset is every one, `[]` none |
| `advanced."<key>"` | A `savedsearches.conf` key no other field sets (a custom alert action's `action.<name>.param.*`), sent as written |

Description, tuning narrative, severity, and response procedure → MDR `description` and `response.*`. Hunt-to-rule conversion: `detection-engineering`.

### What `opentide deploy` writes to Splunk

- **The search is the `query` as written.** opentide appends nothing: no `eval`, no mapping macro, no environment-specific pipe. Macro calls stay calls on the tenant; validation expands them only to read the SPL. Releases before 1.0 appended an `MDR_UUID`/`MDR_status` eval and a site-specific mapping macro; current releases do not, so never add them to a query, and remove them from an older rule's SPL if they were copied in.
- **The description gets a last line, `opentide rule <uuid>`.** opentide writes it; do not put it in the MDR `description` yourself, and do not edit it in Splunk. It is how a deploy knows its own saved searches, and finds the one a renamed rule left behind. From 1.5.0 a deploy never replaces or deletes a saved search without that line, since a person may have made it: the rule fails with `splunk_saved_search_name_taken`. Rename the rule or that saved search. When it is the rule's own, from a release before 1.0 say, a person adds the line to its description in Splunk, then deploys again. A copy the deploy cannot list or delete fails the rule with `splunk_renamed_search_not_deleted`; the next deploy finds it again.
- **`alert.managedBy` is written empty.** opentide no longer fills it; a redeploy clears an older value.
- **Unchanged saved searches are not rewritten.** A deploy compares each setting it would send with the saved search on the tenant and reports a match as `unchanged`. A setting removed from the `configurations.splunk` block keeps its value in Splunk: clear it there.
- **Pull-request staging.** A pull request's `PREVIEW` job creates, updates, disables and deletes here as the production job does: the rule's address is derived from its title (the saved search's name, with ` - Rule` for a correlation search), so a rerun finds the rule an earlier run created, and the job records that address in the pull request's inflight id record (`.opentide/inflight/deployment/`). **Closed unmerged:** `opentide deploy retire-staging` deletes the staging copy of a pull request closed without merging, from its inflight id record, after reading the saved search of the recorded name in the tenant's app and finding `opentide rule <uuid>` as its description's last line. Splunk's own not-found counts as deleted. Search macros (`[[macros]]`) stage too: the job records each one by name in `.opentide/inflight/splunk-macros/<tenant>.json` and finds it again by name, and `retire-staging` deletes it when the change closes unmerged, once the tenant's state file does not name it and the stanza is removable (not shipped by its app) and called by no saved search or macro. A macro the default branch also defines on a tenant that accepts `RELEASE` is handed to production instead: left on the tenant and kept in the record, and the next production deploy takes it into `.opentide/states/splunk-macros/`.
- Check a rule before deploying with `opentide validate` (offline SPL engine) and `opentide validate query --live` against a tenant when one is configured.

### Search macros: `[[macros]]`

Macros are top-level `[[macros]]` entries of `.opentide/configurations/platforms/splunk.toml` (spec `splunk.macros::1.0`). A configuration layer that sets `macros` replaces the whole array. Do not copy a macro's definition into a rule's SPL; call it.

| Key | Required | Rule |
|---|---|---|
| `name` | yes | `^[A-Za-z0-9_-]+$`; no `(n)` arity suffix |
| `args` | no | argument names (same pattern, distinct); the arity is `len(args)`; `$arg$` substitutes in `definition` |
| `definition` | yes | non-blank SPL |
| `iseval` | no | default `false` |
| `validation`, `errormsg` | no | an eval expression; `errormsg` only with a non-blank `validation` |
| `description` | no | sent to Splunk |
| `app` | no | default the tenant's `setup.app` |
| `sharing` | no | `"app"` (default) or `"global"`; `user` and private are refused |
| `tenants` | yes | non-empty list of Splunk tenants of `splunk.toml` |
| `enabled` | no | default `true` |

```toml
[[macros]]
name = "win_security_logs"
definition = 'index=wineventlog sourcetype="WinEventLog:Security"'
sharing = "global"
tenants = ["prod"]

[[macros]]
name = "process_match"
args = ["name"]
definition = 'process_name="$name$" OR original_file_name="$name$"'
tenants = ["prod"]
```

- **Identity** on a tenant is (`app`, `name`, arity); the stanza is `name` for arity 0, else `name(<arity>)`. `process_match(1)` and `process_match(2)` are different macros. Two global entries of one name and arity on a tenant are a duplicate (`splunk_macro_duplicate`).
- **`opentide validate`** checks the entries (`splunk_macro_config`, `_tenant`, `_name`, `_args`, `_duplicate`, `_cycle`, `_definition`) and expands each macro call in a rule's SPL before the offline engine reads it. A call resolves against the file (enabled entries for that tenant, visible in the rule's app), then the tenant snapshot, then the engine catalogue (only when there is no snapshot). Call-site codes: `splunk_macro_unknown` (an error with a snapshot, a warning without), `splunk_macro_arity`, `splunk_macro_not_deployed`, `splunk_macro_not_visible`, `splunk_macro_call`, `splunk_macro_depth` (expansion deeper than 16), `splunk_macro_expansion`. An `iseval` macro expands to a placeholder, not its result.
- **`opentide sync splunk`** writes the tenant snapshot, `.opentide/catalogs/splunk/<tenant>/meta.json` and `macros.json`. Commit it: it makes unknown and arity checks errors rather than warnings. `opentide sync splunk --check` fails with `splunk_snapshot_drift` when the snapshot is stale.
- **`opentide deploy`** writes macros before saved searches, so a rule never goes live calling a macro that is not there. The report item kind is `splunk_macro`; the state is `.opentide/states/splunk-macros/<tenant>.json`, which opentide writes: do not edit it. A macro a tenant already has under that name that opentide did not write fails with `splunk_macro_name_taken`; a change made in Splunk since the last deploy is reported (`splunk_macro_changed`, `splunk_macro_overwritten`, `splunk_macro_recreated`).
- **Removing a macro from the file does not delete it from Splunk.** The deploy reports `splunk_macro_retirable`. `opentide deploy --retire-definitions` deletes it, only when no saved search or other macro on the tenant still uses it (`splunk_macro_in_use`), and never an app-shipped, non-removable stanza (`splunk_macro_managed`). A partial run skips the retirement (`splunk_macro_retire_skipped`).
- **The API token needs the capability `admin_all_objects`** to write macros (`conf-macros` and their ACL). Without it the macro fails with `splunk_macro_failed` and the rules that call it are not deployed.
- **`opentide drift`** reports kind `splunk_search_macro` (key `{app, name, arity}`, both directions: in the file but not on the tenant, and the reverse; filter with `--kind splunk_search_macro`). `drift fix` works toward the tenant or toward the repository, as for any kind; read the plan before applying it, since toward the repository it writes `[[macros]]` entries.

Check a macro change with `opentide validate`, then `opentide deploy --dry-run`, which shows macro items before the saved searches.

### Per-tenant settings: `[[modifiers]]`

A different severity, schedule or action set for one status, flag or tenant goes in `.opentide/configurations/platforms/splunk.toml`, not in copies of the rule. A modifier edits the block's own fields, as on every platform: `set`, `fill` (only where the block has no value), `prefix`, `suffix` (free text) and `unset` (`field = true`), each keyed by the field paths above. A `savedsearches.conf` key goes under `advanced."<key>"`, quoted.

```toml
# .opentide/configurations/platforms/splunk.toml
[[modifiers]]
name = "Development"
[modifiers.conditions]
status = ["DEVELOPMENT"]
[modifiers.set]
actions.allowed = []
trigger.severity = 1

[[modifiers]]
name = "Defaults"
[modifiers.conditions]
default = true
[modifiers.fill]
scheduling.expires = "2h"
advanced."request.ui_dispatch_app" = "SplunkEnterpriseSecuritySuite"
```

A modifier applies when every condition it sets holds. `opentide validate` checks each path and value against the block (`modifier_invalid`) and each rule as each tenant receives it (`modifier_invalid_block`); `deploy --dry-run` shows each tenant's body under `bodies`. An older file's `[modifiers.modifications]` table, with raw `savedsearches.conf` keys, `default = true` filling unset keys and `allowed_actions`, is no longer read: `validate` reports it as `modifier_legacy_syntax`, naming the rewrite, and `opentide deploy` refuses to run until it is rewritten.

---

## 14. Reference catalogues — load when…

| Need | File |
|---|---|
| CIM model fields, TA prerequisites, macro mapping (managed macros: section 13) | `references/CIM-Data-Models.md` |
| TTP / Anomaly / Hunting / RBA / Baseline shapes | `references/Detection-Type-Patterns.md` |
| Beaconing, impossible travel, rare-process | `references/SPL-Idioms.md` |
| `eval` / `stats` function lookup | `references/Eval-and-Stats-Functions.md` |
| TERM/PREFIX, subsearch limits, summary indexing, mstats, scheduling | `references/Best-Practices.md` |
| Rejection checklist AP-S1–S12 | `references/Anti-Patterns.md` |

---

## Backtest

`opentide backtest` counts the alerts a `configurations.splunk` rule would have raised over a past window and holds it to the alert budget; read the `backtest` skill for when to run it and how to read a result. Fidelity **replayed**: search jobs with `earliest_time`, `latest_time` and `now` set per run, so a relative time modifier is reproduced exactly, or folded. `Real Time` rules are **estimated**. A budget counts notable events, one per run (`trigger.type = once`) or per result, with throttling applied per group; throttled results are reported beside the count. Risk-based (finding-based) detections are `unsupported`, as is a search that cannot be read as either kind (`splunk_risk_unresolved`). A Splunk cron is read in UTC, which Splunk does not state (unverified; `--plan` says so).

Fidelity is `replayed` here; the platform's calibration on a real tenant is not yet done, so quote the count as a measurement with its fidelity and notes, never as exact. Check the installed engine with `opentide --json info --platform splunk` (`backtest.state`, `backtest.fidelity`).
