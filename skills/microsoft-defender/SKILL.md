---
name: microsoft-defender
description: Microsoft Defender XDR advanced hunting and custom detection rules — Device*/Email*/Identity* table schemas, Timestamp discipline, ProcessUniqueId vs PID for temporal joins, FileProfile() prevalence enrichment, AdditionalFields parsing, required output columns, NRT constraints, and the opentide configurations.microsoft_defender block on the Microsoft Graph beta custom detection API (schedule frequency and lookback, alert template, entity mappings, automated actions, device-group scope, incident correlation, exclusions, uuid-addressed deploy). Always pair with kusto-query-language for language-level optimisation. Use for configurations.microsoft_defender blocks in opentide detection rules and Defender-first hypotheses.
---

# Microsoft Defender — advanced hunting and custom detection rules

Author and review KQL for Microsoft Defender XDR advanced hunting, and the opentide `configurations.microsoft_defender` block that deploys it as a custom detection rule. This skill covers Defender-native tables, operational specifics and the block; for identity/cloud/SaaS/network telemetry use **`microsoft-sentinel`**; for vendor-neutral KQL optimisation use **`kusto-query-language`**.
---

## 1. When to use Defender vs Sentinel

| Telemetry domain | Platform | Primary tables |
|---|---|---|
| Endpoint processes / file ops / registry | **Defender** | `DeviceProcessEvents`, `DeviceFileEvents`, `DeviceRegistryEvents` |
| Device-level network connections | **Defender** | `DeviceNetworkEvents`, `DeviceNetworkInfo` |
| Email (M365 Defender) | **Defender** | `EmailEvents`, `EmailUrlInfo`, `EmailAttachmentInfo`, `EmailPostDeliveryEvents` |
| Device inventory & compliance | **Defender** | `DeviceInfo`, `DeviceLogonEvents` |
| DLL / module loads | **Defender** | `DeviceImageLoadEvents` |
| Scheduled tasks, WMI, misc events | **Defender** | `DeviceEvents` |
| Code-signing validation | **Defender** | `DeviceFileCertificateInfo` |
| URL clicks (M365) | **Defender** | `UrlClickEvents` |
| Identity & authentication | **Sentinel** | `SigninLogs`, `AuditLogs` |
| Azure / cloud infrastructure | **Sentinel** | `AzureActivity`, `AzureDiagnostics` |
| SaaS activity | **Sentinel** | `OfficeActivity`, `CloudAppEvents` |
| Network appliances | **Sentinel** | `CommonSecurityLog`, `Syslog` |

**Cross-platform hypotheses** (e.g., credential phishing → endpoint execution): generate **separate queries per platform** with the correct platform tag. Do not attempt cross-platform joins.

---

## 2. Column authority — non-negotiable

> The tenant-specific table schema reference (typically `references/MDE-Tables.md` in your content repo) is the **only** source of truth for Defender table columns. Do not invent, guess, or recall column names from memory — always look them up.

### Procedure
1. Open the tenant's table reference.
2. Find the target table and confirm the column appears in its key columns.

### Critical Defender ↔ Sentinel column differences

Wrong column = guaranteed `SYNTAX_ERROR`. Common contamination traps:

| Concept | Defender column | Sentinel column |
|---|---|---|
| Timestamp | `Timestamp` | `TimeGenerated` |
| Device identifier | `DeviceId` (UUID) | `Computer` (hostname) |
| User account | `AccountName` | `SubjectUserName` / `TargetUserName` |
| User principal | `AccountUpn` | `UserPrincipalName` |
| Process command line | `ProcessCommandLine` | `CommandLine` |
| Source IP | `RemoteIP` | `IpAddress` / `CallerIpAddress` |

**Do not copy Sentinel column names into Defender queries.** Each table within Defender also has its own column subset — `AccountUpn` exists in `DeviceProcessEvents` but **not** in `DeviceNetworkEvents` (use `InitiatingProcessAccountName` there).

---

## 3. Authoring KQL for Defender

> For language-level optimisation, see **`kusto-query-language/SKILL.md`**.

### From hypothesis to queries

**Step 1 — decompose** the hypothesis into discrete observable telemetry events. Each step that produces telemetry in a different table becomes a separate query.

**Step 2 — select tables** by behaviour:

| Behaviour | Primary table |
|---|---|
| Process execution, command lines | `DeviceProcessEvents` |
| File creation/modification/deletion | `DeviceFileEvents` |
| Network connections (device-level) | `DeviceNetworkEvents` |
| DLL / module loads | `DeviceImageLoadEvents` |
| Registry changes | `DeviceRegistryEvents` |
| Logon activity (device) | `DeviceLogonEvents` |
| Scheduled tasks, WMI, named pipes, etc. | `DeviceEvents` |
| Email delivery | `EmailEvents` (+ joins) |
| Code-signing validation | `DeviceFileCertificateInfo` |

**Step 3 — query body** with the mandatory header from `kusto-query-language`:

