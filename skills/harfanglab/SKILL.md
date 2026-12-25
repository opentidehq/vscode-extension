---
name: harfanglab
license: EUPL-1.2
description: HarfangLab orb / EDR detection engineering — Sigma rule authoring in opentide's validated YAML schema (selections array with OR groups, modifiers, log source categories and services), Sigma checked offline by opentide 1.5.0 against what a HarfangLab 6.3.25 tenant accepts (3 products, 93 product and category pairs, 8 event log services, 16 modifiers, the sigma_* codes, validate query --platform harfanglab), RHQL hunt query language, YARA file/memory scanning (opentide structure with imports, meta.context, auto-routing), a source id per rule kind, maturity/confidence/action lifecycle, exclusion discipline, and SIEM ingestion patterns. Distilled from the opentide HarfangLab spec, the Sigma specification 2.1.0 and SigmaHQ. Use for harfanglab-keyed configurations in opentide detection rules.
---

# HarfangLab orb (EDR) — content authoring

This skill encodes operational context for content authoring against HarfangLab's EDR product (orb). HarfangLab is a French EDR vendor with strong Sigma support; rule authoring blends Sigma packs (vendor-curated and customer-authored) with the platform's native query language (RHQL — Realtime Hunting Query Language) for hunting.

---

## 1. Surface identification

| Surface | Purpose | Authoring expression |
|---|---|---|
| **Sigma rules** | Behavioural detection rule packs | Sigma YAML (HarfangLab tooling translates internally); in opentide, the `sigma` block, checked offline against HarfangLab's catalogue (§2) |
| **Custom detection rules** | Customer-authored behavioural rules | Sigma YAML, optionally with RHQL extensions |
| **RHQL hunting** | Ad-hoc hunting queries | RHQL |
| **YARA rules** | File / memory pattern matching | YARA 4.x (libyara) on the agents, checked offline by opentide (§4) |
| **Whitelists** | Exclusions for known-good behaviour | Path / hash / signer / process |
| **Threat Intel** | IOC ingestion | STIX / CSV / API |

The primary detection-authoring surface is **Sigma**. HarfangLab's posture leans heavily on the open Sigma standard, which is a significant differentiator from most other EDR vendors.

---

## 2. Sigma rules — CoreTide schema format

HarfangLab consumes Sigma-based detection rules. In opentide, these are authored using the **CoreTide HarfangLab sub-schema** — an improved, fully validated YAML format that deviates from standard Sigma in key ways.

### CoreTide vs standard Sigma — key differences

| Aspect | Standard Sigma | CoreTide HarfangLab schema |
|---|---|---|
| Detection block | Named YAML maps (`detection: selection: ...`) | `selections` array of `{name, group, field, modifiers, value}` objects |
| Field validation | None — any string accepted | Fields checked per product and category, or per event log service |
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

HarfangLab blocks or quarantines only with a stable rule: a blocking `action` without `maturity: Stable` only alerts (the advisory `harfanglab_block_not_stable`). Set `confidence` and `response.alert_severity` in the rule, never in the console: a deploy clears a console override of a value the rule does not set.

### Modifier catalogue (16 modifiers)

