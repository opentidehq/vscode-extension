---
name: sentinelone-singularity
license: EUPL-1.2
description: SentinelOne Singularity detection engineering — explicit distinction from Microsoft Sentinel, surface map across STAR Custom Logic (rule bodies are S1QL 2.0, checked offline by opentide), Deep Visibility (DVQL, S1QL 1.0, never a rule body), Singularity Data Lake / PowerQuery (hunts, opentide query, SDL alert configuration, scheduled queries, geo/math functions), exclusions and policies, Storyline ID-based correlation, AI Engine policy modes (detect / protect), SIEM ingestion patterns, and entity alignment for cross-platform correlation. Distilled from Sentinel-One/ai-siem community detection library. Use for sentinel_one-keyed configurations in opentide detection rules — never confuse with microsoft-sentinel.
---

# SentinelOne Singularity — content authoring

> **Critical naming caveat**: "SentinelOne" is the vendor; "Sentinel" is the SentinelOne sensor product. This is **distinct from Microsoft Sentinel** (a SIEM). Detection content for SentinelOne goes into `configurations.sentinel_one` — never `configurations.sentinel`.

This skill encodes operational context for SentinelOne Singularity content authoring. The platform spans the **on-sensor AI Engine** (vendor-managed behavioural detection), **STAR Custom Logic** (customer-authored behavioural rules), **Deep Visibility** (event search), and **Singularity Data Lake / PowerQuery** (multi-source SIEM-like analytics).

---

## 1. Surface identification

| Surface | Purpose | Authoring language |
|---|---|---|
| **STAR Custom Logic** | Customer behavioural rules running on the agent or in the cloud | S1QL 2.0 rule body: one filter expression, no pipes (section 2). `configurations.sentinel_one` |
| **Deep Visibility** | On-platform hunting / search across endpoint telemetry | Deep Visibility Query Language (DVQL, S1QL 1.0): console only, never a rule body (section 3) |
| **Singularity Data Lake (SDL) / PowerQuery** | Multi-source analytics (Scalyr lineage); the language of an opentide hunt (`system: sentinel_one`) and of `opentide query --platform sentinel_one` | PowerQuery (filter / parse / let / where / group / etc.) |
| **AI Engine policies** | Vendor-managed prevention/detection logic | Policy modes only (detect / protect) — not authored |
| **Exclusions** | Allow-listing for behavioural / static engines | Path / hash / signer / process |
| **Singularity Cloud Workload Security** | Cloud workload protection (Linux containers, K8s) | Separate engine — distinct policy surface |
| **Singularity Identity** | Identity-side detections (AD, Entra) | Separate add-on |
| **Singularity Hologram** | Deception (separate add-on) | Separate add-on |

The customer-authored detection authoring surfaces are primarily **STAR Custom Logic** and **PowerQuery scheduled queries** in SDL.

**Three languages, one vendor — do not mix them.** A STAR rule body is **S1QL 2.0**. Deep Visibility's **DVQL** is S1QL 1.0 (`EventType = "Process Creation" AND TgtProcName Contains "cmd.exe"`). **PowerQuery** is S1QL 2.0 as an initial filter followed by `| command` stages. opentide deploys rule bodies with `queryLang: "2.0"` always.

---

## 2. STAR Custom Logic

### Rule structure

| Component | Detail |
|---|---|
| Scope | Site / account / global |
| Rule type | Process, Network, File, DNS, Registry, Cross-process |
| Trigger | Alert / Mitigate (kill, quarantine, network isolate) |
| Severity | Low / Medium / High / Critical |
| Status | Draft / Active / Disabled |
| Cooldown | Suppression window per entity |

### Authoring discipline

- **Always start in Alert (detect-only) mode.** Never deploy a new STAR rule with mitigation enabled.
- **Cooldown set deliberately.** Without cooldown, behavioural triggers can fire repeatedly per entity.
- **Scope smallest first.** Test in a single site before account / global rollout.
- **MITRE mapping** populated explicitly in rule metadata (S1 supports technique tagging).
- **Rule description** documents intent, expected FP scenarios, triage steps — surfaced directly to analysts on alert.

