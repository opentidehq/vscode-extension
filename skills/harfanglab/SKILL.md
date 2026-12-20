---
name: harfanglab
description: HarfangLab orb / EDR detection engineering — Sigma rule authoring in opentide's validated YAML schema (selections array, modifiers, conditional field validation), RHQL hunt query language, YARA file/memory scanning (opentide structure with imports, meta.context, auto-routing), full logsource category catalogue (39 Windows, 12 Linux, 6 macOS), 21 Sigma modifiers, the offline Sigma condition and modifier checks (`harfanglab_sigma_condition`, `harfanglab_sigma_modifier`), maturity/confidence/action lifecycle, exclusion discipline, and SIEM ingestion patterns. Distilled from the opentide HarfangLab sub-schema and SigmaHQ (3132 rules). Use for harfanglab-keyed configurations in opentide detection rules.
---

# HarfangLab orb (EDR) — content authoring

This skill encodes operational context for content authoring against HarfangLab's EDR product (orb). HarfangLab is a French EDR vendor with strong Sigma support; rule authoring blends Sigma packs (vendor-curated and customer-authored) with the platform's native query language (RHQL — Realtime Hunting Query Language) for hunting.

---

## 1. Surface identification

| Surface | Purpose | Authoring expression |
|---|---|---|
| **Sigma rules** | Behavioural detection rule packs | Sigma YAML (HarfangLab tooling translates internally) |
| **Custom detection rules** | Customer-authored behavioural rules | Sigma YAML, optionally with RHQL extensions |
| **RHQL hunting** | Ad-hoc hunting queries | RHQL |
| **YARA rules** | File / memory pattern matching | Standard YARA |
| **Whitelists** | Exclusions for known-good behaviour | Path / hash / signer / process |
| **Threat Intel** | IOC ingestion | STIX / CSV / API |

The primary detection-authoring surface is **Sigma**. HarfangLab's posture leans heavily on the open Sigma standard, which is a significant differentiator from most other EDR vendors.

---

## 2. Sigma rules — CoreTide schema format

HarfangLab consumes Sigma-based detection rules. In opentide, these are authored using the **CoreTide HarfangLab sub-schema** — an improved, fully validated YAML format that deviates from standard Sigma in key ways.

### CoreTide vs standard Sigma — key differences

| Aspect | Standard Sigma | CoreTide HarfangLab schema |
|---|---|---|
| Detection block | Named YAML maps (`detection: selection: ...`) | `selections` array of `{name, field, modifiers, value}` objects |
| Field validation | None — any string accepted | **Conditional enums** — fields validated per product+category |
| Modifiers | Pipe syntax (`Image\|endswith`) | `modifiers` array on each selection object |
| Maturity | `status` (experimental/test/stable) | `maturity` (Experimental/Testing/Stable) + `confidence` (Weak/Moderate/Strong) |
| Action | `level` (informational/low/medium/high/critical) | `action` (Alert / Alert & Block / Alert, Block & Quarantine) |
| Schema version | None | `schema: platform::harfanglab::1.0` |

### CoreTide Sigma rule structure

```yaml
harfanglab:
  schema: platform::harfanglab::1.0
  status: PRODUCTION
  maturity: Stable
  confidence: Strong
  action: Alert
  tags:
    - attack.execution
    - attack.t1059.001

  sigma:
    logsource:
      product: windows
      category: process_creation
    selections:
      - name: ProcessMatch
        field: Image
        modifiers:
          - endswith
        value:
          - '\powershell.exe'
          - '\pwsh.exe'
      - name: CommandLineMatch
        field: CommandLine
        modifiers:
          - contains
        value:
          - '-EncodedCommand'
          - '-enc '
      - name: FilterLegitimate
        field: ParentImage
        modifiers:
          - endswith
        value:
          - '\ccmexec.exe'
    condition: (ProcessMatch and CommandLineMatch) and not FilterLegitimate
    false_positives:
      - Legitimate enterprise software-deployment tooling
```

### Maturity / confidence / action lifecycle

| Field | Values | Maps to |
|---|---|---|
| `maturity` | Experimental → Testing → Stable | HarfangLab `hl_status` |
| `confidence` | Weak → Moderate → Strong | HarfangLab `rule_confidence_override` |
| `action` | Alert / Alert & Block / Alert, Block & Quarantine | HarfangLab `global_state` |

**Rule**: New rules start at `maturity: Experimental`, `confidence: Weak`, `action: Alert`. Promote only after production validation.