```kql
// ============================================================
// Hunt: <name>
// Purpose: <one-line description>
// Source intelligence: <reference>
// MITRE ATT&CK: <technique id - name>
// Platform: DEFENDER
// Precision: HIGH/MEDIUM/LOW | Recall risk: HIGH/MEDIUM/LOW
// ============================================================

let lookback = ago(30d);
let target_values = dynamic([...]);

DeviceProcessEvents
| where Timestamp > lookback
| where FileName in~ ("target.exe")
| where ProcessCommandLine has_any (target_values)
| where not(condition)  // exclusion explained
| project Timestamp, DeviceName, AccountName, FileName, ProcessCommandLine
| order by Timestamp desc
```

### Defender-specific optimisation

- Pre-filter `ProcessCommandLine` with `has_any` **before** `parse`/`extract`/`matches regex` — 10–100× faster on this high-cardinality column.
- Use `invoke FileProfile(SHA1, 1000)` **after** other filters to minimise enrichment lookups.
- `FileProfile()`, `DeviceFromIP()`, `SeenBy()` (each called with `invoke`) and `AssignedIPAddresses()` exist **only in Defender's advanced hunting**. A Sentinel rule must not call them: a Log Analytics workspace does not have them, and opentide's `kql_function_unavailable` warning (`lint` and the editor) flags a Sentinel query that does. Under `microsoft_defender` they get hover, completion and signature help. Moving a query that uses one to Sentinel means reading the workspace's own tables instead (see `microsoft-sentinel` §7).
- Parse `AdditionalFields` with `parse_json()` only **after** filtering on `ActionType` — avoids parsing millions of irrelevant rows.

---

## 4. Multi-query correlation patterns

Thirteen worked correlation patterns live in [references/Multi-Query-Correlation-Patterns.md](references/Multi-Query-Correlation-Patterns.md) — sequential process to network, temporal joins, statistical anomaly, beaconing, prevalence hunting, baseline deviation, process-chain reconstruction, `materialize()` multi-stage, `leftanti` exclusion chains, DGA domains, certificate supply chain, multi-technique union, and named-pipe C2.

Load that file when you need a runnable query for one of these shapes. Read the pattern that matches the hypothesis rather than the whole file.

## 5. `AdditionalFields` parsing

Many `DeviceEvents` `ActionType`s store structured data in the `AdditionalFields` JSON column. Always parse:

```kql
| extend ParsedFields = parse_json(AdditionalFields)
| extend FieldValue = tostring(ParsedFields.FieldName)
```

Key action types with `AdditionalFields`:

| ActionType | Common fields |
|---|---|
| `NamedPipeEvent` | `PipeName`, `NamedPipeEnd` |
| `DnsQueryResponse` | `DnsQueryString`, `DnsQueryType` |
| `ServiceInstalled` | `ServiceName`, `ServiceType` |
| `PowerShellCommand` | `Command`, `ScriptBlockText` |

Always filter on `ActionType` first; only then parse `AdditionalFields` to avoid expensive parsing across the full table.

---

## 6. False-positive engineering for Defender

```kql
// Tuning thresholds with guidance
let threshold_connections = 50;     // Default 50 — lower for sensitive segments, raise for noisy networks
let threshold_unique_targets = 10;
let lookback = ago(7d);

// Environment filters
// --- BEGIN ENVIRONMENT FILTERS (customise per deployment) ---
| where DeviceName !startswith "SCAN-"            // exclude vulnerability scanners
| where AccountName !in~ ("svc_monitoring")       // exclude service accounts
// --- END ENVIRONMENT FILTERS ---

// Alert dedup via AlertInfo leftanti
| join kind=leftanti (
    AlertInfo
    | where Timestamp > ago(7d)
    | where Title has "related alert title"
    | project DeviceId
) on DeviceId

// net.exe / net1.exe deduplication: Windows maps net.exe to net1.exe internally
| where not(FileName =~ "net1.exe" and InitiatingProcessFileName =~ "net.exe")
```

---

## 7. Custom detection rules (Defender)

> Detection rule design is covered in `detection-engineering/SKILL.md`. This section lists Defender-specific query constraints; §10 is the opentide block that carries them.

### Required output columns

Custom detection rules in Defender XDR enforce specific columns. Missing required columns → rule creation fails (unlike hunting queries where output columns are flexible). `opentide validate` fails such a query offline when the query names its output columns and a Defender XDR table (`microsoft_defender_required_columns`, an error since opentide 1.1.0: a rule that passed before can fail now), and `opentide validate query --live` checks what the tenant returns.

**Endpoint tables** (`DeviceProcessEvents`, `DeviceFileEvents`, `DeviceNetworkEvents`, `DeviceRegistryEvents`, etc.):

| Column | Required | Purpose |
|---|---|---|
| `Timestamp` | YES | Alert timestamp |
| `DeviceId` | YES | Maps alert to device entity |
| `ReportId` | YES | Event deduplication |

**Non-endpoint tables** (`EmailEvents`, `IdentityLogonEvents`, etc.):

| Column | Required | Purpose |
|---|---|---|
| `Timestamp` | YES | Alert timestamp |
| `ReportId` | YES | Event deduplication |

Detection rule queries MUST include these in `| project`, plus every column the block's `entities`, `actions`, `alert.custom_details` and alert `{{Column}}` placeholders name. Hunting queries don't — but detection rules enforce the schema. End the query with that `project` and nothing more: Defender derives extra entity mappings from every result column, which Graph can later refuse when the rule is enabled; `opentide lint --verbose` shows a note on a query that returns unused columns (`microsoft_defender_unprojected_output`; a note never fails `--strict`) and suggests the `project`.

