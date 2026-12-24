# Falco rule syntax in a `configurations.sysdig` block

Lookup tables for `../SKILL.md` sections 4 and 5; section numbers below (§) are that file's. The operators are in its section 5. The block's own structure comes from the engine (`opentide://schemas/rule`), which wins over this page.

## Rule fields

| Falco rule field | In the opentide block |
|---|---|
| `rule` (name) | `name`, else the detection rule's `name`; a tuning names the tuned rule in `append_to_rule` |
| `desc` | No key: the detection rule's `description` |
| `condition` | `condition`; required for a new rule. A tuning's starts with `and` (or `or`) |
| `output` | `output`; Falco `%field` placeholders. Not allowed in a tuning |
| `priority` | `priority`: EMERGENCY, ALERT, CRITICAL, ERROR, WARNING, NOTICE, INFORMATIONAL (or INFO), DEBUG; derived from `response.alert_severity` when unset |
| `source` | `source`, default `syscall` |
| `tags` | `tags`; opentide adds the ATT&CK, tactic, maturity and marker tags (`../SKILL.md` section 3) |
| `exceptions` | `exceptions`: `name`, `fields`, `comps`, `values` (`../SKILL.md` section 7) |
| `required_engine_version` | `minimum_engine_version` |

A tuning takes no `output`, `priority`, `source`, `policies` or `name` (`sysdig_tuning_keys`): it
inherits the tuned rule's. It is sent without tags.

Falco's `override` key is not a key of the block. `append_to_rule` with a condition, exceptions or
both is the only way to change an existing rule; to replace one, write a new rule.

## Field classes

Fields are per event source. Learn the classes, then resolve the exact field with editor
hover/completion or Falco's *Supported Fields* reference.

| Prefix | Source | Covers |
|---|---|---|
| `evt.*` | all (`evt.hostname`, `evt.time`) / `syscall` (`evt.type`, `evt.arg.*`, `evt.res`) | The event itself |
| `proc.*`, `thread.*` | `syscall` | Process, parent (`proc.pname`), ancestors (`proc.aname[N]`), `proc.exepath`, `proc.cmdline`, `proc.args`, `proc.tty`, `proc.is_exe_upper_layer` |
| `proc.hash.sha256`, `fd.hash.*`, `dns.*`, `connect.domains`, `fim.*`, `syslog.*` | `syscall` (Sysdig agent only) | Executable and file hashes, DNS, file integrity, syslog: valid in a block, unknown to Falco OSS |
| `user.*`, `group.*` | `syscall` | `user.name`, `user.uid`, `user.loginuid` (the audit uid, stable across `sudo`) |
| `fd.*`, `fs.path.*`, `fdlist.*` | `syscall` | Files (`fd.name`, `fd.directory`, `fd.filename`) and sockets (`fd.sip`, `fd.sport`, `fd.rip`, `fd.l4proto`) |
| `container.*`, `k8s.*` | `syscall` (container plugin) | `container.id`, `container.image.repository`, `.tag`, `.digest`, `container.privileged`, `k8s.ns.name`, `k8s.pod.name`, `k8s.pod.label[key]` |
| `ka.*`, `jevt.*`, `json.*` | `k8s_audit` | API-server audit: `ka.verb`, `ka.user.name`, `ka.target.*`, `ka.req.*`, `ka.uri.param[key]` |
| `ct.*`, `s3.*`, `ec2.*`, `ecr.*`, `iam.*` | `awscloudtrail` | CloudTrail events (no `aws.*` field: those exist only for the refused `aws_cloudtrail`) |
| `gcp.*`, `okta.*`, `github.*`, `guardduty.*`, `entra.*`, `azure.*` | `gcp_auditlog`, `okta`, `github`, `guardduty`, `azure_entra`, `azure_platformlogs` | Agentless sources; `json.*` and `jevt.*` on each |

A field the `source` does not serve is an error, except under `azure_platformlogs` and in an
`awscloudtrail` output, where it is a warning (§4). The catalogue per source comes from
Sysdig's field reference and its Falco Reference Library; the tenant's own list is
`GET /api/settings/falco/filters?eventSource=<source>`. A `windows` rule is checked by
Sysdig's Windows agent on create.

