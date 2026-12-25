---
name: microsoft-sentinel
license: EUPL-1.2
description: Microsoft Sentinel (Azure Log Analytics) hunting, analytic-rule, and detection authoring guidance — table-domain decision matrix, identity/cloud workload schemas (SigninLogs, AuditLogs, AzureActivity, OfficeActivity, CommonSecurityLog), TimeGenerated discipline, ResultType code patterns, NRT vs scheduled rule constraints (and the schedule bounds and query-shape rules opentide validate enforces - sentinel_frequency, sentinel_lookback, sentinel_entity_mapping_limit, sentinel_custom_details_limit, kql_rule_search_star, kql_rule_union_star, kql_rule_too_long, kql_function_unavailable), watchlists, ASIM caveats, materialise+arg_max+coalesce TI patterns, row_window_session sessionisation, BehaviorAnalytics/IdentityInfo enrichment. Always pair with kusto-query-language for language-level optimisation. Use for configurations.sentinel blocks in opentide detection rules and Sentinel-first hypotheses.
---

# Microsoft Sentinel — hunting & detection

Author and review KQL for Microsoft Sentinel (Azure Log Analytics) workspaces. This skill covers Sentinel-native tables and operational specifics; for endpoint telemetry (process, file, registry, device-level network) use **`microsoft-defender`**; for vendor-neutral KQL optimisation use **`kusto-query-language`**.

---

## 1. When to use Sentinel vs Defender

| Telemetry domain | Platform | Primary tables |
|---|---|---|
| Identity & authentication | **Sentinel** | `SigninLogs`, `AuditLogs`, `AADNonInteractiveUserSignInLogs` |
| Azure resource operations | **Sentinel** | `AzureActivity`, `AzureDiagnostics` |
| Office 365 / SaaS | **Sentinel** | `OfficeActivity`, `CloudAppEvents` |
| Network appliances (firewall, proxy) | **Sentinel** | `CommonSecurityLog`, `Syslog` |
| Windows Security Events (non-Defender) | **Sentinel** | `SecurityEvent`, `WindowsEvent` |
| DNS queries | **Sentinel** | `DnsEvents`, `DnsInventory` |
| Threat intelligence matching | **Sentinel** | `ThreatIntelligenceIndicator` (newer tenants may use `ThreatIntelIndicators`) |
| UEBA anomalies | **Sentinel** | `BehaviorAnalytics` |
| Identity enrichment | **Sentinel** | `IdentityInfo` |
| Watchlists | **Sentinel** | `_GetWatchlist('name')` |
| Workspace audit | **Sentinel** | `SentinelAudit`, `SentinelHealth` |
| Endpoint processes/files/registry | **Defender** | `DeviceProcessEvents`, `DeviceFileEvents`, `DeviceRegistryEvents` |
| Device-level network | **Defender** | `DeviceNetworkEvents`, `DeviceNetworkInfo` |
| Email | **Defender** | `EmailEvents`, `EmailUrlInfo` |

**Rule**: If the hypothesis targets identity, cloud infrastructure, SaaS, or cross-platform correlation, use Sentinel. If it targets endpoint behaviour (process execution, file ops, device-level network), use Defender.

**Cross-platform hypotheses** (e.g., credential phishing → endpoint execution): generate **separate queries per platform** with the correct platform tag. Cross-table joins between Sentinel and Defender are unreliable; correlate at the analyst/playbook layer.

---

## 2. Column authority — non-negotiable

> The tenant-specific table schema reference (typically `references/Sentinel-Tables.md` in your content repo) is the **only** source of truth for Sentinel table columns. Do not invent, guess, or recall column names from memory — always look them up in the live schema document.

**Procedure**: Before writing any column name:
1. Open the tenant's table reference.
2. Find the target table and confirm the column appears in its key columns.

### Critical Sentinel ↔ Defender column differences

Wrong column = guaranteed `SYNTAX_ERROR`. Common contamination traps:

| Concept | Sentinel column | Defender column | Notes |
|---|---|---|---|
| Timestamp | `TimeGenerated` | `Timestamp` | All Sentinel tables use `TimeGenerated` |
| Device identifier | `Computer` (hostname) | `DeviceId` (UUID) | `SecurityEvent` uses `Computer` |
| User account | `TargetUserName` / `SubjectUserName` | `AccountName` | `SecurityEvent` |
| User principal | `UserPrincipalName` | `AccountUpn` | `SigninLogs` |
| Process command line | `CommandLine` | `ProcessCommandLine` | `SecurityEvent` (4688) |
| Source IP | `IpAddress` / `CallerIpAddress` | `RemoteIP` | `SigninLogs`, `AzureActivity` |