### Modifier catalogue (21 modifiers)

| Modifier | Purpose | Example |
|---|---|---|
| `contains` | Substring match | `CommandLine` contains `-enc` |
| `startswith` | Prefix match | `Image` starts with `C:\Windows\` |
| `endswith` | Suffix match | `Image` ends with `\powershell.exe` |
| `re` | Regular expression | `CommandLine` matches regex pattern |
| `cased` | Case-sensitive (default is case-insensitive) | Exact case match |
| `all` | All values must match (AND instead of default OR) | All strings present |
| `cidr` | CIDR IP range match | `DestinationIp` in `10.0.0.0/8` |
| `base64` | Base64-encode value before matching | Detect encoded strings |
| `base64offset` | Base64 with all 3 offset variants | Catch any alignment |
| `wide` | UTF-16LE encoding (alias for `utf16le`) | Wide string matching |
| `utf16` / `utf16le` / `utf16be` | Unicode encoding variants | Encoded string detection |
| `windash` | Windows dash variants (`-`, `/`, `–`, `—`, `―`) | Catch all dash styles |
| `exists` | Check field existence (value: true/false) | Field presence check |
| `fieldref` | Reference another field's value | Cross-field comparison |
| `expand` | Expand placeholder values | Pipeline integration |
| `gt` / `gte` / `lt` / `lte` | Numeric comparisons | Threshold detection |

### What `opentide validate` checks in a Sigma block

Two checks read the block without a Sigma engine, so they run offline, with no tenant. The modifier check reads the block as written; the condition check runs once the block's own fields have validated, so fix any other schema error in the block first. opentide 1.2.0 added both; 1.1.0 and earlier do not report either, and `opentide explain harfanglab_sigma_condition` finds its page only on a release that has them.

| Code | Severity | Where | Reported by | Meaning |
|---|---|---|---|---|
| `harfanglab_sigma_condition` | **error** | `configurations.harfanglab.sigma.condition` | `opentide validate` (its `schema` check) and the editor; not `lint` | The `condition` names a selection `sigma.selections` does not define, or a `1 of` / `all of` / `any of` pattern matches no selection. HarfangLab refuses such a rule at deploy |
| `harfanglab_sigma_modifier` | **warning** | `configurations.harfanglab.sigma.selections.<N>.modifiers.<M>` | `opentide lint` (its `queries` check) and `opentide validate` | A `modifiers` entry is not in the Sigma specification's list. `validate` does not fail on it; `--strict` does |

**How to write a block that passes both**

- Give every selection a `name`, and write each name in `condition` exactly as it is spelled there. Names are **case-sensitive**: `ProcessMatch` is not `processmatch`.
- A `1 of`, `all of` or `any of` pattern (`1 of selection_*`, `all of filter_?`) takes `*` and `?` and must match the `name` of at least one selection. `1 of them`, `all of them` and `any of them` need at least one selection.
- `and`, `or`, `not` and parentheses are always read. Text after an aggregation's `|` (`selection | count() by Image > 5`) is not read, so nothing there is reported.
- Write each modifier as its own entry of the `modifiers` array, lowercase, as in the catalogue above. A chained entry such as `contains|all` is read as two modifiers and passes the check; two entries (`contains`, `all`) is the form opentide's own fixtures use.

**`harfanglab_sigma_condition` (error)**

The message names the selection (`the condition names the selection "filter", which sigma.selections does not define`), adds `did you mean "<name>"?` when a defined selection is close, and lists what is defined. A pattern says `the condition's pattern "filter_*" matches no selection of sigma.selections`. At most the first 20 problems of one condition are reported, each once.

```yaml
      selections:
        - name: selection
          field: Image
          modifiers: [endswith]
          value: '\cmd.exe'
      condition: selection and not filter   # no selection named filter: error
```

Fix it by defining the selection under `sigma.selections` with that `name`, or by correcting the name in `condition`. Often it is a typo: read the `did you mean` hint first; otherwise a selection was renamed without updating `condition`. Then run `opentide validate` again.

**`harfanglab_sigma_modifier` (warning)**

The message names the modifier and the field (`the modifier "contians" on field "CommandLine" is not one the Sigma specification defines; did you mean "contains"?; HarfangLab may refuse the rule`).

```yaml
        - name: selection
          field: CommandLine
          modifiers:
            - contians   # not a modifier: warning
          value: mimikatz
```