| Modifier | Purpose | Example |
|---|---|---|
| `contains` | Substring match | `CommandLine` contains `-enc` |
| `startswith` | Prefix match | `Image` starts with `C:\Windows\` |
| `endswith` | Suffix match | `Image` ends with `\powershell.exe` |
| `re` | Regular expression (Rust `regex` syntax; no look-around or back-reference; write `(?i)` for no case) | `CommandLine` matches regex pattern |
| `all` | All values must match (AND instead of default OR) | All strings present |
| `cidr` | CIDR IP range match | `DestinationIp` in `10.0.0.0/8` |
| `base64` | Base64-encode value before matching | Detect encoded strings |
| `base64offset` | Base64 with all 3 offset variants | Catch any alignment |
| `utf16le` / `utf16be` | Unicode encoding variants, before `base64` or `base64offset` | Encoded string detection |
| `fieldref` | Reference another field's value | Cross-field comparison |
| `gt` / `gte` / `lt` / `lte` | Numeric comparisons, with an unquoted integer | Threshold detection |
| `version` | HarfangLab's own: compares versions, only beside `gt`, `gte`, `lt` or `lte`, with a quoted version | `AgentVersion` with `[gte, version]` and `'3.2.1'` |

The list is closed. **HarfangLab's documentation also lists `exists`, `cased`, `windash`, `wide`, `utf16` and `expand`, and a 6.3.25 tenant refuses all six.** Those, `neq`, the regex flags `i`, `m`, `s` and the time parts are the error `sigma_modifier_unsupported`. Write instead:

| Instead of | Write |
|---|---|
| `neq` | A `filter` selection and `not` in `condition` |
| `exists: false` | `value: null` (matches a field that is empty or absent); for `exists: true`, that selection under `not` |
| `[re, i]` | `(?i)` at the start of the `re` value |
| `wide`, `utf16` | `utf16le` or `utf16be` |
| `windash` | A list with each dash form (`' -enc'`, `' /enc'`) |

### Sigma is checked offline (opentide 1.5.0)

`opentide validate` assembles the `sigma` block into the Sigma document deploy sends and checks it against what a HarfangLab 6.3.25 tenant was recorded accepting. It needs no tenant. What the tenant refuses is an **error** and fails `validate`; what is only not known to be accepted is a **warning**, which `opentide lint` reports. Every code, its severity, its field and its fix are in [`references/Sigma-Checks.md`](references/Sigma-Checks.md): read it when a run reports a `sigma_*` code.

```bash
opentide validate query --platform harfanglab                  # the repository's HarfangLab rules: errors
opentide lint --check queries --file objects/rules/<rule>.yaml # the warnings and hints on one rule
opentide validate query --platform harfanglab --file x.sigma   # a Sigma file (also .yml / .yaml) under HarfangLab's dialect
opentide explain sigma_unknown_field                           # one code
```

**How to write a block that passes**

- Set `product` and a `category` of that product, or on Windows a `service`, then take every `field` from that log source. The fields of one category are not those of its neighbour, and names are case-sensitive (`Imphash`, not `imphash`).
- Give every selection a `name`, and write it in `condition` exactly as spelt there. `1 of`, `all of` and `any of` take a `*` pattern or `them`.
- **Entries with one `name` are one AND map.** For an OR of field groups under one name, give each entry a `group`: the entries of one group must all match, and one matching group is enough. Under one name, either every entry has a `group` or none does (`harfanglab_sigma_group_mixed`).
- The same `field` with the same `modifiers` twice under one `name` and `group` is `sigma_duplicate_key`: put the values in one list.
- `value` takes a string, a number, a boolean, `null`, or a list of strings, numbers and `null`. A list is an OR, or an AND with `all`.
- Write each modifier as its own lower-case entry of `modifiers`.
- Keep the rule's `name` to 100 characters (`harfanglab_sigma_name`).

```yaml
      sigma:
        logsource:
          product: windows
          service: security
        selections:
          - name: logon
            field: EventID
            value: [4624, 4625]
          - name: account
            group: machine
            field: event_data.TargetUserName
            modifiers: [endswith]
            value: '$'
          - name: account
            group: anonymous
            field: event_data.TargetUserName
            value: ANONYMOUS LOGON
          - name: account
            group: anonymous
            field: event_data.WorkstationName
            value: null
        condition: logon and not account   # account: machine OR (anonymous AND no workstation)