**Do not copy Defender column names into Sentinel queries** or vice versa.

### Sentinel-specific schema considerations

- **Nested JSON**: Many columns (`LocationDetails`, `DeviceDetail`, `ConditionalAccessPolicies`) contain nested JSON requiring `todynamic()` or `parse_json()`.
- **`column_ifexists()`** for optional columns (e.g., `RiskLevelDuringSignIn` requires Identity Protection P2): `extend RiskLevel = column_ifexists("RiskLevelDuringSignIn", "unknown")`.
- **ResultType codes** in `SigninLogs` are string-encoded — `"0"` = success, `"50126"` = invalid creds, `"50053"` = account locked, `"50057"` = account disabled, `"50074"` = MFA required, `"50076"` = MFA challenge failed, `"500121"` = MFA denied. Always reference the [Azure AD error codes documentation](https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes) and comment the meaning inline.

---

## 3. Authoring KQL for Sentinel

> For language-level optimisation rules (filter ordering, operator selection, negation traps, parentheses), see **`kusto-query-language/SKILL.md`**. This section covers Sentinel specifics only.

### From hypothesis to queries

**Step 1 — decompose the behaviour** into discrete observable events in the identity / cloud / network domain. Each step that produces telemetry in a different table becomes a separate query.

**Step 2 — select tables** by behaviour:

| Behaviour | Primary table |
|---|---|
| User sign-in (interactive) | `SigninLogs` |
| User sign-in (non-interactive) | `AADNonInteractiveUserSignInLogs` |
| Azure AD configuration changes | `AuditLogs` |
| Azure resource operations | `AzureActivity` |
| Office 365 activity | `OfficeActivity` |
| Windows security events (4688, 4624, etc.) | `SecurityEvent` |
| Firewall/proxy/IDS/IPS | `CommonSecurityLog` |
| Linux syslog | `Syslog` |
| DNS resolution | `DnsEvents` |
| TI indicator matches | `ThreatIntelligenceIndicator` |
| Cloud app activity | `CloudAppEvents` |

**Step 3 — query body** with the mandatory header from `kusto-query-language`:

```kql
// ============================================================
// Hunt: <name>
// Purpose: <one-line description>
// Source intelligence: <reference>
// MITRE ATT&CK: <technique id - name>
// Platform: SENTINEL
// Precision: HIGH/MEDIUM/LOW | Recall risk: HIGH/MEDIUM/LOW
// ============================================================

let lookback = ago(30d);
let target_values = dynamic([...]);

SigninLogs
| where TimeGenerated > lookback
// ResultType 50126 = invalid creds; 50053 = account locked
| where ResultType in ("50126", "50053")
| where UserPrincipalName has_any (target_values)
| where not(condition)  // exclusion explained
| project TimeGenerated, UserPrincipalName, IPAddress, Location, ResultType
| order by TimeGenerated desc
```

### Sentinel-specific optimisation

- Use `has` over `contains` for indexed term search (terms ≥ 4 chars).
- Use `in` over `==` with `or` for value sets.
- Filter **before** `summarize` and `join` — Sentinel tables can be very large.
- For NRT rules, use `ingestion_time()` rather than `TimeGenerated` for temporal filtering.

---

## 4. Multi-query correlation patterns

Ten worked correlation patterns live in [references/Multi-Query-Correlation-Patterns.md](references/Multi-Query-Correlation-Patterns.md) — credential spray, risky sign-in to privilege escalation, OAuth consent versus baseline, sign-in and Azure resource correlation, appliance-log beaconing, schema-variant union, TI feed matching with `materialize` + `arg_max` + `coalesce`, session-window analysis, AiTM/BEC chains, and multi-technique identity union.

Load that file when you need a runnable query for one of these shapes. Read the pattern that matches the hypothesis rather than the whole file.

## 5. Sentinel-native operators worth knowing