### Lookback is the engine's

The detection engine reads each run's window from the rule's schedule (`schedule.frequency`, and `schedule.lookback` when set). **Do not** add explicit `Timestamp > ago()` filters to detection rule queries.

### NRT constraints

NRT (`schedule.frequency: NRT`, sent as `PT0S`) runs continuously but is strictly limited:

| Constraint | Detail |
|---|---|
| Single table only | No `join`, `union`, multi-table references |
| No KQL comments | `//` comments cause NRT compilation errors |
| No `externaldata()` | External references unsupported |
| No `lookback` | opentide rejects `schedule.lookback` with `NRT` (`microsoft_defender_lookback`) |

`opentide lint` and the editor report a query that breaks the first three, a table off Microsoft's NRT list, or `EmailEvents`' `LatestDeliveryLocation`/`LatestDeliveryAction` as the warning `microsoft_defender_nrt_query` (not `validate`; `lint --strict` fails on it).

**NRT-supported tables**:

| Category | Tables |
|---|---|
| Endpoint | `DeviceProcessEvents`, `DeviceNetworkEvents`, `DeviceFileEvents`, `DeviceRegistryEvents`, `DeviceLogonEvents`, `DeviceImageLoadEvents`, `DeviceEvents`, `DeviceFileCertificateInfo`, `DeviceNetworkInfo`, `DeviceInfo` |
| Email | `EmailEvents`, `EmailUrlInfo`, `EmailAttachmentInfo`, `EmailPostDeliveryEvents`, `UrlClickEvents` |
| Identity / Cloud / Alerts | `CloudAppEvents`, `IdentityLogonEvents`, `IdentityDirectoryEvents`, `IdentityQueryEvents`, `AlertEvidence` |
| Microsoft Sentinel data | `AuditLogs`, `AWSCloudTrail`, `AWSGuardDuty`, `AzureActivity`, `CommonSecurityLog`, `GCPAuditLogs`, `MicrosoftGraphActivityLogs`, `OfficeActivity`, `SecurityAlert`, `SecurityEvent`, `SigninLogs`, and a few connector tables (`opentide explain microsoft_defender_nrt_query` lists them) |

**NRT example**:

```kql
DeviceProcessEvents
| where FileName in~ ("certutil.exe", "bitsadmin.exe")
| where ProcessCommandLine has_any ("-urlcache", "-decode", "/transfer")
| project Timestamp, DeviceId, ReportId, DeviceName, AccountName,
    FileName, ProcessCommandLine, InitiatingProcessFileName
```

No comments, no joins, no explicit time filter — the NRT engine manages all of this.

### Entity columns

Project the columns an entity needs to resolve, then map them in `entities` (§10). Typical columns from the Defender for Endpoint tables:

| Entity (`entities.<kind>`) | Typical columns |
|---|---|
| `hosts` | `DeviceId`, `DeviceName` |
| `accounts` | `AccountSid`, `AccountName`, `AccountDomain`, `AccountUpn`, `AccountObjectId` |
| `files` | `FileName`, `SHA1`, `SHA256` |
| `processes` | `InitiatingProcessSHA1`, `InitiatingProcessSHA256` |
| `ips` | `RemoteIP` (`RemoteIPType` as `scope`) |
| `urls` | `RemoteUrl` |
| `mailboxes`, `mail_messages` | `RecipientEmailAddress`, `NetworkMessageId`, `SenderFromAddress` |

Graph does not publish which fields a mapping needs. One rule is known: a mapping sets between one and four fields. Graph creates a rule whose `hosts` or `accounts` mapping sets five or more, then refuses it when the rule is enabled, so split such a mapping in two. A `registry_values` mapping with `value_name` alone is accepted. Give each device a `device_id` or `name` (or `netbios_name` with `nt_domain` or `dns_domain`), and each account an `aad_user_id`, `sid` or `upn` (or `name` with `nt_domain`, `dns_domain` or `upn_suffix`): those are the strong identifiers of an impacted device or user. Beyond that, map the identifying columns the query returns, at most four per mapping.

### Automated actions — conservative defaults

Start new detections with `initiate_investigations` (or no action). Reserve `isolate_devices`, `stop_and_quarantine_files`, `disable_users` and the email deletions for high-confidence, critical rules, and escalate only after the rule has been stable in production. Never allow and block the same file in one rule.

### Alert limits

- Max **150 alerts per rule run**. Excess results are dropped silently — design queries to stay below.
- Duplicate handling: rows with the same `ReportId` + `Timestamp` as an existing alert are deduplicated automatically.

### Detection query template

```kql
// Detection: <Detection Name>
// Frequency: <schedule.frequency> | NRT
// MITRE: <Technique ID - Technique Name>
// Entities: hosts (DeviceId, DeviceName), accounts (AccountSid, AccountName)
DeviceProcessEvents
| where /* filters — no explicit time filter, engine manages lookback */
| where /* additional behavioural filters */
| where not(/* false-positive exclusions */)
| project Timestamp, DeviceId, ReportId, DeviceName, AccountName, AccountSid,
    FileName, ProcessCommandLine, FolderPath,
    InitiatingProcessFileName, InitiatingProcessCommandLine
```