A misspelt modifier is not a modifier at all: it deploys as part of the field name (`CommandLine|contians`), so the selection does not test what you meant. Fix it by writing the specification's modifier (`contains`), then run `opentide lint --check queries` again.

It is a warning because no HarfangLab document lists the modifiers it takes: a modifier outside the specification may still be one HarfangLab accepts, so do not treat the warning as proof of a typo for a modifier you chose on purpose. The list opentide checks against is the Sigma specification's: `all`, `base64`, `base64offset`, `cased`, `cidr`, `contains`, `endswith`, `exists`, `expand`, `fieldref`, `gt`, `gte`, `lt`, `lte`, `neq`, `re` with its flags `i`, `m` and `s`, `startswith`, `utf16`, `utf16be`, `utf16le`, `wide`, `windash`, and the time parts `minute`, `hour`, `day`, `week`, `month`, `year`. It is wider than the catalogue above: `neq`, the `re` flags (`i`, `m`, `s`, as in `[re, i]`) and the time parts also pass the check without a warning.

Run `opentide explain harfanglab_sigma_condition` or `opentide explain harfanglab_sigma_modifier` for the full page of either.

### Logsource category catalogue

Fields available for each selection depend on the `product` + `category` combination. The schema validates this — invalid fields are rejected.

**Windows** (39 categories):

| Category group | Categories |
|---|---|
| **Process** | `process_creation`, `process_access`, `process_duplicate_handle`, `process_tampered` |
| **Network** | `network_connection`, `network_dpi`, `network_close` |
| **File** | `file_create`, `file_read`, `file_write`, `file_rename`, `file_remove`, `file_shadowcopy`, `file_download` |
| **Registry** | `registry_event` |
| **Driver/Module** | `driver_load`, `library_event` |
| **Injection** | `remote_thread`, `injected_thread`, `raw_device_access`, `etwti_ntallocatevirtualmemory` |
| **Named pipes** | `named_pipe_creation`, `named_pipe_connection` |
| **PowerShell** | `powershell_event` |
| **AMSI** | `amsi_scan` |
| **Auth** | `login_event`, `logout_event` |
| **DNS** | `dns_query` |
| **URL** | `url_request` |
| **Account** | `user`, `group` |
| **System** | `service`, `scheduled_task`, `eventlog` |
| **Win32k** | `win32k_getasynckeystate`, `win32k_registerrawinputdevices`, `win32k_setwindowshookex` |

**Linux** (12 categories): `process_creation`, `process_ptrace`, `bpf_event`, `library_event`, `filesystem_event`, `network_connection`, `network_listen`, `network_rawsocket`, `login_event`, `logout_event`, `url_request`, `dns_query`

**macOS** (6 categories): `process_creation`, `library_event`, `filesystem_event`, `network_connection`, `login_event`, `logout_event`

### Sigma → CoreTide translation guide

When converting a standard SigmaHQ rule to CoreTide format:

1. **`logsource`** → keep `product` and `category`, drop `service` (not used in CoreTide schema)
2. **`detection` blocks** → convert each named block to a `selections` array item with `name`, `field`, `modifiers`, `value`
3. **Pipe modifiers** (`Image|endswith`) → split into `field: Image` + `modifiers: [endswith]`
4. **Multiple fields in one block** → create separate selection items per field
5. **`condition`** → keep the boolean expression, reference selection `name` values
6. **`level`** → map to `action` (informational/low → Alert, medium/high → Alert & Block, critical → Alert, Block & Quarantine)
7. **`status`** → map to `maturity` (experimental → Experimental, test → Testing, stable → Stable)
8. **`falsepositives`** → `false_positives` array
9. **`tags`** → keep ATT&CK format (`attack.t1059.001`), validated by regex pattern

---

## 3. RHQL — Realtime Hunting Query Language

RHQL is HarfangLab's native query DSL for hunting. Field-comparison + boolean composition, with pipeline operators reminiscent of SPL/KQL hybrids.

### Idiomatic patterns

```
process.image.path matches ".*\\powershell\\.exe$"
    and process.command_line contains "-EncodedCommand"
| group by host.name
```

| RHQL construct | Notes |
|---|---|
| `field == value` | Equality |
| `field matches "<regex>"` | Regex |
| `field contains "value"` | Substring |
| `field in ["a", "b"]` | Multi-value |
| `and`, `or`, `not` | Boolean (parenthesise mixes) |
| `| group by`, `| count`, `| sort` | Pipeline aggregation |

Confirm exact syntax against vendor documentation before authoring — RHQL evolves between versions.