| Operator | Purpose | When to use |
|---|---|---|
| `materialize()` | Cache subquery | Reused 2+ times (TI dedup, multi-stage chains) |
| `union isfuzzy=true` | Merge tables with different schemas | `SigninLogs` + `AADNonInteractiveUserSignInLogs` |
| `row_window_session()` | Dynamic session windowing | Brute-force clustering (better than `bin()`) |
| `series_decompose_anomalies()` | ML anomaly detection on time series | Sign-in volume spikes |
| `mv-apply` | Per-element array operations | Beaconing intervals, conditional access policy filtering |
| `coalesce()` | First non-null across columns | TI IP normalisation, optional fallbacks |
| `arg_max()` / `arg_min()` | Latest / earliest per group | Indicator dedup, latest event per user |
| `set_difference()` | Historical baseline comparison | New OAuth apps, new admin role holders |
| `top-nested N of X by Y` | Nested rarity analysis | Rare apps per user, rare locations per org |
| `ipv4_lookup()` / `ipv4_is_in_range()` | CIDR range matching | VPN range checks |
| `geo_info_from_ip_address()` | IP geolocation | City/country context without external lookup |
| `_GetWatchlist('name')` | Watchlist integration | Curated IOC/entity lists |

### `make-series` + anomaly detection

```kql
// Detect anomalous sign-in volume per user
let lookback = ago(30d);
SigninLogs
| where TimeGenerated > lookback
| where ResultType == "0"
| make-series LoginCount = count() on TimeGenerated from lookback to now() step 1h
    by UserPrincipalName
| extend (Anomalies, AnomalyScore, ExpectedCount) = series_decompose_anomalies(LoginCount, 1.5)
| mv-apply Anomalies on (where Anomalies == 1 | take 1)
| project UserPrincipalName, LoginCount, ExpectedCount, AnomalyScore
```

### `ingestion_time()` for delayed events

Some sources have significant ingestion delay (`OfficeActivity` can lag 15–60 minutes). For NRT and lag-aware hunts:

```kql
| where ingestion_time() > ago(1h)
| where TimeGenerated > ago(24h)  // safety bound on event age
```

### BehaviorAnalytics / IdentityInfo enrichment

```kql
// UEBA risk context
| join kind=leftouter (
    BehaviorAnalytics
    | where TimeGenerated > ago(7d)
    | summarize arg_max(TimeGenerated, InvestigationPriority, UsersInsights) by UserPrincipalName
) on UserPrincipalName

// Org context (department, manager, risk tags)
| join kind=leftouter (
    IdentityInfo
    | where TimeGenerated > ago(14d)
    | summarize arg_max(TimeGenerated, *) by AccountUPN
    | project AccountUPN, Department, JobTitle, Manager, Tags, IsAccountEnabled
) on $left.UserPrincipalName == $right.AccountUPN
```

---

## 6. False-positive engineering for Sentinel

```kql
// Tuning thresholds with guidance
let threshold_failures = 50;     // Default 50 — lower for privileged accounts, raise for service accounts
let threshold_unique_users = 5;
let lookback = ago(14d);

// Environment filters block
// --- BEGIN ENVIRONMENT FILTERS (customise per deployment) ---
| where UserPrincipalName !endswith "@external-partner.example"
| where AppDisplayName !in ("Known Internal App")
| where IPAddress !in (known_vpn_ranges)
// --- END ENVIRONMENT FILTERS ---

// column_ifexists for optional Identity Protection P2 fields
| extend RiskLevel = column_ifexists("RiskLevelDuringSignIn", "unknown")

// Alert dedup via SecurityAlert leftanti
| join kind=leftanti (
    SecurityAlert
    | where TimeGenerated > ago(7d)
    | where Status != "Dismissed"
    | extend AlertUser = tostring(parse_json(Entities)[0].UserPrincipalName)
    | project AlertUser
) on $left.UserPrincipalName == $right.AlertUser
```

---

## 7. Analytics rules

> Detection rule design (Scheduled and NRT) is covered in `detection-engineering/SKILL.md`. This section lists Sentinel-specific constraints only.

### Scheduled rules — configuration parameters

| Parameter | Range | Recommendation |
|---|---|---|
| Query interval | 5 min – 14 days | Match detection urgency |
| Lookback window | 5 min – 14 days | ≥ interval + ingestion buffer |
| Ingestion delay | ~5 min | Account for arrival lag |
| Alert threshold | Min/Max/Exact | Default: results > 0 |
| Event grouping | Group all / Per event | Per event = one alert per row (max 150) |
| Suppression | 1 h – 24 h | Prevent duplicate alerts for same entity |
| Query length | 1 – 10 000 chars | Move complex logic to a saved workspace function (a `let` stays in the query and is still counted) |