Drop the comment header for an NRT rule.

---

## 8. Quality checklist — Defender-specific

> Reject-list companion: [references/Anti-Patterns.md](references/Anti-Patterns.md) catalogues the query anti-patterns this checklist is meant to catch. Consult it when reviewing someone else's query.

> Language-level checks live in `kusto-query-language/SKILL.md`.

- [ ] Platform tag set to **DEFENDER**.
- [ ] Table exists in tenant (verified against tenant table reference).
- [ ] Time field is `Timestamp` (not `TimeGenerated`).
- [ ] No Sentinel column contamination (`TimeGenerated`, `UserPrincipalName`, `Computer` should not appear in Defender queries).
- [ ] Detection rules include mandatory output columns: `Timestamp`, `DeviceId`, `ReportId`.
- [ ] NRT rules: single table, no comments, no joins.
- [ ] `materialize()` used when subquery referenced 2+ times.
- [ ] `AdditionalFields` parsed via `parse_json()` after `ActionType` filter.
- [ ] `FileProfile()` results handle `isempty()` for missing prevalence.
- [ ] Multi-table joins time-windowed; PIDs replaced with `*UniqueId` where applicable.
- [ ] `configurations.microsoft_defender` sets `query` and `schedule.frequency`; no `lookback` with `NRT`, none shorter than `frequency` or longer than 30 days.
- [ ] Every column named in `entities`, `actions` and `alert.custom_details` is projected, in the query's spelling.
- [ ] At least one entity mapped (no `microsoft_defender_no_entities` advisory).
- [ ] No entity mapping sets more than four fields; every `hosts` and `accounts` mapping sets a strong identifier (see Identifiers per kind).
- [ ] At most 20 custom details, and at most three `{{Column}}` columns in each of the alert title and description.
- [ ] Automated actions proportionate to confidence; no allow and block of the same file.
- [ ] `metadata.uuid` unchanged on an already-deployed rule (the Defender rule id is `opentide-<uuid>`).

---

## 9. Common Defender errors

| Error pattern | Cause | Fix |
|---|---|---|
| `The query references unknown table` | Table not in tenant schema | Verify against tenant table reference |
| `Failed to resolve column` | Column doesn't exist in this table | Look up correct column |
| `TimeGenerated > ago(7d)` rejected | Wrong time field | Replace with `Timestamp` |
| `Query exceeds the allowed limits` | Too many rows / too long | Add `take`, `summarize`, tighter time filter |
| `Entity 'Machine' must be mapped with between 1 and 4 identifiers` (`'User'` for accounts), on the deploy that enables a rule | A mapping sets five or more fields | Split it in two (`microsoft_defender_entity_identifier`) |
| `Dynamic properties in alertTitle and alertDescription must not exceed 3 fields`, on enable | A fourth `{{Column}}` in the alert title or description | Move the extra columns to `alert.custom_details` (`microsoft_defender_placeholder_limit`) |
| HTTP 429 | Rate limit exceeded | Wait ~65 s; stop if persistent |

### Forensic lookback

| Hunt category | Default lookback | Rationale |
|---|---|---|
| Persistence mechanisms | 30 days | Defender retention cap |
| Lateral movement | 30 days | Active movement |
| Initial access / phishing | 14–30 days | Campaign windows |
| Active C2 beaconing | 7 days | Current state |
| Data exfiltration | 7–14 days | Recent activity, high data volume |

> Defender retention is typically capped at 30 days. Sentinel allows longer lookbacks via the same `Device*` tables ingested through the M365 Defender connector — when 30 days is insufficient, write a Sentinel-side query against the same logical schema.

---

## 10. The opentide `configurations.microsoft_defender` block

`configurations.microsoft_defender` is a Microsoft Defender XDR custom detection rule, deployed through the Microsoft Graph **beta** custom detection API, `https://graph.microsoft.com/beta/security/rules/detectionRules`. The schema is `platform::microsoft_defender::1.0`. Resolve the exact structure from the engine (`opentide://schemas/rule`, `opentide://templates/rule`, or `.opentide/templates/`), not from this section; it explains what each key does and how deploy sends it.

Shared keys (`enabled`, `name`, `schema`, `status`, `tenants`, `flags`, `contributors`) follow `opentide-rule`. The block takes no `rule_id`, `rule_id_bundle` or `rule_id::<tenant>` (`external_id_in_rule`), and any unknown key, at any level, fails validation; `deploy` refuses a block whose shape `validate` refuses (an unknown key, a missing `schedule`, a wrong type) with `compile_failed`, naming the key.

### Keys

| Key | Required | Sent as | Notes |
|---|---|---|---|
| `query` | yes | `queryCondition.queryText` | KQL, compiled with the tenant's matching `exclusions` |
| `schedule` | yes (`frequency`) | `schedule` | How often the rule runs, and how far back each run reads |
| `alert` | no | `detectionAction.alertTemplate` | Every field has a deploy-time default |
| `entities` | no | `alertTemplate.entityMappings` | Result columns mapped to the alert's entities |
| `actions` | no | `detectionAction.automatedActions` | Automated actions on the entities a detection finds |
| `scope` | no | `detectionAction.organizationalScope` | `device_groups`; omitted, every device |
| `incident` | no | `detectionAction.incidentConfiguration` | **Beta-only.** Incident correlation |
| `exclusions` | no | appended to `queryText` | Per-tenant KQL fragments, the Sentinel exclusion shape |