### Worked RHQL patterns

**Encoded PowerShell execution:**
```
process.image.path matches ".*\\\\powershell\\.exe$"
    and process.command_line contains "-EncodedCommand"
    and not process.parent.image.path matches ".*\\\\ccmexec\\.exe$"
| group by host.name, process.user
```

**LSASS access (credential dumping):**
```
process.target.image.path matches ".*\\\\lsass\\.exe$"
    and process.access.granted_access contains "0x1010"
    and not process.image.path matches ".*\\\\(MsMpEng|csrss|svchost)\\.exe$"
```

**Suspicious service creation:**
```
event.type == "service_creation"
    and (service.image_path contains "cmd.exe"
        or service.image_path contains "powershell.exe")
| group by host.name, service.name
```

**DNS to suspicious TLD:**
```
dns.query matches ".*\\.(top|xyz|tk|ml|ga|cf|buzz)$"
    and not dns.query in ["known-good.xyz"]
| group by host.name, dns.query
| count
| sort -count
```

---

## 4. YARA — CoreTide schema format

HarfangLab supports YARA rules for file and memory scanning. In CoreTide, YARA rules use a structured YAML format (mutually exclusive with Sigma — a rule is either Sigma OR YARA).

### CoreTide YARA rule structure

```yaml
harfanglab:
  schema: platform::harfanglab::1.0
  status: PRODUCTION
  maturity: Stable
  confidence: Strong
  action: Alert
  tags:
    - attack.execution
    - attack.t1059.001

  yara:
    imports:
      - pe
      - math
    meta:
      context:
        - file
        - memory
      os: Windows
      arch:
        - x64
      score: High
    strings: |
      $mz = "MZ"
      $suspicious_api = "VirtualAlloc" ascii wide
      $shellcode_pattern = { 48 83 EC 28 48 8B 05 }
    condition: |
      $mz at 0 and ($suspicious_api or $shellcode_pattern) and
      math.entropy(0, filesize) > 7.0
```

This is the decomposed form, which deploy assembles into one YARA rule. The alternative is `yara.signature`, a whole YARA text (imports, one or more rules) sent verbatim; a block uses one form, never both (`harfanglab_yara_form`).

### YARA imports (available modules)

| Module | Purpose | Key functions |
|---|---|---|
| `pe` | Windows PE analysis | `pe.machine`, `pe.imports()`, `pe.exports()`, `pe.entry_point`, `pe.rich_signature`, `pe.number_of_sections` |
| `dotnet` | .NET assembly analysis | `dotnet.is_dotnet`, `dotnet.module_name`, `dotnet.number_of_streams` |
| `elf` | Linux ELF analysis | `elf.type`, `elf.machine`, `elf.entry_point` (⚠️ performance impact) |
| `hash` | Cryptographic hashing | `hash.md5()`, `hash.sha256()`, `hash.crc32()` |
| `math` | Mathematical functions | `math.entropy()`, `math.mean()`, `math.serial_correlation()` |
| `time` | Timestamp comparison | `time.now()` |
| `string` | String manipulation | `string.to_int()`, `string.length()` |
| `macho` | macOS Mach-O analysis | `macho.file_type`, `macho.has_entitlement()` |

opentide checks the signature offline as YARA-X 1.x compiles it, under the engine's HarfangLab profile: what YARA-X refuses is an error, and so is syntax only YARA-X has (`with`, digit separators, `.len()`, the 64-bit and float readers such as `uint64`, `(?` regexp groups; `yara_x_only_syntax`) until HarfangLab is confirmed to take it.

- **Known modules** are YARA-X's default modules less `vt`: `console`, `crx`, `cuckoo`, `dex`, `dotnet`, `elf`, `hash`, `lnk`, `macho`, `math`, `pe`, `string`, `time`, `zip`. `import "magic"` (not a YARA-X default) and `import "vt"` (VirusTotal's own scan metadata) are `yara_unknown_module` errors; in `imports`, an unknown module is `harfanglab_yara_import`.
- **Confirmed on HarfangLab** are `pe`, `elf`, `math`, `hash`, `time`. Any other known module — `dotnet`, `string` and `macho` above, `crx` and `zip` too — is the warning `yara_module_unconfirmed` (`opentide lint`).
- **Module booleans** (`pe.is_dll()`, `dotnet.is_dotnet`, `lnk.is_lnk`) are tested alone or with `not`. `== 1` is a warning; an ordering (`> 0`), `!=` or arithmetic on one is a `yara_type` error.