**Lookback rule**: lookback ≥ interval + ~5 min ingestion buffer. Example: 1 h interval → 1 h 15 min lookback.

### What `opentide validate` enforces on a `sentinel` block

The schedule and query-shape checks are errors of `opentide validate` (by default: `validate --queries warn` demotes the query ones to warnings), so a rule that breaks one fails before deploy, where Sentinel would refuse it; the function check is a lint warning. They need opentide 1.2.0 or later: `opentide explain <code>` prints the page for each only on a release that has it. `deploy` does not run them: a rule `validate` refuses for a value (a schedule out of bounds, a query Sentinel refuses) is still sent as written, so run `validate` first.

**Schedule: write `scheduling.frequency` and `scheduling.lookback` between 5 minutes and 14 days, with the lookback at least the frequency.** In the block these are `scheduling.frequency` and `scheduling.lookback`, for a scheduled rule only (`scheduling.nrt: true` sends neither and is not checked; `frequency` and `lookback` are each required unless `nrt` is true, or the compile step of `validate` reports `compile_missing_field`).

| Code | Severity | At | Fires when |
|---|---|---|---|
| `sentinel_frequency` | error (`validate`, `schema` check) | `scheduling.frequency` | under 5 minutes or over 14 days |
| `sentinel_lookback` | error (`validate`, `schema` check) | `scheduling.lookback` | under 5 minutes, over 14 days, or shorter than the frequency (durations are compared in seconds: `1h` equals `PT60M`) |

A value that is not a duration is `value_error`, not these. Fix: `frequency: 5m` or more, at most `14d`; `lookback` at least the `frequency` and at most 14 days (`frequency: 1h`, `lookback: 2h`). For a rule that must fire as events arrive, use `scheduling.nrt: true` instead of a short frequency. The check enforces the floor (lookback ≥ frequency, which otherwise leaves gaps between runs); the ingestion buffer above is this skill's advice, not something opentide checks: size the lookback to the frequency plus ~5 minutes where the 14-day cap leaves room, not to the frequency exactly.

**Entities and custom details: at most 10 entity mappings, 3 identifiers in each, and 20 custom details.** These are Microsoft's documented limits for an analytics rule, checked by releases after opentide 1.4.1:

| Code | Severity | At | Fires when |
|---|---|---|---|
| `sentinel_entity_mapping_limit` | error (`validate`, `schema` check) | `entities`, or `entities.<n>.mappings` | over 10 entity mappings, or over 3 identifiers in one |
| `sentinel_custom_details_limit` | error (`validate`, `schema` check) | `alert.custom_details` | over 20 details (a repeated `key` counts once) |

Fix: keep the strongest identifiers (for a host, `FullName`, or `HostName` with `DnsDomain`) and the entities an analyst pivots on first; join several columns into one custom detail in the query (`extend Process = strcat(FileName, " ", CommandLine)`).

**Query: name the tables the rule reads, and keep the query within 10,000 characters.** A `sentinel` block's query is checked as an analytics rule, by the `queries` check of `opentide validate` and in the editor (for a query file, `opentide validate query --platform sentinel --position rule --file x.kql` checks it the same way):

| Code | Severity | Fires when | Fix |
|---|---|---|---|
| `kql_rule_search_star` | error | a `search` with no `in (...)` list and a bare `*` is where a table goes: at the start of a statement and, in releases after opentide 1.4.1, inside a `let`, a `join`, a `union` or a function body too (`T \| search *` after a pipe searches `T` only and is not reported) | start from the tables: `SecurityEvent \| where Account == "admin"`, or `search in (SecurityEvent, SigninLogs) "admin"` |
| `kql_rule_union_star` | error | a bare `*` among a `union`'s tables, at the start of a statement or after a pipe and, in releases after opentide 1.4.1, inside a `let`, a `join`, a `union` or a function body too | `union SecurityEvent, WindowsEvent`; a pattern such as `Sec*` names only the tables it matches and is not reported |
| `kql_rule_too_long` | error | over 10,000 characters (counted as characters, not bytes, without blank lines and spaces around the query) | move parts into a saved workspace function and call it, or split the rule |

