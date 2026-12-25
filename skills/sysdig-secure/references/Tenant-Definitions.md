# Tenant-wide Falco macros and lists — `sysdig.toml`

Read with `../SKILL.md` section 6. Block-private macros and lists are described there.

A name several rules share, or an exclusion hook (`user_known_<behaviour>`,
`user_expected_<behaviour>`), is **tenant configuration**, not rule content: top-level
`[[macros]]` and `[[lists]]` tables of `.opentide/configurations/platforms/sysdig.toml`, beside
its `[[tenants]]` (contract `sysdig.falco::1.0`; no `schema` key; both optional). There is no
object family for it: do not write a Falco YAML object, and do not create a separate
`platforms/sysdig-falco.toml`: opentide 1.3.1 refuses it (`sysdig_falco_file_moved`, deploy sends
nothing for Sysdig) and never reads it. That file existed only in opentide 1.3.0; move its
entries, unchanged, into `sysdig.toml` and delete it. `opentide setup --sysdig` keeps the
entries when it rewrites `sysdig.toml`.

```toml
# platforms/sysdig.toml, after the [[tenants]] tables
[[lists]]
name = "ci_runners"
tenants = ["sysdig-eu3"]
description = "CI runner binaries; owner platform team."
items = ["gitlab-runner", "buildkite-agent"]

[[macros]]
name = "user_expected_terminal_shell_in_container_conditions"
tenants = ["sysdig-eu3"]
append = true
condition = "and not proc.pname in (ci_runners)"
```

| Key | Table | Meaning |
|---|---|---|
| `name` | both | Required; `^[A-Za-z_][A-Za-z0-9_]*$`, not a Falco keyword (`falco_definition_name`) |
| `tenants` | both | **Required**, non-empty: the Sysdig tenants of `platforms/sysdig.toml` the entry is defined on |
| `items` / `condition` | list / macro | Required; with `append`, a list needs one item and a macro condition starts with `and` or `or` (`falco_append_condition`) |
| `append` | both | `true` adds to the existing definition of that name (Sysdig's `user_known_*` hooks); default `false` defines a base |
| `enabled` | both | `false` reads the entry as absent; default `true` |
| `description` | both | Why, owner, review date. Never sent |

- **Per tenant.** One name may appear in several entries only with disjoint `tenants`. Among
  enabled entries a (kind, name, append) appears once per tenant, and a macro and a list never
  share a name on a tenant (`sysdig_falco_duplicate`).
- **One append per name and tenant.** Teams that each tune a hook merge their exclusions into
  that one entry; a second append is `sysdig_falco_duplicate`. Sysdig joins a name's entries
  base first, a macro's conditions with a single space.
- **Resolution, per tenant a rule deploys to:** the block's own `macros` and `lists`, then that
  tenant's enabled entries (a base with the file's one append), then its snapshot
  (`opentide sync sysdig`), and the bundled Falco defaults only without a snapshot. An append
  alone defines no name (`sysdig_falco_base_missing`). A name defined here for other tenants
  only, where nothing else defines it for a tenant the rule deploys to, is
  `sysdig_falco_not_deployed`.
- **Deploy.** Definitions go **before** the rules that name them, per tenant. Entries Sysdig
  manages (`origin: Sysdig`) are never written (`sysdig_falco_managed`), though one may be
  appended to. Each created entry's Sysdig id is kept in
  `.opentide/states/sysdig-falco/<tenant>.json`.
- **Existing console names are never adopted.** A base whose name the tenant already holds is
  `sysdig_falco_name_taken`. To bring an existing entry under opentide, write its id into that
  state file by hand as `{kind, name, append, id}`; the next deploy reads it, checks it is not
  Sysdig-managed, and updates it from then on.
- **Removal.** A full `RELEASE` run (not narrowed with `--uuid` or `--file`) deletes an append
  once its entry or tenant leaves the file, after the rules. A removed **base** is only
  reported (`sysdig_falco_retirable`) and is deleted solely by `opentide deploy
  --retire-definitions` on a full `RELEASE` run, and only with a committed snapshot and
  nothing still naming it (`sysdig_falco_in_use`, `sysdig_falco_unverified`). A narrowed run
  writes only the entries its rules name, transitively, and **never deletes**.
- A macro's condition is checked offline by the engine before deploy: Sysdig accepts a macro
  whose fields do not exist, so an unknown field is `falco_unknown_field`.
- Dry run (`deploy --dry-run`, `--json`) shows each entry as a row with its action
  (`create`, `update`, `unchanged`, `delete`, `retirable`, `retire`) in its place in the
  tenant's order.