```

### Log source catalogue

**Windows categories:**

| Category group | Categories |
|---|---|
| **Process** | `process_creation`, `process_access`, `process_duplicate_handle`, `process_tampered`, `primary_token_change` |
| **Network** | `network_connection`, `network_dpi`, `network_close`, `dns_query`, `url_request`, `ldap_request` |
| **File** | `file_create`, `file_read`, `file_write`, `file_rename`, `file_remove`, `file_shadowcopy`, `file_download`, `file_written_executable`, `file_written_pdf`, `volume_shadow_copy` |
| **Registry** | `registry_event` |
| **Driver/Module** | `driver_load`, `library_event`, `msi_installation` |
| **Injection** | `remote_thread`, `injected_thread`, `raw_device_access` |
| **ETW threat intelligence** | `etwti_ntallocatevirtualmemory`, `etwti_ntprotectvirtualmemory`, `etwti_ntmapviewofsection`, `etwti_ntreadvirtualmemory`, `etwti_ntwritevirtualmemory`, `etwti_ntsetcontextthread`, `etwti_keinsertqueueapc`, `etwti_psimpersonateclient`, and `etwti_nt` + `resume` or `suspend` + `process` or `thread` |
| **Named pipes** | `named_pipe_creation`, `named_pipe_connection` |
| **Script** | `powershell_event`, `amsi_scan` |
| **Auth and account** | `login_event`, `logout_event`, `user`, `group` |
| **System** | `service`, `scheduled_task`, `eventlog`, `wmi_event` |
| **Win32k** | `win32k_getasynckeystate`, `win32k_registerrawinputdevices`, `win32k_setwindowshookex` |

**Linux:** `process_creation`, `process_ptrace`, `bpf_event`, `library_event`, `driver_load`, `filesystem_event`, `network_connection`, `network_listen`, `network_rawsocket`, `login_event`, `logout_event`, `url_request`, `dns_query`

**macOS:** `process_creation`, `library_event`, `filesystem_event`, `network_connection`, `login_event`, `logout_event`

The tenant also takes some undocumented names (`filesystem_*` on Windows, `ps_script`, `linux` / `auth_event`); prefer the documented ones above.

**Windows event log services** (`logsource.service`, no category needed): `application`, `security`, `system`, `powershell`, `powershell-classic`, `defender`, `terminalservices-remoteconnectionmanager`, `terminalservices-localsessionmanager`. Any other is refused: SigmaHQ's `windefend` is `defender` here. A service takes the event log fields (`EventID`, `Channel`, `SubjectUserName`, `TargetUserName`, `LogonType`, …) and any `event_data.<name>` or `user_data.<name>`. The tenant refuses `Computer`, `Keywords`, `Level`, `Message`, `Opcode`, `Provider` and `Task`.

**Fields.** Every category takes the `Agent*` fields (`AgentHostname`, `AgentOsVersion`, …), and nearly every one the acting process's `Process*` fields (`ProcessImage`, `ProcessCommandLine`, `ProcessParentImage`, …), so a file or registry rule can test the process behind the event. A few of the others:

| Pair | Fields (a selection of them) |
|---|---|
| `windows` / `process_creation` | `Image`, `CommandLine`, `ParentImage`, `ParentCommandLine`, `GrandparentImage`, `User`, `IntegrityLevel`, `OriginalFileName`, `Imphash`, `md5`, `sha1`, `sha256`, `Signed`, `Signature`, `Ancestors` |
| `windows` / `network_connection` | `DestinationIp`, `DestinationPort`, `DestinationHostname`, `SourceIp`, `Initiated`, `Protocol`, `Image` |
| `windows` / `file_create`, `file_write`, … | `Path`, `TargetFilename`, `FileName`, `FileDriveType`, `FileSha256`, `ProcessImage` |
| `windows` / `registry_event` | `TargetObject`, `Details`, `PreviousDetails`, `EventType`, `Image` |
| `windows` / `dns_query` | `QueryName`, `QueryType`, `QueryStatus`, `QueryResults`, `Image` |
| `windows` / `powershell_event` | `ScriptBlockText`, `PowershellCommand`, `PowershellScriptPath`, `Path` |
| `linux` / `process_creation` | `Image`, `CommandLine`, `ParentImage`, `ParentCommandLine`, `User`, `EffectiveUsername`, `sha256`, `Ancestors`, `MemfdName` |

The full tables are in the [harfanglab-1.0 spec](https://github.com/opentidehq/specifications/blob/main/specs/platforms/harfanglab-1.0.md#sigma-catalogue).

### Sigma → CoreTide translation guide

When converting a standard SigmaHQ rule to CoreTide format:

1. **`logsource`** → keep `product` and `category`. A Windows event log rule keeps its `service` when it is one of the eight above (`windefend` becomes `defender`); for another service, choose the category whose fields carry what the rule tests
2. **`detection` blocks** → convert each named block to `selections` array items with `name`, `field`, `modifiers`, `value`
3. **Pipe modifiers** (`Image|endswith`) → split into `field: Image` + `modifiers: [endswith]`
4. **Multiple fields in one block** → one entry per field, all with the block's `name` (entries with one `name` merge into one AND map, as the block's keys did). A block that is a list of maps → one `group` per map
5. **`condition`** → keep the boolean expression, reference selection `name` values; a Sigma 1 aggregation (`| count() > 5`) is refused
6. **`level`** → `response.alert_severity` (the Sigma `level` of the deployed document is generated from it: informational, low, medium, high, critical); `action` is a separate decision about blocking, not a restatement of `level`
7. **`status`** → map to `maturity` (experimental → Experimental, test → Testing, stable → Stable)
8. **`falsepositives`** → `false_positives` array
9. **`tags`** → keep ATT&CK format (`attack.t1059.001`), validated by regex pattern
10. **Check the result** → before you convert, `opentide validate query --platform harfanglab --file <rule>.yml` on the SigmaHQ rule itself lists the fields, log source and modifiers the tenant refuses. Afterwards run `opentide validate` and `opentide lint` on the converted rule. A SigmaHQ field absent from the category is a rule to re-think, not a name to rename: it may exist under another category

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

HarfangLab agents run YARA 4.x (libyara): 4.5 on agent 3.7 or later, 4.3 or 4.2 on older ones. opentide checks the text offline as YARA-X 1.x compiles it. What YARA-X refuses is an error, and so is syntax only YARA-X has (`with`, digit separators, `.len()`, the 64-bit and float readers such as `uint64`, `(?` regexp groups; `yara_x_only_syntax`). What YARA added after 4.2 is the warning `yara_engine_version`.

- **Known modules** are YARA-X's default modules less `vt`: `console`, `crx`, `cuckoo`, `dex`, `dotnet`, `elf`, `hash`, `lnk`, `macho`, `math`, `pe`, `string`, `time`, `zip`. `import "magic"` (not a YARA-X default) and `import "vt"` (VirusTotal's own scan metadata) are `yara_unknown_module` errors; in `imports`, an unknown module is `harfanglab_yara_import`.
- **Confirmed on HarfangLab** are `pe`, `elf`, `math`, `hash`, `time`, `dotnet`, `string` and `macho`. Any other known module (`crx`, `zip`) is the warning `yara_module_unconfirmed` (`opentide lint`).
- **Not on HarfangLab's agents:** `pe.is_signed` and nine members of `pe.signatures[i]` fail `opentide validate` (`yara_unknown_module_member`).
- **`filepath`** is available: the path of the scanned file.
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
- **`meta.os`** must be set — determines file context routing. It is `Windows`, `MacOS` or `Linux`, spelt so, or several, each once, as a list (`os: [Windows, Linux]`) or joined with commas and no blanks (`'Windows,Linux'`). Deploy writes them as the meta `os` (`os = "Windows,Linux"`), and a `file` in `meta.context` as each system's file context in that order (`file.pe,file.elf`). Any other spelling, an empty list or a repeated system fails `opentide validate` and the deploy (`harfanglab_yara_os`).
- **Anchor strings** with `at` / `in` where possible to reduce scan scope.
- **Avoid pure-string YARA** against high-volume telemetry — performance cost is real.
- **Use modules** (`pe`, `math`) for structural checks rather than brute-force string matching.
- **`imports`** must list every module referenced in `condition`.
- **The YARA rule's name comes from the detection rule's `name`.** Deploy lowercases it and turns every character but an ASCII letter, digit or `_` into `_` (`rule_` before a leading digit). A name with a non-ASCII character (`é`), one over 128 characters, or one that derives a YARA keyword fails `opentide validate` (`harfanglab_yara_rule_name`): write the name in ASCII. Two enabled rules whose names differ only in case or punctuation (`a b`, `a-b`) derive one YARA name, which YARA refuses twice: `validate`, `deploy --dry-run` and `deploy` fail both with `compile_failed` until one is renamed. A whole-text `signature` carries its own rule names and is not counted.
- **`score`** auto-derives from `alert_severity` (then 50) but can be overridden, with a severity word (Informational=10, Low=30, Medium=50, High=70, Critical=90) or a number from 0 to 100, written as it is (`score: 85`). A number outside 0 to 100 fails `opentide validate` and the deploy (`harfanglab_yara_score`).
- **`strings`** is optional: a rule whose `condition` uses only modules (`pe.is_dll() and pe.number_of_sections > 8`) leaves it out, and deploy writes no `strings:` section.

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
- **Each kind has its own source.** In `[tenants.setup]`, set `sigma_source_id` to the id of the source that takes Sigma rules and `yara_source_id` to the one that takes YARA files (one alone if the tenant deploys one kind). `opentide validate` fails a tenant with no source for a kind its rules deploy (`missing_field`). The old `source_id` still stands in for a missing key, with the warning `harfanglab_source_id_deprecated`. `opentide doctor --live` checks each source.
- **One tenant per manager.** Two tenants on one manager would each deploy every rule, so each YARA file would be posted twice.
- **Changing kind leaves the old rule behind.** A rule whose block moves from `sigma` to `yara`, or back, leaves its old rule live on the tenant: delete it there. Deploy names it when it sees it (`harfanglab_rule_leftover`).
- **Pull-request staging.** A pull request's `PREVIEW` job creates, updates, disables and deletes here as the production job does. A Sigma rule is addressed by its UUID, so a rerun finds it. HarfangLab gives a YARA file its own id: the job records it in the pull request's inflight id record (`.opentide/inflight/deployment/`), and a rerun without it lists the tenant's YARA files and adopts the one whose `content` carries the meta `id = "<uuid>"` (`harfanglab_rule_adopted`; several are `harfanglab_rule_duplicated`, a failed listing `harfanglab_rule_lookup_failed`, and neither leads to a create). **Closed unmerged:** `opentide deploy retire-staging` deletes the staging copy of a pull request closed without merging, from its inflight id record, after reading the Sigma rule or YARA file of the recorded id in the tenant's source of its kind. A YARA file must carry the meta `id = "<uuid>"`. A file the default branch deploys as the rule's YARA file on a tenant that accepts `RELEASE` is left for production.
- **Deploy reads the block as `validate` does.** A block `validate` refuses (an unknown key, a Sigma selection without `name`, a missing `condition` or `yara.meta.context`, an `arch` written as one string) fails the rule in `deploy` and `deploy --dry-run` with `compile_failed`, naming the key. Run `opentide validate` first.
- **SDK deploys name the kind.** `Connection.deploy` takes `{"kind": "Sigma" | "YARA", "rule": <compiled rule>}`, and `{"kind": ...}` alone for a delete.
- **After an upgrade to 1.5.0, redeploy the Sigma rules.** The document now carries the rule's references and dates, so `opentide drift` reports each rule deployed earlier as `drifted` on `content` until then.
- **No live validation.** Sigma (§2) and YARA (§4) are checked offline. `--live` reports `supported: false`, because opentide has no tenant check for HarfangLab, so a clean offline run does not prove the tenant accepts the rule.

> **Upgrade note (opentide 1.0, platform-harfanglab 1.6).** `[tenants.setup] type` is removed. Delete the key from every HarfangLab tenant. If a manager had two tenants, one for Sigma and one for YARA, keep one of them.

---

## 10. Quality checklist

- [ ] Surface identified (Sigma / RHQL / YARA / Whitelist).
- [ ] CoreTide schema version set (`schema: platform::harfanglab::1.0`).
- [ ] `maturity` / `confidence` / `action` lifecycle fields set deliberately.
- [ ] Sigma `logsource` names a `product` and a `category` of it, or a Windows event log `service` from the eight.
- [ ] Sigma `selections` use the CoreTide array format (`name`, `field`, `modifiers`, `value`, and `group` for an OR of field groups).
- [ ] Sigma `field` values belong to that log source, spelt as the catalogue spells them.
- [ ] Sigma `modifiers` are from the 16, and chosen deliberately — avoid loose `contains` on high-volume fields.
- [ ] Sigma `condition` references selection `name` values with the same spelling and case, and reaches every selection.
- [ ] `opentide validate` passes, and the warnings of `opentide lint --check queries` were read.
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