`displayName` is the block `name`, else the rule `name`; `description` is the rule `description`; `status` follows the deployment status (below). A key left unset is never sent as `null`. The create leaves it out. An update cannot, because Graph's update keeps whatever the request leaves out, so it sends each key the block can set back to its default or empty: `alert.grouping` as `alertPerEvent`, `incident` as `isExcludedFromIncidentCorrelation: false`, `alert.custom_details` as `{}`, `scope.device_groups` as `[]` (every device), each entity kind and automated action as `[]`, and `schedule.lookback` as the lookback Defender fixes for the frequency (below). Removing one of these keys from a rule therefore resets it on the tenant at the next deploy.

### `schedule`

| Key | Values | Sent as |
|---|---|---|
| `frequency` | `NRT`, `<n>H` or `<n>D` (`n` positive, no leading zero) | `NRT` → `PT0S`, `1H` → `PT1H`, `1D` → `P1D` |
| `lookback` | **Beta-only.** `<n>H` or `<n>D`, at most 30 days | ISO 8601 the same way; omitted, Defender derives it from the frequency |

`lookback` must not be shorter than `frequency` (`1D` counts as `24H`), cannot be set with `NRT`, and cannot be over 30 days (`30D` or `720H`; Graph creates a rule with `31D` and refuses it when the rule is enabled): each is `microsoft_defender_lookback`. opentide does not limit the frequency beyond its form. Defender's documented frequencies are `NRT`, `1H`, `3H`, `12H` and `24H`, and on Defender XDR data each has a lookback Defender fixes: 4 hours at `1H`, 12 at `3H`, 48 at `12H`, 30 days at `24H`. Graph also takes others (`2H`, `6H` and `2D` run as a custom period, and `1H` with a 7-day lookback is kept as sent), so no check reports them; prefer the documented ones unless the detection needs another.

On an update, an unset `lookback` is sent as that fixed lookback, so removing the key resets it, but only for a query that reads a Defender XDR table, at a documented frequency. For a query on Microsoft Sentinel data alone, at `NRT` or at another frequency nothing is sent: the tenant keeps the lookback it holds, and each deploy names it under `changed` until you set it in the block or clear it in the portal.

### `alert`

| Key | Default | Sent as | Notes |
|---|---|---|---|
| `title` | rule `name` | `alertTemplate.title` | At most three `{{Column}}` columns |
| `description` | rule `description` | `alertTemplate.description` | At most three `{{Column}}` columns |
| `severity` | `response.alert_severity`, else `Medium` | `alertTemplate.severity` | `Informational`, `Low`, `Medium`, `High` or `Critical`; sent lower-cased, `Critical` as `high` |
| `recommendation` | not sent | `alertTemplate.recommendedActions` | Free text for the analyst |
| `techniques` | the objective's techniques | `alertTemplate.tactics` | ATT&CK technique or sub-technique ids; empty list = unset |
| `custom_details` | none (an update sends `{}`) | `alertTemplate.customDetails` | Detail name → result column; at most 20 |
| `grouping` | `alert_per_event` (left out of a create; an update sends `alertPerEvent`) | `alertTemplate.eventGroupingKind` | **Beta-only.** `alert_per_event` (`alertPerEvent`) or `single_alert` (`singleAlert`) |

`single_alert` groups the events of one run into one alert; it does not merge alerts across runs.

**Techniques and tactics.** There is no `alert.tactics` key: deploy derives Graph's `tactics` from the technique ids, through the bundled `att&ck` vocabulary. The ids are `alert.techniques` when set and not empty, otherwise the rule's objective's; the two are never merged. Only Enterprise ids are kept: a Mobile, ICS or unknown id is left out with a `technique_not_enterprise_left_out` warning. Each id is sent under every tactic its stage maps to, grouped as parent technique with its sub-techniques. Stealth, Defense Impairment and the legacy Defense Evasion all become `DefenseEvasion`. With no technique left, `tactics` is not sent.

### `entities`

Each key is an entity kind holding a list of mappings; each mapping maps a field to a result column. A field is its Graph property without the `Column` suffix, in snake_case.

| Kind | Fields |
|---|---|
| `hosts` | `device_id`, `name`, `dns_domain`, `netbios_name`, `nt_domain` |
| `accounts` | `aad_user_id`, `sid`, `upn`, `upn_suffix`, `name`, `nt_domain`, `dns_domain` |
| `mailboxes` | `primary_address` |
| `files` | `name`, `sha1`, `sha256` |
| `processes` | `sha1`, `sha256` |
| `ips` | `address`, `scope` |
| `urls` | `address` |
| `dns` | `domain_name`, `host_ip_address`, `server_ip` |
| `registry_values` | `key`, `value_name` |
| `mail_messages` | `network_message_id`, `recipient`, `sender`, `subject` |
| `mail_clusters` | `query`, `source` |
| `cloud_applications` | `app_id`, `name` |
| `oauth_applications` | `oauth_app_id` |
| `security_groups` | `object_id`, `sid`, `distinguished_name` |
| `azure_resources` | `resource_id` |
| `amazon_resources` | `amazon_resource_id` |
| `google_cloud_resources` | `full_resource_name` |