The `exclusions` deploy appends for a tenant are not counted, so a query just under the limit passes `validate` and can still be refused once deploy adds them: leave headroom. A **hunt's** search (`response.procedure.searches`) may still use `search *` and `union *`; there they stay the performance warnings `kql_unscoped_search` and `kql_unscoped_union`. These checks do not apply to a `microsoft_defender` block.

**Functions: do not call Defender's advanced hunting functions in a Sentinel rule.** `FileProfile()`, `DeviceFromIP()`, `SeenBy()` (each called with `invoke`) and `AssignedIPAddresses()` exist only in Defender's advanced hunting. A Log Analytics workspace, where analytics rules run, does not have them, so a rule that calls one fails to run. `kql_function_unavailable` (warning) flags the call, at the function's name, in `opentide lint` (`queries` check) and the editor; `opentide validate` does not fail on it, but `lint --strict` does. Fix: move the query to a `microsoft_defender` block, or read the same data from the workspace's own tables. A workspace that saves a function of its own under one of these names can declare it as a `[[logsources]]` entry in `visibility.toml` with `system = "sentinel"` and `name` set to the function's exact name (a pattern such as `Device*` declares tables, not the function, and a differently cased name does not match), and the call is not reported; a function the query defines with `let` is not reported either. Declaring a first `sentinel` log source also turns on the opt-in log-source check for the platform: a table the engine knows that no log source names is then the warning `kql_table_not_declared` (`lint` and the editor; `validate` does not fail on it).

### NRT rules — constraints

| Constraint | Detail |
|---|---|
| Max NRT rules per workspace | 50 |
| Max alerts per NRT rule | 30 single-event per run |
| Time filtering | Uses `ingestion_time()` automatically — **do not** add `TimeGenerated` filter |
| Table references | Multi-table allowed (previously single-table only) |
| Query length | 1 – 10 000 chars |
| Forbidden | `search *`, `union *` (explicit table references required; opentide checks this for every `sentinel` block, scheduled or NRT: see the codes above) |

### Entity mapping

Map output columns to Sentinel entities for incident enrichment:

| Entity | Identifier columns |
|---|---|
| Account | `UserPrincipalName`, `AccountSid`, `AadUserId` |
| Host | `Computer`, `HostName`, `DnsDomain` |
| IP | `IPAddress`, `Address` |
| URL | `Url` |
| File | `FileName`, `FileHash` |
| Process | `ProcessId`, `CommandLine` |
| Azure Resource | `ResourceId` |
| DNS | `DomainName` |
| Mailbox | `MailboxPrimaryAddress` |

Include identifier columns in the `| project` output. Sentinel uses these to auto-populate the incident graph.

### Alert enrichment

```kql
| project TimeGenerated, UserPrincipalName, IPAddress, Location,
    RiskLevel = RiskLevelDuringSignIn,         // custom detail
    FailedAttempts = FailureCount,              // custom detail
    AppName = AppDisplayName                    // custom detail
```

Title / description templates support `{{ColumnName}}` tokens:
- Title: `Suspicious sign-in by {{UserPrincipalName}} from {{Location}}`
- Description: `User {{UserPrincipalName}} signed in from {{IPAddress}} ({{Location}}) with risk level {{RiskLevel}}`

### Alert and incident grouping

| Feature | Detail |
|---|---|
| Event grouping | Group all (one alert/run) vs per event (max 150) |
| Entity-based grouping | Alerts from same rule + same entities → single incident |
| Grouping window | 5 min – 7 days |
| Reopen closed incidents | New matching alerts reopen the incident |

### MITRE ATT&CK mapping

Sentinel analytic rules support direct ATT&CK mapping in rule configuration — populate tactic and technique IDs in the rule UI/template, not just in inline comments.

In opentide, deploy sends the `configurations.sentinel` block's `alert.techniques` (and `alert.tactics`) when set; an empty list counts as unset. Otherwise it sends the rule's objective's techniques. The two are never merged, and the rule's own `techniques` field is not sent.

Sentinel is aligned to **ATT&CK v18**, and ARM rejects an id it does not know, so deploy changes each newer id and warns `technique_newer_than_sentinel_attack`:

- An id newer than v18 is sent as the v18 id it replaced (`T1685.002` as `T1562.008`), else as its v18 parent; one with no v18 equivalent is left out.
- For a newer parent such as `T1685`, the warning lists where its sub-techniques map in v18, so the objective can name the v18 id.
- `alert.techniques` accepts v18 ids only.