### Storyline ID — the correlation key

SentinelOne assigns a **Storyline ID** to every causally linked group of events on an endpoint. This is S1's analogue of CrowdStrike's `ContextProcessId` or Defender's `ProcessUniqueId` — use it for chain correlation, not PIDs.

```
process.storyline.id = <UUID>      // Deep Visibility / PowerQuery field
src.process.storyline.id = '<UUID>' // S1QL 2.0 rule body (also tgt.process.storyline.id)
```

A confirmed Storyline corresponds to S1's view of "the same incident chain". When reviewing alerts, pivot on Storyline ID first — most analyst workflows live there.

---

### Rule bodies: S1QL 2.0

The detection text of a STAR rule is **S1QL 2.0**: one boolean filter expression, **no pipes**. In an opentide rule it is `configurations.sentinel_one.condition.single_event.query` (`type: Single Event`) and each `condition.correlation.sub_queries[].query` (`type: Correlation`). Fields are dotted (`event.type`, `src.process.name`, `tgt.process.cmdline`, `dst.ip.address`, `dst.port.number`); strings take single or double quotes; `//` starts a comment; juxtaposition is AND.

| Need | S1QL 2.0 |
|---|---|
| Exact match (case-sensitive, also `event.type`) | `event.type = 'Process Creation'`, `!=` |
| Substring (case-insensitive by default) | `field contains 'x'`, `contains ('a', 'b')` (OR of the list), `contains:matchcase` |
| Anchored (case-insensitive by default) | `starts_with`, `ends_with`; `:matchcase` for case |
| Regex (Java; case-insensitive by default, unanchored, at most 1,000 bytes) | `field matches '\\w+\\.exe'` (**doubled** backslashes); `matches:matchcase`; `matches r'\w+'` (raw string) and the `$"\w+"` shorthand (`message matches`) take single ones |
| Membership (exact, **case-sensitive** by default) | `field in ('a', 'b')`, `in:anycase` to fold case; numbers bare: `dst.port.number in (4444, 8443)` |
| Presence / absence | `field = *`, `!(field = *)`; never `field != *` or `field = null` |
| Negation | always parenthesised: `!(a contains 'x')`; a call negates directly: `!net_rfc1918(dst.ip.address)` |
| Boolean | `a b` or `a AND b` or `a && b`; `OR` or `||`; parenthesise every mix |
| Several fields | `any(src.process.name, tgt.process.name) = 'svchost.exe'`, `all(...)` (bare names, never quoted) |
| All fields | `* contains 'evil.com'` (valid, slow: last resort) |

**Never in a rule body:** a pipe (`| limit 1`, `| group`: the body is a filter, not a pipeline); a bare `*`; `#hash`-style shortcut fields; `field[0]` or `field['key']` (use `field[*]`); backtick names; `!field contains 'x'` or `x not in (...)` (they match nothing: write `!(x contains 'x')`, `!(x in (...))`); `=:anycase`; **S1QL 1.0 operators** (`ContainsCIS`, `StartsWithCIS`, `EndsWithCIS`, `RegExp`, `In Contains`, `In AnyCase`). SentinelOne accepts a 1.0 operator in a 2.0 rule at create time and the rule then never matches, so a rule that looks deployed is silently dead.

**Converting S1QL 1.0 (a DVQL hunt, an old rule) to a 2.0 body**

| S1QL 1.0 | S1QL 2.0 |
|---|---|
| `EventType = "Process Creation"` | `event.type = 'Process Creation'` |
| `TgtProcName Contains "cmd.exe"` | `tgt.process.name contains 'cmd.exe'` |
| `x ContainsCIS "y"` | `x contains:anycase 'y'` |
| `x StartsWithCIS "y"`, `x EndsWithCIS "y"` | `x starts_with 'y'`, `x ends_with 'y'` (case-insensitive by default) |
| `x RegExp "y"` | `x matches 'y'` (double the backslashes) |
| `x In Contains ("a", "b")`, `x In Contains Anycase (...)` | `x contains ('a', 'b')`, `x contains:anycase ('a', 'b')` |
| `x In AnyCase ("a", "b")` | `x in:anycase ('a', 'b')` |
| `x Is "y"`, `x IsNot "y"` | `x = 'y'`, `x != 'y'` |
| `NOT x Is "y"` | `!(x = 'y')` |