### Scan context and auto-routing

| `meta.context` | Description | Auto-routing |
|---|---|---|
| `process` | Scan process memory and executable images | — |
| `thread` | Scan thread context and memory regions | — |
| `memory` | Scan raw memory regions and buffers | — |
| `file` | Scan files on disk | Auto-routes: `file.pe` (Windows), `file.macho` (macOS), `file.elf` (Linux) |

### YARA authoring discipline

- **`meta.context`** must be set — determines where the rule scans.
- **`meta.os`** must be set — determines file context routing.
- **Anchor strings** with `at` / `in` where possible to reduce scan scope.
- **Avoid pure-string YARA** against high-volume telemetry — performance cost is real.
- **Use modules** (`pe`, `math`) for structural checks rather than brute-force string matching.
- **`imports`** must list every module referenced in `condition`.
- **The YARA rule's name comes from the detection rule's `name`.** Deploy lowercases it and turns every character but an ASCII letter, digit or `_` into `_` (`rule_` before a leading digit). A name with a non-ASCII character (`é`), one over 128 characters, or one that derives a YARA keyword fails `opentide validate` (`harfanglab_yara_rule_name`): write the name in ASCII. Two enabled rules whose names differ only in case or punctuation (`a b`, `a-b`) derive one YARA name, which YARA refuses twice: `validate`, `deploy --dry-run` and `deploy` fail both with `compile_failed` until one is renamed. A whole-text `signature` carries its own rule names and is not counted.
- **`score`** auto-derives from `alert_severity` but can be overridden (Informational=10, Low=30, Medium=50, High=70, Critical=90).

---

## 5. Whitelists / exclusions

| Type | Scope |
|---|---|
| Path | Directory / executable allow |
| Hash | SHA256 allow |
| Signer | Certificate-based trust |
| Process | Allow specific executable interactions |
| Network | IP / domain / subnet allow |

Same discipline as other EDR platforms: tightest scope, audit metadata (ticket, owner, expiry), quarterly review.

Document **expected whitelist patterns** in the Sigma rule's `falsepositives` block so SOC engineers can manage allow-lists without retuning rules.

---

## 6. Sensor capability boundaries

| Capability | Windows | macOS | Linux |
|---|---|---|---|
| Process / file / network telemetry | Full | Full | Full |
| Registry | Full | n/a | n/a |
| DNS | Full | Full | Per kernel module |
| Memory protection | Full | Limited | Limited |
| YARA file / memory scanning | Full | Full | Full |
| Driver-level visibility | Full (Windows kernel) | n/a | n/a |

Document gaps in MDR `description` rather than assuming parity. Linux endpoint coverage depends on kernel module / eBPF availability.

---

## 7. SIEM ingestion patterns

> Table/index names are SIEM-specific. Consult your SIEM's HarfangLab integration documentation for exact configurations.

| HFL source | Telemetry type | Ingestion method | Notes |
|---|---|---|---|
| Alerts / Threats | Detection alerts (Sigma, YARA, vendor rules) | Syslog CEF / API polling | Primary alert source |
| Telemetry events | Process, file, network, registry, DNS events | API export or Syslog | Requires appropriate telemetry policy |
| Audit logs | Admin actions, policy changes | API polling | Always available |
| Threat Intelligence | IOC matches | STIX/TAXII feed or API | Requires TI configuration |

### Syslog / CEF forwarding

HarfangLab supports Syslog forwarding in CEF format for alerts. Configure in Administration → Integrations → Syslog.

### API-based ingestion

For richer data (full telemetry events, alert context), use the HarfangLab API. The `/api/data/alert/alert/Alert/` and `/api/data/telemetry/` endpoints provide structured JSON.

---

## 8. Entity identifier alignment

| Concept | HarfangLab | Microsoft Defender | CrowdStrike | SentinelOne |
|---|---|---|---|---|
| Host | `host.name`, `agent.id` | `DeviceId`, `DeviceName` | `aid`, `ComputerName` | `agent.uuid`, `endpoint.name` |
| User | `user.name` | `AccountName`, `AccountUpn` | `UserName` | `user.name` |
| Process | `process.id` (with `process.start_time` for stability) | `ProcessUniqueId` | `ContextProcessId_decimal` | `process.storyline.id` |
| Hash | `process.image.hash.sha256` | `SHA256` | `SHA256HashData` | `tgt.process.image.sha256` |

Cross-platform correlation at the SOAR / SIEM layer.