Defender for Endpoint tables yield hosts, accounts, files, processes, ips, urls and registry values; the other kinds come from the Office 365, Identity and Cloud Apps tables. A mapping has at least one field. A block that maps no entity gets the advisory `microsoft_defender_no_entities`: the alert cannot be triaged or acted on by entity, so map at least the device or account.

**Identifiers per kind.** A mapping sets one to four fields; beyond that, opentide enforces only what Graph is known to refuse, and warns where a device or user mapping has no strong identifier. No kind requires a particular field:

| Kind | Rule | Code |
|---|---|---|
| every kind | at most four fields (only `hosts`, with five, and `accounts`, with seven, can set more: split the mapping in two). Graph creates such a rule and refuses it when the rule is enabled: "Entity 'Machine' must be mapped with between 1 and 4 identifiers, but has 5." | `microsoft_defender_entity_identifier` (error) |
| `hosts` | set `device_id` (`DeviceId`) or `name` (`DeviceName`, `RemoteDeviceName`), or `netbios_name` with `nt_domain` or `dns_domain`; a domain or `netbios_name` alone is weak | `microsoft_defender_impacted_asset_identifier` (warning) |
| `accounts` | set `aad_user_id` (`AccountObjectId`), `sid` (`AccountSid`, `InitiatingProcessAccountSid`) or `upn` (`AccountUpn`, `InitiatingProcessAccountUpn`), or `name` with `nt_domain`, `dns_domain` or `upn_suffix`; `name` alone is weak | `microsoft_defender_impacted_asset_identifier` (warning) |
| every kind | at least one field | `microsoft_defender_entity_mapping` (error, when empty) |

Graph checks the mappings, the four-field limit included, when a rule is enabled (an enabled create included), not when it creates or updates a disabled one: a disabled rule with a bad mapping deploys and then fails on the deploy that enables it, so fix the error before then. A `registry_values` mapping with `value_name` alone is created and enabled (opentide 1.1 and 1.2 required `key`; 1.3.0 dropped that error). The warning's columns are those Defender's wizard maps to an impacted asset, and the combinations are Sentinel's strong identifiers; nothing says Graph refuses a mapping without them.

**Column names** (entity fields, action columns, `custom_details` values) are sent verbatim, in the case the query's output spells them (`DeviceId`). A blank one is `microsoft_defender_column`; one the query's output lacks is `microsoft_defender_column_not_in_output` when opentide can infer the output, and Defender's to refuse at deploy otherwise, so project every one of them.

### `actions`

Each key is an automated action holding a non-empty list of targets.

| Action | Target fields |
|---|---|
| `isolate_devices` | `device_id`, `isolation_type` (`full` or `selective`) |
| `collect_investigation_packages`, `run_antivirus_scans`, `initiate_investigations`, `restrict_app_executions` | `device_id` |
| `allow_files`, `block_files` | `sha1`, `sha256`, `device_groups` (omitted: every device group) |
| `stop_and_quarantine_files` | `device_id`, `sha1` |
| `disable_users`, `force_user_password_resets` | `account_sid` |
| `mark_users_as_compromised` | `account_object_id` |
| `soft_delete_emails`, `hard_delete_emails`, `move_emails_to_deleted_items`, `move_emails_to_inbox`, `move_emails_to_junk` | `network_message_id`, `recipient` |

Fields other than `isolation_type` and `device_groups` take a column name. A target has at least one field and only its action's fields (`microsoft_defender_action_target`).

### `scope` and `incident`