Gotchas: `proc.name` is truncated to 16 characters — match long names on `proc.exepath`.
`proc.aname` without an index matches *any* ancestor. `container` (the macro) is
`container.id != host`; host processes carry `container.id = host`. Container and
Kubernetes metadata can lag behind the first events of a new container.

## Diagnostics

Frequent codes, with the fix (full list and examples: opentide's diagnostics reference,
`falco_*` and `sysdig_*`):

| Code | Fix |
|---|---|
| `falco_no_evttype` | Narrow with `evt.type` or a macro that does (§5) |
| `falco_misplaced_list` | Write `in (my_list)`, never `in my_list` or a list as a macro |
| `falco_regex_simple` | Use `=`, `contains`, `startswith` or `endswith` instead of `regex` |
| `falco_field_as_value` | Compare two fields with `val(other.field)` |
| `falco_newer_syntax` | `join`, `concat`, `getopt` need a recent agent: confirm the fleet runs one, or rewrite |
| `falco_modifier_unsupported` | Sysdig refuses the modifiers `oneof`, `anyof`, `allof` on every source, in a condition or exception `comps`: rewrite with `in (…)` or several checks |
| `falco_bare_list_operand` | Under `k8s_audit`, a list operator takes a parenthesised list: `ka.verb in (create)`, never `in create` or `in my_list` |
| `falco_operator_type` | The operator does not fit the field's type; `evt.around[N]` takes only `=` |
| `falco_deprecated_field` | `evt.dir`, `evt.latency*` no longer carry a value: drop the check |
| `falco_unsafe_na_check` | Do not test `ka.` / `jevt.` fields against `<NA>`; use `exists` |
| `falco_append_condition` | A tuning's condition starts with `and` (or `or`); a new rule's must not |
| `sysdig_rule_shape` | A new rule needs a non-blank `condition`; a tuning needs a condition, exceptions, or both |
| `sysdig_tuning_keys` | A tuning inherits `output`, `priority`, `policies`, `source` and `name`: remove them |
| `sysdig_definition_order` | A block macro may use only macros defined **before** it |
| `sysdig_list_in_value` | A block list name inside an exception value must be the whole value, under a list comparison |
| `sysdig_source_unknown` | Use a Sysdig source; `aws_cloudtrail` is `awscloudtrail` |
| `sysdig_policy_id` | Policies are positive integer ids, each once: write `- 1001  # policy name` |
| `sysdig_policy_required` | Give the block `policies`, or list a policy of the source's type in the tenant's `[[tenants.setup.policies]]` |
| `sysdig_tenant_policies` | The tenant's `policies` is a flat array of `{ id, name?, description? }` tables, ids distinct integers ≥ 1: rewrite a table keyed by type, or a list of names |
| `sysdig_policy_missing` | A listed or named policy id is not on the tenant (reported once per tenant for the tenant's list); fix the id or the tenant |
| `sysdig_policy_type_mismatch` | Pick a policy of the source's type (`falco` for `syscall`) |
| `sysdig_policy_managed` | Sysdig-managed policies take no custom rules: use a policy made in the console |
| `sysdig_falco_not_deployed` | The name is defined in `sysdig.toml`'s `[[macros]]`/`[[lists]]` for other tenants only: add this tenant to the entry's `tenants`, or define it here |
| `sysdig_falco_config` | `sysdig.toml`'s `[[lists]]` and `[[macros]]` entries take only the documented keys; `tenants` is required and non-empty |
| `sysdig_falco_file_moved` | A `platforms/sysdig-falco.toml` (opentide 1.3.0) exists: move its `[[macros]]` and `[[lists]]` into `platforms/sysdig.toml` and delete it |
| `sysdig_falco_tenant` | An entry's tenant is not a tenant of `platforms/sysdig.toml` |
| `sysdig_falco_duplicate` | One (kind, name, append) per tenant; one append per name and tenant (merge teams' exclusions into it); a macro and a list never share a name on a tenant |
| `sysdig_falco_base_missing` | An append has no base in the file, the snapshot, or the run: define the base first |
| `falco_definition_cycle` | Entries on a tenant name each other in a cycle: break it |
| `sysdig_falco_name_taken` | Deploy never adopts a console entry of the same name (§6) |
| `sysdig_policy_disabled` | The policy is disabled on the tenant: the rule deploys but does not run until it is enabled |
| `sysdig_rule_name_taken` | Rename the rule (shared `name`): names are unique on a tenant, Sysdig's included |