Renaming the operators is not enough: the 1.0 **field names** (`EventType`, `TgtProcName`, `SrcProcCmdLine`, …) are not 2.0 fields. opentide never reports an unknown field (third-party sources carry fields of their own), so a body that keeps 1.0 field names and uses 2.0 operators passes `opentide validate` and matches nothing. Take field names from `opentide lsp start` hover and completion (the engine's catalogue), from `references/DVQL-Field-Reference.md` only for console searches (its namespace is Deep Visibility's, not the rule body's), or from a confirmed telemetry sample.

**Worked rule bodies (S1QL 2.0)**

Encoded PowerShell execution, excluding a management agent. `tgt.process.*` is the process created by a `Process Creation` event and `src.process.*` the process that created it; confirm on a tenant before relying on it:

```
event.type = 'Process Creation'
AND tgt.process.name in:anycase ('powershell.exe', 'pwsh.exe')
AND tgt.process.cmdline contains ('-encodedcommand', ' -enc ')
AND !(src.process.name in:anycase ('ccmexec.exe'))
```

Credential-dumping tooling:

```
event.type = 'Process Creation'
AND tgt.process.cmdline contains ('lsass', 'sekurlsa')
AND tgt.process.name in:anycase ('rundll32.exe', 'procdump.exe', 'mimikatz.exe')
```

Outbound connection to a rare port from a public address:

```
event.type = 'IP Connect'
AND event.network.direction = 'OUTGOING'
AND dst.port.number in (4444, 8443, 8080, 1337)
AND !net_rfc1918(dst.ip.address)
```

A DNS name under a suffix:

```
event.type = 'DNS Resolved'
AND event.dns.request ends_with '.evil.example'
```

**Write the query as a YAML literal block** (`query: |`): a `//` comment in a folded block comments out every filter after it (`query_folded_comment`).

**Correlation sub-queries.** Each sub-query is the same language with two more rules: at most 8,192 characters, and it must not start with `!` (the API accepts it and the sub-query misbehaves). Open with a positive term.

---

## 3. Deep Visibility (DVQL, S1QL 1.0)

DVQL is the search language of the Deep Visibility console for endpoint event hunting. It's neither KQL nor SPL — its own DSL.

> **Console only. Not a STAR rule body, not an opentide hunt.** DVQL is S1QL 1.0. A rule's `single_event.query` and `sub_queries[].query` are S1QL 2.0 (section 2), and `opentide validate` reports a 1.0 operator in one as `s1ql_legacy_operator`. A hunt (`system: sentinel_one`) and `opentide query --platform sentinel_one` are PowerQuery (section 4). Use this section to read or run a search in the Deep Visibility console, or to translate one into a rule body.

### Idiomatic patterns

```
ProcessName Is "powershell.exe" AND CommandLine ContainsCIS "-EncodedCommand"
```

```
EventType = "DNS Resolved" AND DNS.Request EndsWith ".evil.example"
```

| DVQL construct | Notes |
|---|---|
| `Is`, `IsNot` | Equality |
| `Contains`, `ContainsCIS` (case-insensitive) | Substring |
| `In Contains Anycase`, `In Contains` | Multi-value |
| `EndsWith`, `StartsWith` | Anchored substring |
| `Matches` | Regex |
| `AND`, `OR`, `NOT` | Boolean (always parenthesise mixes) |
| Time scope | Set via UI / API time range, not inline |

### Process / Storyline pivots

- `process.storyline.id` — the per-process causal chain anchor.
- `agent.uuid` — sensor identifier.
- `endpoint.name` / `endpoint.ip` — host context.
- `user.name` — interactive user.

### Worked DVQL patterns (console searches)

The process, network and DNS patterns that used to stand here (encoded PowerShell, credential tooling, outbound rare ports) are rule bodies: section 2 has them in S1QL 2.0.

**Named pipe C2 (Cobalt Strike default patterns):**
```
EventType = "Named Pipe Creation"
    AND (tgt.file.path Matches "\\\\MSSE-.*"
        OR tgt.file.path Matches "\\\\postex_.*"
        OR tgt.file.path Matches "\\\\msagent_.*")
```

**Storyline pivot (expand from a known-bad process):**
```
process.storyline.id Is "<UUID from initial alert>"
```

This returns the entire causal chain — all processes, files, network connections, and registry changes linked to the same Storyline.

---

## 4. Singularity Data Lake / PowerQuery

The SDL surface exposes a Scalyr-derived analytics engine via PowerQuery. Multi-source ingestion (cloud, identity, network, third-party logs).

PowerQuery is the language of an opentide **hunt** (`response.procedure.searches[]` with `system: sentinel_one`) and of `opentide query --platform sentinel_one`. Its initial filter is S1QL 2.0 and `| command` stages follow; a STAR rule body is the filter alone. From opentide 1.5.0, `opentide validate` checks a hunt offline as the pipeline it is (the `search` profile, `s1ql_*` codes), and so does `opentide validate query --platform sentinel_one`: run one before proposing a hunt. A `.s1ql` file is always a **rule body**, where a pipe is `s1ql_pipe_in_rule`.

### PowerQuery essentials

```
dataSource.name = 'S1Agent' message contains 'User: '
| parse "User: $user$" from message
| let domain = array_get(split(user, "\\\\"), 0)
| group logons = count() by domain
| sort -logons
```

| PowerQuery construct | Notes |
|---|---|
| Initial filter | A rule body's language, before the first `\|`; it may be empty |
| `\| filter` | Keeps the rows an expression holds for |
| `\| parse "…$name$…" from field` | Extracts fields from text |
| `\| let name = value` | Computed field; a name is defined once per pipeline |
| `\| group name = count() by key` | Aggregation; later stages see only its columns |
| `\| columns a, b` | Projection; `columns *` is refused |
| `\| sort -name` | `-` sorts downwards; `desc` is refused |
| `\| limit 20` | The first rows; there is no `head` |
| `\| join a = (…), b = (…) on key` | Must be the first command, with no filter before it; `union` too |
| `\| lookup column from table by key = field` | Adds columns from a saved table |
| `\| compare`, `\| transpose` | Must be the last command |

SentinelOne refuses more than an unknown command: the forms, their `s1ql_*` codes and what to write instead are in
[references/PowerQuery-Functions.md](references/PowerQuery-Functions.md#what-sentinelone-refuses).

PowerQuery's pipeline shape is closer to SPL than KQL — work flows top-down through commands. Filtering as early as possible against indexed fields remains the dominant performance rule.

### Worked PowerQuery patterns

**Brute-force detection (authentication failures):**
```
event.type = 'Login' event.login.loginIsSuccessful = false
| group fail_count = count() by event.login.userName, endpoint.name
| filter fail_count > 50
| sort -fail_count
```

**Beaconing detection (connection interval consistency):**
```
event.type = 'IP Connect' event.network.direction = 'OUTGOING'
| group conn_count = count(), first_seen = min(timestamp), last_seen = max(timestamp)
    by endpoint.name, dst.ip.address
| filter conn_count > 20
| let avg_interval = (last_seen - first_seen) / (conn_count - 1)
| sort -conn_count
```

**Rare process per endpoint (anomaly):**
```
event.type = 'Process Creation'
| group exec_count = count(), host_count = estimate_distinct(endpoint.name)
    by tgt.process.name
| filter host_count <= 3
| sort host_count
```

### SDL alert configuration

PowerQuery detections in SDL are defined as alert configurations (`.conf` JSON format). Structure:

```json
{
  "alerts": [
    {
      "description": "Excessive Failed Logins",
      "evaluationFrequencyMinutes": 15,
      "gracePeriodMinutes": 0,
      "renotifyPeriodMinutes": 60,
      "resolutionDelayMinutes": 0,
      "trigger": "8 hours(event.type='SignInLogs' response.error_message contains 'failed' | group total=count() by user.name | filter total > 5)",
      "type": "GROUPED"
    }
  ]
}
```

| Field | Description |
|---|---|
| `trigger` | PowerQuery expression with time window prefix (e.g., `8 hours(...)`, `1 days(...)`, `10 minutes(...)`) |
| `evaluationFrequencyMinutes` | How often the alert evaluates |
| `gracePeriodMinutes` | Delay before first alert fires |
| `renotifyPeriodMinutes` | Minimum interval between re-notifications |
| `resolutionDelayMinutes` | Delay before auto-resolving |
| `type` | `"GROUPED"` for per-entity alerting, omit for global |

### PowerQuery function reference

The functions and commands, each with an example, are in
[references/PowerQuery-Functions.md](references/PowerQuery-Functions.md).

### Multi-source filtering

SDL ingests from multiple data sources. Use `dataSource.name` to filter:

```
dataSource.name='Azure Event Hub' event.type='SignInLogs'
```

Common data sources: `S1Agent` (endpoint), `Azure Event Hub`, `AWS CloudTrail`, `Okta`, `Office 365`, custom integrations.

### Scheduled queries

PowerQuery searches can be scheduled to fire alerts; treat with the same discipline as Sentinel scheduled rules:

- Severity calibrated.
- Suppression / dedup configured.
- Output schema deliberate (fields fed downstream).
- Tested under the production lookback window.

---

## 5. AI Engine policy modes

The vendor-managed AI Engine runs across multiple sub-engines:

| Engine | Function |
|---|---|
| Static AI | Pre-execution file analysis |
| Behavioural AI | Real-time runtime monitoring |
| Documents | Document-borne malware |
| Lateral movement | Cross-host correlation |
| Anti-Exploitation / Application Control | Memory protection |
| (others, version-dependent) | Reputation, anti-tamper, etc. |

Policy modes:

| Mode | Behaviour |
|---|---|
| **Detect** | Alert only |
| **Protect (Kill / Quarantine)** | Auto-mitigate |

Detection content authors **do not modify** AI Engine logic — only policy assignment. Exclusions and overrides are the customisation surface.

---

## 6. Exclusions

Exclusions are powerful and risky. Six types:

| Type | Scope |
|---|---|
| **Path** | Allow a directory / file pattern |
| **Hash** | Allow a SHA1 / SHA256 |
| **Signer** | Allow a digital certificate |
| **Process** | Suppress a specific process |
| **File Type** | Allow specific extensions |
| **Browser** | Allow browser-specific behaviour |

**Exclusion authoring discipline**:

- **Tightest scope.** Path exclusions specifying the executable name beat directory-wide exclusions.
- **Operating mode set deliberately.** Suppress alerts? Suppress kill? Both? Each is a separate exclusion mode.
- **Audit trail.** Every exclusion carries a description with provenance (ticket reference, requester, date, expiry plan).
- **Periodic review.** Stale exclusions become persistent attacker-friendly territory. Review quarterly.

When authoring detection content, document **expected exclusion patterns** in the rule description so SOC engineers can manage allow-lists without retuning the rule.

---

## 7. Sensor capability boundaries

| Capability | Windows | macOS | Linux | K8s |
|---|---|---|---|---|
| Process / file / network | Full | Full | Full | Container-aware (CWS) |
| Registry | Full | n/a | n/a | n/a |
| DNS | Full | Full | Limited | Limited |
| Memory protection | Full | Full | Limited | n/a |
| Storyline causality | Full | Full | Full | Full |

Cloud Workload Security (CWS) for Linux containers / K8s is a **separate sensor** with its own coverage model. Detection content that targets node OS vs container interior must declare which.

---

## 8. SIEM ingestion patterns

> Table/index names are SIEM-specific. Consult your SIEM's SentinelOne integration documentation for exact configurations.

| S1 source | Telemetry type | Ingestion method | Notes |
|---|---|---|---|
| Threats / Alerts | Detection alerts (AI Engine, STAR, watchlist) | API polling or Syslog CEF forwarding | Primary alert source |
| Deep Visibility events | Process, file, network, registry, DNS events | API export or SDL Data Lake | Requires Complete SKU |
| Activity Log | Admin actions, policy changes | API polling | Always available |
| Singularity Data Lake | Multi-source analytics data | Native SDL ingestion | PowerQuery runs natively |
| Threat Intelligence | IOC matches | API or STIX/TAXII feed | Requires TI add-on |

### Syslog / CEF forwarding

SentinelOne supports Syslog forwarding in CEF format for threat alerts. This is the simplest integration method for traditional SIEMs. Configure in Settings → Integrations → Syslog.

### API-based ingestion

For richer data (Deep Visibility events, full threat context), use the SentinelOne API. The `/threats`, `/activities`, and `/deep-visibility` endpoints provide structured JSON.

---

## 9. Entity identifier alignment

| Concept | SentinelOne | Microsoft Defender | CrowdStrike |
|---|---|---|---|
| Host | `agent.uuid`, `endpoint.name` | `DeviceId`, `DeviceName` | `aid`, `ComputerName` |
| User | `user.name` | `AccountName`, `AccountUpn` | `UserName` |
| Process correlation | `process.storyline.id` | `ProcessUniqueId` | `ContextProcessId_decimal` |
| Hash | `tgt.process.image.sha256` | `SHA256` | `SHA256HashData` |
| Network | `dst.ip.address` | `RemoteIP` | `RemoteAddressIP4` |

Cross-platform correlation happens at the SOAR / SIEM layer, never via direct cross-vendor joins.

---

## 10. Mapping into opentide MDR

When SentinelOne content lives in `configurations.sentinel_one`:

- **Identify the surface** (STAR Custom Logic / DVQL hunt / PowerQuery scheduled / Exclusion).
- **Storyline-based correlation** preferred over PID/timestamp.
- **MITRE mapping** populated in both rule metadata and MDR `description`.
- **Sensor / SKU coverage** declared (endpoint vs CWS vs Identity).
- **Expected exclusion patterns** documented to support SOC engineer maintenance.
- **What opentide checks.** The block is a STAR rule (`condition.type` `Single Event` or `Correlation`, S1QL 2.0 queries). `opentide validate` checks its shape, and refuses a `condition.correlation.time_window` or `condition.cool_off` that is not a positive number of minutes (`30m`) or hours (`2h`); `opentide deploy` refuses both, a wrong shape as `compile_failed` naming the field, so run `validate` first.
- **The queries are checked offline, in S1QL 2.0** (opentide 1.5.0 and later; opentide 1.4.0 and earlier have no S1QL parser, and `validate query --platform sentinel_one` without `--live` exits 2 and says so). The engine reads the single-event `query` and each correlation `sub_queries[].query` under one profile, `rule`, with no tenant, credentials or network.
- **Offline commands.** `opentide validate` (its `queries` check) and `opentide validate query --platform sentinel_one` report every `s1ql_*` **error** as a failure. `opentide lint --check queries`, MCP `validate_query` (`platform: sentinel_one`) and the editor (`opentide lsp start`, `opentide tui`) add the **warnings**. A `.s1ql` file is a rule body: `opentide validate query --platform sentinel_one --file query.s1ql`. A query that does not parse gets one finding, `s1ql_parse_error` for its first syntax error, and no other check runs on it.
- **Fix, never rewrite.** Deploy sends the query as written and the engine never rewrites one; change the text yourself. `opentide explain <code>` says what a code means and how to fix it.

| Code | Severity | Fix |
|---|---|---|
| `s1ql_parse_error` | error | The first syntax error: unbalanced `(`, a dangling `AND`, an unterminated string (a string that ends in `\` escapes its closing quote), a modifier the operator does not take (`ends_with:anycase`) |
| `s1ql_pipe_in_rule` | error | A rule body has no `\|` stage: keep the filter, drop the pipeline (a pipeline is a hunt, PowerQuery) |
| `s1ql_legacy_operator` | error (warning for `In (`) | A 1.0 operator: `ContainsCIS` → `contains:anycase`, `StartsWithCIS` → `starts_with`, `EndsWithCIS` → `ends_with`, `RegExp` → `matches`; `In (` → `in (` |
| `s1ql_null_comparison`, `s1ql_not_star` | error | `field = null` and `field != *` → presence is `field = *`, absence `!(field = *)` |
| `s1ql_unparenthesised_negation` | error | `!(a contains 'x')`, not `!a contains 'x'`; `!(a in (…))`, not `a not in (…)` |
| `s1ql_bare_star`, `s1ql_all_field_search` | error, warning | A query is never `*` alone; `* contains 'x'` is valid and slow |
| `s1ql_shortcut_field`, `s1ql_indexed_array`, `s1ql_bracket_key`, `s1ql_backtick`, `s1ql_any_quoted_field`, `s1ql_anycase_eq` | error | Name the real field (not `#hash`); `field[*]` not `field[0]`; no `field['key']`, no backticks, bare names in `any()`/`all()`, `in:anycase` not `=:anycase` |
| `s1ql_unknown_function` | error | A call the function catalogue lacks: `round`, `coalesce` and similar do not exist in a rule body |
| `s1ql_regex_backslash` | error (warning before punctuation) | In a `matches` pattern a single backslash is dropped: `'\\d+'`, not `'\d+'` |
| `s1ql_regex_too_long`, `s1ql_contradiction` | error | A pattern over 1,000 bytes; one field `=` two different values in an AND chain: use `in (…)` |
| `s1ql_subquery_too_long`, `s1ql_subquery_leading_not` | error, warning | Correlation sub-queries only: at most 8,192 characters; do not start with `!` |
| `s1ql_literal_backslash`, `s1ql_regex_dot`, `s1ql_hyphen_field`, `s1ql_event_type_case` | warning | `'C:\\Temp'`; escape the dot in a pattern (`'a\\.b'`); `a - b` with spaces, not `a-b`; `event.type = 'Process Creation'` is matched exactly (case) |

- **What the offline engine does not tell you.** It never reports an unknown field (so 1.0 field names such as `EventType` or `TgtProcName` pass and match nothing), never claims the rule matches, and is not the console: STAR rule creation (`opentide deploy`) is the authority on what SentinelOne accepts. Never report an offline pass as a tenant check.
- **`--live`.** `opentide validate query --platform sentinel_one --live` runs the rule's query on the tenant as a PowerQuery initial filter (an S1QL 2.0 body is exactly one), as before 1.5.0. It takes what STAR refuses and PowerQuery accepts — shortcut fields, pipes — which the offline engine reports, and it does not check the correlation limits (a sub-query's length, the number of sub-queries, `matchesRequired`) or each rule type's own limits. Rows returned, or none, say nothing about whether the rule fires, and a `--live` pass is not STAR rule creation accepting the rule. Run both: offline first, `--live` where credentials exist.
- **`opentide query --platform sentinel_one` and hunts are PowerQuery.** Do not paste a rule body's pipe-free filter and expect a hunt's stages, and do not put a hunt's pipeline in a rule body. A `system: sentinel_one` hunt is not checked offline.
- Coordinate with `opentide-rule` for placement and `detection-engineering` for lifecycle.

### Pull-request staging

From the release after opentide 1.4.1, a pull request's `PREVIEW` job creates STAR rules as well as updating them.

- **Marker.** Deploy ends every STAR rule's description with the line `opentide: <uuid>`. Do not edit or remove that line in the console: it is compared exactly.
- **Find before create.** A rule with no id in `.opentide/states/deployment/` is looked up by that line among the site's (or account's) rules (`GET cloud-detection/rules`, one listing per tenant per run). None: created. One: adopted, then updated (or disabled or deleted, as the status says) and its id recorded (`sentinel_one_rule_adopted`, `adopted: true` in `--json`).
- **Several** rules with the line fail the rule (`sentinel_one_rule_duplicated`): nothing is written until all but one are deleted on the tenant.
- **A failed listing** fails the rule (`sentinel_one_rule_lookup_failed`) and never leads to a create.
- **Closed unmerged.** `opentide deploy retire-staging` deletes the staging copy of a pull request closed without merging, from the pull request's inflight id record, after reading the rule by its id and checking it carries the marker: a copy without the marker is left, and one the tenant no longer holds counts as deleted.
- **A recorded rule the console no longer holds** is looked up the same way before it is created again.
- A rule deployed by an earlier release has no marker line until its next update writes one. If such a release left a staging copy with no recorded id, delete it in the console once, or a second copy is created.

---

## 11. Quality checklist

- [ ] Surface identified (STAR / DVQL / PowerQuery scheduled / SDL alert / Exclusion).
- [ ] Rule body is S1QL 2.0: no pipe, no 1.0 operator (`ContainsCIS`, `RegExp`, …), no 1.0 field name (`EventType`, `TgtProcName`), negations parenthesised, regex backslashes doubled.
- [ ] `opentide validate` (or `validate query --platform sentinel_one`) passes with no `s1ql_*` error; warnings read, not ignored; the offline pass not reported as a tenant check.
- [ ] A `system: sentinel_one` hunt is PowerQuery, reported as unchecked.
- [ ] STAR rules deployed in Alert mode first; cooldown set.
- [ ] Searches pivot on the Storyline ID (`process.storyline.id` in Deep Visibility, `src.process.storyline.id` in a rule body), not PID.
- [ ] PowerQuery filters as early as possible, indexed fields first.
- [ ] SDL alert `evaluationFrequencyMinutes` and `renotifyPeriodMinutes` set deliberately.
- [ ] SDL alert `type: "GROUPED"` used for per-entity alerting where appropriate.
- [ ] `dataSource.name` filter used in multi-source SDL queries.
- [ ] AI Engine policy mode (Detect / Protect) deliberate.
- [ ] Exclusions tight-scoped with audit metadata.
- [ ] Sensor / SKU coverage declared in MDR description (endpoint vs CWS vs Identity).
- [ ] MITRE mapping in rule metadata + MDR description.
- [ ] FP / triage guidance written for analysts seeing the alert.
- [ ] SIEM ingestion method documented (Syslog CEF / API / SDL native).
- [ ] Naming caveat respected: `sentinel_one` config key, NOT `sentinel`.

---

## 12. Reference catalogues

- `references/DVQL-Field-Reference.md` — Deep Visibility (DVQL, S1QL 1.0) event types, field names by category (process, endpoint, network, DNS, file, registry, module), operator syntax, PowerQuery differences, and cross-platform entity alignment. Console searches only: a rule body is S1QL 2.0 (section 2).
- `references/PowerQuery-Functions.md` — PowerQuery functions and commands, each with an example.

---

## Backtest

`opentide backtest` counts the alerts a `configurations.sentinel_one` rule would have raised over a past window and holds it to the alert budget; read the `backtest` skill for when to run it and how to read a result. Fidelity **estimated**: a STAR rule has no runs to replay, so opentide runs one Deep Visibility PowerQuery over the window and applies the correlation (per entity, within its window, in order) and the cool-off client-side. Deep Visibility keeps 14 days by default (up to 365). A correlation whose sub-queries need different match counts is `unsupported`, because the model holds one count.

Fidelity is `estimated` here; the platform's calibration on a real tenant is not yet done, so quote the count as a measurement with its fidelity and notes, never as exact. Check the installed engine with `opentide --json info --platform sentinel_one` (`backtest.state`, `backtest.fidelity`).