- `scope: {device_groups: [...]}` — a non-empty list of device group names. Omitted, the rule applies to every device. An empty list is rejected (`microsoft_defender_scope`).
- `incident: {exclude_from_correlation: true|false}` — **beta-only**. `true` opens a single-alert incident per alert; `false` (Defender's default, and what an update sends when `incident` is unset) lets Defender correlate it with related alerts.

### `exclusions`

The Sentinel exclusion shape: `query` (a KQL fragment appended after the base query; required, may be empty), `reason` (required, never sent), optional `tenant` (limits it to that tenant) and `let` (KQL `let` bindings). Use them for tenant-specific tuning; keep shared filters in `query`.

### Example

```yaml
configurations:
  microsoft_defender:
    schema: platform::microsoft_defender::1.0
    status: STAGING
    query: |
      DeviceProcessEvents
      | where FileName =~ "powershell.exe" and ProcessCommandLine has "-enc"
      | project Timestamp, DeviceId, ReportId, DeviceName, AccountSid, AccountName,
          AccountDomain, ProcessCommandLine
    schedule:
      frequency: 1H
      lookback: 4H  # beta-only
    alert:
      severity: High
      recommendation: Decode the command line and review the device timeline.
      techniques: [T1059.001]
      custom_details:
        CommandLine: ProcessCommandLine
      grouping: single_alert  # beta-only
    entities:
      hosts:
        - device_id: DeviceId
          name: DeviceName
      accounts:
        - sid: AccountSid
          name: AccountName
          nt_domain: AccountDomain
    actions:
      initiate_investigations:
        - device_id: DeviceId
    scope:
      device_groups: [Tier 0]
    incident:  # beta-only
      exclude_from_correlation: false
```

### Validation codes

| Code | Rejects |
|---|---|
| `microsoft_defender_schema` | `schema` other than `platform::microsoft_defender::1.0` |
| `microsoft_defender_frequency` | `schedule.frequency` not `NRT`, `<n>H` or `<n>D` |
| `microsoft_defender_lookback` | `schedule.lookback` malformed, set with `NRT`, shorter than `frequency`, or over 30 days |
| `microsoft_defender_severity` | `alert.severity` outside `Informational`…`Critical` |
| `microsoft_defender_grouping` | `alert.grouping` not `alert_per_event` or `single_alert` |
| `microsoft_defender_custom_details` | `alert.custom_details` not a map of non-blank names to strings |
| `microsoft_defender_custom_details_limit` | more than 20 custom details (Graph refuses a 21st), or names alone over 4 KB (Defender drops every detail from such an alert) |
| `microsoft_defender_placeholder_limit` | more than three distinct `{{Column}}` columns in the alert title or in the description (Graph refuses a fourth when it enables the rule) |
| `microsoft_defender_entity_kind` | an unknown kind under `entities` |
| `microsoft_defender_entity_mapping` | a kind that is not a list, an empty mapping, or a field not of its kind |
| `microsoft_defender_entity_identifier` | a mapping that sets more than four fields |
| `microsoft_defender_action_kind` | an unknown action under `actions` |
| `microsoft_defender_action_target` | an empty action list, an empty target, a field not of its action, or empty `device_groups` |
| `microsoft_defender_isolation_type` | `isolation_type` not `full` or `selective` |
| `microsoft_defender_column` | a blank column name |
| `microsoft_defender_column_not_in_output` | a column the block names (entity field, action column, custom detail, alert `{{Column}}`) that the query's inferred output lacks — case-sensitive, with a suggestion |
| `microsoft_defender_required_columns` | an output that lacks `Timestamp`, `DeviceId`, `ReportId` or another column a custom detection needs |
| `microsoft_defender_scope` | `scope` not a non-empty `device_groups` list |
| `microsoft_defender_incident` | `incident` not `{exclude_from_correlation: <boolean>}` |

`microsoft_defender_no_entities`, `microsoft_defender_impacted_asset_identifier` (a device or account mapping with no strong identifier) and `microsoft_defender_column_type` (an entity mapped from a `dynamic`, `datetime`, `bool` or `timespan` column) are warnings, and `microsoft_defender_unprojected_output` (the query returns columns the block does not use) a note: advisories, never rejections. `validate --strict` and `lint --strict` fail on every warning. `microsoft_defender_custom_details_limit`, `microsoft_defender_placeholder_limit`, the four-field limit and the 30-day lookback are errors since opentide 1.3.0 (the two limits were warnings in 1.2): Graph refuses each when it creates the rule or, for most, only when it first enables it, so a rule deployed disabled can pass and fail later. `microsoft_defender_column_not_in_output` and `microsoft_defender_required_columns` are errors too. The output checks run offline, in `validate`, `lint` and the editor, and report nothing when the engine cannot infer the query's output (an unknown table or function, `evaluate`, `bag_unpack`). Run `opentide explain <code>` for any of them.

### Deploy

The Defender rule id **is** `opentide-` followed by the rule's `metadata.uuid` (lowercase, canonical), e.g. `opentide-8f3c4a7e-…`: the create body's `id` and the `{id}` of every update and delete. Graph refuses a rule id that begins with a digit, so opentide 1.0.0, which sent the bare uuid, could not deploy most rules ([opentide#1886](https://github.com/opentidehq/opentide/issues/1886)). There is **no deployment state** for this platform — nothing is read from or written to `.opentide` state, and no Defender id is stored anywhere. Never change a deployed rule's `metadata.uuid`: Defender would see a new rule.

| Status strategy | Calls | Graph `status` |
|---|---|---|
| `PREVIEW`, `RELEASE`, `UNIVERSAL` | `GET {base}/opentide-<uuid>`; when the tenant already holds the rule as the deploy would write it, nothing is written (row `unchanged`); otherwise `PATCH {base}/opentide-<uuid>`. On `404` (to the `GET` or the `PATCH`), `POST {base}` with `id`; if that `POST` answers `409`, one more `PATCH` — never a second `POST`: it updates a rule created concurrently, and when it answers `404` too, another rule most likely holds the display name or alert title (`microsoft_defender_rule_conflict`) | `enabled` |
| `DISABLEMENT` | `GET`, then `PATCH {base}/opentide-<uuid>` with the update and the status unless the tenant already holds it so (`unchanged`); on `404` nothing is created (`microsoft_defender_rule_absent`, skipped) | `disabled` |
| `DELETION` | `DELETE {base}/opentide-<uuid>`; a `404` is skipped, `no rule opentide-<uuid> on the tenant` (a rule 1.0.0 deployed under the bare uuid may still run: delete it in the portal) | — |
| `INERT` | none | — |

- Deploy reads each rule by its id and never lists remote rules or matches display names. Any answer to the `GET` other than `200` or `404` (a `403`, a `5xx` after retries) fails the rule with `tenant_refused` and writes nothing.
- The comparison ignores the members Graph writes itself (`id`, `createdDateTime`, `lastRunDetails`, `contentProvenance`, …) and reads durations by their value (`P1D` is `PT24H`). When a deploy writes a rule the tenant held, the `microsoft_defender_rule_updated` event lists in `changed` the Graph paths that differed (`schedule.frequency, detectionAction.alertTemplate.entityMappings`): a change made in the portal shows there before the deploy replaces it. The row's `action` is `create`, `update` or `unchanged`.
- Defender sets `autoDisabled` on a rule that keeps failing; the next deploy with an active status sends `enabled` again.
- Any other non-2xx answer fails that rule on that tenant; deploy continues with the other tenants and rules and exits `1`.
- `--prune` retires a rule removed from the repository by `DELETE {base}/opentide-<uuid>`: only rules opentide deployed.
- `microsoft_defender_rule_conflict` (the row's `error` starts with the code): the create was refused (`409`), most likely because another rule has the same display name or alert title — usually one an earlier opentide release created (under the bare uuid in 1.0.0, or in 0.x), or one made by hand. Graph keeps a **disabled** rule's name and alert title reserved, and the alert title defaults to the name, so the fix is to **delete** that rule in the Defender portal (simplest), or rename **both** its name and its alert title; never just disable it or rename it. Deploy never touches rules under other ids, so the same applies when upgrading: delete the rules earlier releases created (or rename both their name and alert title) before the first deploy.
- `generate extract defender` writes one file per uuid: a bare-uuid rule beside its `opentide-<uuid>` copy is skipped (`defender_import_rule_skipped`).
- `opentide deploy --dry-run` shows the `PATCH` an update would send (`api_request`, and each tenant's under `bodies`). With the tenant's credentials set it also signs in and sends the `GET` for each rule it would create, update or disable (never a write), and each row says `create`, `update` or `disable` with the paths it would change, `unchanged`, or `absent` (`outcome` and `changed` in `--json`). A read that fails warns `microsoft_defender_rule_unread` and leaves that row as planned. Without credentials it makes no call.

Tenants live in `.opentide/configurations/platforms/microsoft_defender.toml`, with an Entra app registration's `tenant_id` and `client_id`, and either its `client_secret` (the default) or, with `auth = "oidc"`, workload identity federation and no stored secret: `oidc_request_url` with `oidc_request_token` (GitHub Actions; the job needs `permissions: id-token: write`), `federated_token`, or `federated_token_file`; the app registration then needs a federated credential with audience `api://AzureADTokenExchange`. Deploy and the credentialed dry run need `CustomDetection.ReadWrite.All`; live query checks and `opentide query` run through Graph advanced hunting, which needs `ThreatHunting.Read.All`.

### Query checks and hunting

- `opentide validate` checks the KQL offline with Defender's table catalogue: an unknown table is an error (`kql_unknown_table`) under `microsoft_defender`. Declare a custom table as a log source with `system = "microsoft_defender"`. It also checks the block against the columns the query returns (see Validation codes). KQL names are case-sensitive: an operator, function or table in the wrong case (`| WHERE`, `ToLower()`, `deviceprocessevents`) is an error (`kql_unknown_operator`, `kql_unknown_function`, `kql_table_misspelt`) naming the right spelling (see `kusto-query-language`).
- `opentide validate query --platform microsoft_defender --live` runs the compiled query for one row over the last minute against the tenant's advanced hunting, and fails a query whose output lacks the columns a custom detection needs. It creates no rule. A server error or a rate limit still there after the retries leaves the query unverified (`query_unverified`, exit `2`), not rejected: run it again.
- `opentide query --platform microsoft_defender` runs a hunt.

### Authoring notes

- The MDR `description` and `response.*` carry the narrative and severity; `alert.*` overrides them only for the Defender alert.
- Inline KQL still carries the header block, comment discipline and FP engineering above — except NRT, which takes no comments.
- Coordinate with `opentide-rule` for structural placement and `detection-engineering` for hunt-to-rule conversion discipline.

---

## Backtest

`opentide backtest` counts the alerts a `configurations.microsoft_defender` rule would have raised over a past window and holds it to the alert budget; read the `backtest` skill for when to run it and how to read a result. Fidelity **replayed** through Graph `runHuntingQuery`, and **estimated** when the read span is longer than Defender's 30 days of retention (a 24H rule's 30-day lookback is estimated, with the note `retention_limit`). One alert per result, or one per run for `single_alert`; the per-run cap and entity deduplication are unverified and left off. Rows are capped at 100,000 and a per-tenant query-time quota is metered so that the tenant's own hunting is not blocked (`quota_exhausted` is a lower bound).

Fidelity is `replayed` here; the platform's calibration on a real tenant is not yet done, so quote the count as a measurement with its fidelity and notes, never as exact. Check the installed engine with `opentide --json info --platform microsoft_defender` (`backtest.state`, `backtest.fidelity`).