---

## 9. Mapping into opentide MDR

When HarfangLab content lives in `configurations.harfanglab`:

- **Identify the surface** (Sigma rule / RHQL hunt / YARA / Whitelist).
- **Sigma YAML** carried inline; logsource accuracy verified.
- **MITRE mapping** in `tags` + MDR `description`.
- **Sensor / OS coverage** declared.
- **Expected whitelist patterns** documented in `falsepositives`.
- Coordinate with `opentide-rule` for placement and `detection-engineering` for lifecycle.

### Tenants and deploy

- **One tenant takes both kinds.** The rule block's own key picks the endpoint: a `sigma` block goes to HarfangLab's Sigma rules, a `yara` block to its YARA files, for a create, an update and a delete. A block is one kind, never both (`harfanglab_rule_kind`).
- **The tenant has no `type`.** Do not write `type` under a HarfangLab tenant's `[tenants.setup]`. `opentide validate` refuses a leftover one at its key, and `deploy`, `query` and the SDKs fail the tenant for it.
- **One tenant per manager.** Two tenants on one manager would each deploy every rule, so each YARA file would be posted twice.
- **Changing kind leaves the old rule behind.** A rule whose block moves from `sigma` to `yara` leaves its Sigma rule on the tenant: delete it there.
- **Deploy reads the block as `validate` does.** A block `validate` refuses (an unknown key, a Sigma selection without `name`, a missing `condition` or `yara.meta.context`, an `arch` written as one string) fails the rule in `deploy` and `deploy --dry-run` with `compile_failed`, naming the key. Run `opentide validate` first.
- **SDK deploys name the kind.** `Connection.deploy` takes `{"kind": "Sigma" | "YARA", "rule": <compiled rule>}`, and `{"kind": ...}` alone for a delete.
- **No live validation.** YARA is checked offline (§4); Sigma is not checked on the tenant (`--live` reports `supported: false`). A Sigma block's `condition` and `modifiers` are checked offline (§2): `opentide validate` fails an undefined selection (`harfanglab_sigma_condition`) before deploy.

> **Upgrade note (opentide 1.0, platform-harfanglab 1.6).** `[tenants.setup] type` is removed. Delete the key from every HarfangLab tenant. If a manager had two tenants, one for Sigma and one for YARA, keep one of them.

---

## 10. Quality checklist

- [ ] Surface identified (Sigma / RHQL / YARA / Whitelist).
- [ ] CoreTide schema version set (`schema: platform::harfanglab::1.0`).
- [ ] `maturity` / `confidence` / `action` lifecycle fields set deliberately.
- [ ] Sigma `logsource.product` + `logsource.category` valid for the target platform.
- [ ] Sigma `selections` use the CoreTide array format (`name`, `field`, `modifiers`, `value`).
- [ ] Sigma `field` values validated against the category's allowed field enum.
- [ ] Sigma `modifiers` chosen deliberately — avoid loose `contains` on high-volume fields.
- [ ] Sigma `condition` references selection `name` values correctly: same spelling and case, every `1 of` / `all of` pattern matching a selection (`opentide validate` clean of `harfanglab_sigma_condition`).
- [ ] Sigma `modifiers` each a lowercase Sigma modifier, none misspelt (`opentide lint` clean of `harfanglab_sigma_modifier`).
- [ ] `false_positives` populated with known FP scenarios.
- [ ] `tags` include ATT&CK technique IDs in Sigma format (`attack.t1059.001`).
- [ ] YARA `meta.context` and `meta.os` set — determines scan scope and routing.
- [ ] YARA `imports` lists every module referenced in `condition`.
- [ ] YARA strings anchored where possible (`at`, `in`) for performance.
- [ ] Sensor / OS coverage declared in MDR description.
- [ ] Whitelists carry audit metadata (ticket, owner, expiry).
- [ ] SIEM ingestion method documented (Syslog CEF / API).
- [ ] No `type` under the HarfangLab tenant's `[tenants.setup]`; one tenant per manager.

---

## Backtest

`opentide backtest` has **no backtest** for `configurations.harfanglab`: its rules are `unsupported` (level `info`), never a count and never "within budget". Sigma and YARA rules run on the agent; there is no queryable history of what they match. Do not estimate or promise an alert rate for these rules; say the rule was not measured. Read the `backtest` skill for how an `unsupported` result differs from `unreachable`. Check the installed engine with `opentide --json info --platform harfanglab` (`backtest.state`).