Read the warnings of `deploy --dry-run` before a release.

### ASIM parsers

Use ASIM when:
- Detection should work across multiple data connectors.
- Rule shared across workspaces with different sources.
- Analytic rule will be templated for distribution.

Avoid ASIM when:
- Performance-critical (parsers add overhead from `union` + `project-rename`).
- Simple IOC lookups (direct table access is faster).
- Rule targets a single known data connector.

---

## 8. Quality checklist — Sentinel-specific

> Reject-list companion: [references/Anti-Patterns.md](references/Anti-Patterns.md) catalogues the query anti-patterns this checklist is meant to catch. Consult it when reviewing someone else's query.

> Language-level checks live in `kusto-query-language/SKILL.md`. Below are Sentinel-specific items.

- [ ] Platform tag set to **SENTINEL**.
- [ ] Table exists in the workspace (data connector configured).
- [ ] Time field is `TimeGenerated` (not `Timestamp`).
- [ ] No Defender column contamination (`Timestamp`, `AccountUpn`, `DeviceId` should not appear in Sentinel queries).
- [ ] `ResultType` codes commented with their meaning.
- [ ] Nested JSON extracted via `tostring()` / `todynamic()`.
- [ ] `column_ifexists()` used for optional columns.
- [ ] Analytic rule queries ≤ 10 000 chars, with headroom for deploy-time exclusions (`kql_rule_too_long`).
- [ ] No `search *` or `union *` in a rule: name the tables (`kql_rule_search_star`, `kql_rule_union_star`).
- [ ] Scheduled rules: `scheduling.frequency` and `scheduling.lookback` each 5 min – 14 days, lookback ≥ frequency (`sentinel_frequency`, `sentinel_lookback`).
- [ ] At most 10 entity mappings, 3 identifiers in each, and 20 custom details (`sentinel_entity_mapping_limit`, `sentinel_custom_details_limit`).
- [ ] No Defender-only function (`FileProfile`, `DeviceFromIP`, `SeenBy`, `AssignedIPAddresses`) in a Sentinel query (`kql_function_unavailable`).
- [ ] NRT rules: no `TimeGenerated` filter; ≤ 50 NRT rules per workspace.
- [ ] `materialize()` used when subquery referenced 2+ times.
- [ ] `union isfuzzy=true` when combining tables with different schemas.
- [ ] TI matching uses `arg_max()` dedup + `coalesce()` for IP normalisation.

---

## 9. Common Sentinel errors

| Error pattern | Cause | Fix |
|---|---|---|
| `Failed to resolve table` | Data connector not configured | Switch to available table or document gap |
| `Failed to resolve column` | Column doesn't exist in this table | Look up correct name in tenant table reference |
| `Timestamp > ago(7d)` rejected | Wrong time field name | Replace with `TimeGenerated` |
| `where DeviceId ==` rejected | Defender column in Sentinel | Replace with `Computer` or appropriate field |
| `invoke FileProfile()` (or `DeviceFromIP`, `SeenBy`, `AssignedIPAddresses`) fails to run; `kql_function_unavailable` | Defender advanced hunting function, absent from the workspace | Move the query to Defender, or read workspace tables (§7) |
| `Partial content` (HTTP 206) | Large result set truncated | Add `take`/`summarize` |

### Forensic lookback guidance

Sentinel retention is workspace-configurable (commonly 90–730 days), much longer than Defender's 30-day cap. Start with 14 days and extend if zero results.

| Hunt category | Recommended lookback |
|---|---|
| Persistence mechanisms | 30–90 days |
| Identity attacks | 14–30 days |
| Active C2 / beaconing | 7 days |
| Data exfiltration | 7–14 days |

### Table availability

Not all Sentinel tables exist in every workspace — they depend on data connectors. If a table query returns "Failed to resolve table", the connector is not configured. Document the gap rather than treat zero results as "threat not present."

---

## 10. Mapping into opentide MDR

When KQL is wired into a `configurations.sentinel` block in an opentide MDR object:

- **Description and tuning narrative** belong in the MDR `description` and `response.procedure` fields, not buried in inline comments.
- **Severity, response actions, playbook URIs** belong in `response.alert_severity` / `response.playbook` per MDR schema.
- **Inline KQL** still carries the mandatory header block, comment discipline, and FP engineering described above.
- **Techniques** come from `alert.techniques`/`alert.tactics` when set, otherwise from the objective (§7, ATT&CK v18 alignment). Never copy both.
- **A misspelt table fails `validate`.** A table that is neither in the catalogue nor declared in `visibility.toml`, but is a near miss of one that is (`SecurityEvnt`) or the same name in another case (`securityevent`, `_im_networksession`), is the error `kql_table_misspelt`, with the table to use: KQL names are case-sensitive, and a lowercase name is not taken for a workspace function. An operator or function in the wrong case (`| WHERE`, `ToLower()`) is likewise `kql_unknown_operator` or `kql_unknown_function` (see `kusto-query-language`). If the workspace really holds that table or a saved function of that name, declare its exact name as a `[[logsources]]` entry with `system = "sentinel"`; other unknown tables stay the `kql_unknown_table` warning.
- **A block whose shape `validate` refuses fails deploy.** A missing field, an unknown key or a wrong type in the `sentinel` block (the `schema` check's `schema_validation` errors) fails the rule with `compile_failed`, naming the key, in `deploy` and `deploy --dry-run`.
- **Deploy reads before it writes.** Each rule is read from the workspace first, and `deploy --json` reports `create`, `update` or `unchanged` per rule (not `upsert`); a read ARM refuses fails that rule and writes nothing.
- **A `REMOVED` rule is read before it is deleted.** ARM answers the `DELETE` of a rule the workspace does not hold with a success, so deploy reads it first. ARM's own not-found for the rule (`404`, `ResourceNotFound` or `NotFound`, the message saying `not found` and naming the rule id) sends no `DELETE`: the row is `skipped`, `already gone from the tenant`, and not counted under `delete`. Any other `404` (a workspace or resource group that does not exist, a wrong route) or refused read fails the rule and deletes nothing: check the tenant's subscription, resource group and workspace.
- **Tenants sign in to Entra ID** (`.opentide/configurations/platforms/sentinel.toml`) with the app registration's `azure_client_secret` (the default) or, with `auth = "oidc"`, workload identity federation and no stored secret: `azure_oidc_request_url` with `azure_oidc_request_token` (GitHub Actions; the job needs `permissions: id-token: write`), `azure_federated_token`, or `azure_federated_token_file`. The app registration then needs a federated credential with audience `api://AzureADTokenExchange`; its role assignments do not change.
- **`validate query --platform sentinel --live`** runs each rule's query for one row over the last minute in the workspace. A server error or rate limit still there after the retries leaves the query unverified (`query_unverified`, exit `2`), not rejected: run it again.
- **Pull-request staging.** A pull request's `PREVIEW` job creates, updates, disables and deletes here as the production job does: the rule's address is derived from its UUID (the analytics rule id), so a rerun finds the rule an earlier run created, and the job records that address in the pull request's inflight id record (`.opentide/inflight/deployment/`). **Closed unmerged:** `opentide deploy retire-staging` deletes the staging copy of a pull request closed without merging, from its inflight id record, after reading the analytics rule at the recorded id (the rule's own UUID) and finding a `Scheduled` or `NRT` rule. Sentinel rules carry no marker, so this is a weaker check than elsewhere. ARM's own not-found counts as deleted; any other `404` fails the copy.
- Coordinate with `opentide-rule` for the structural placement and `detection-engineering` for hunt-to-rule conversion discipline.

---

## Backtest

`opentide backtest` counts the alerts a `configurations.sentinel` rule would have raised over a past window and holds it to the alert budget; read the `backtest` skill for when to run it and how to read a result. Fidelity **replayed**: Log Analytics queries, folded into one query when the query only filters and projects, run by run when it aggregates. The alert model applies the trigger per run, `AlertPerResult` caps (150, 30 for near-real-time rules; both unverified), suppression for the whole rule and no deduplication across runs, so a lookback longer than the frequency counts the same alert twice, as Microsoft documents: set lookback and frequency together. Incidents are reported beside the count. Limits: 5 concurrent queries, 500,000 records and 10 minutes per query.

Fidelity is `replayed` here; the platform's calibration on a real tenant is not yet done, so quote the count as a measurement with its fidelity and notes, never as exact. Check the installed engine with `opentide --json info --platform sentinel` (`backtest.state`, `backtest.fidelity`).
