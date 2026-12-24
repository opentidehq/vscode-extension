# HarfangLab Sigma: what opentide checks

Read this when a run reports a `sigma_*` or `harfanglab_sigma_*` code. It describes opentide 1.5.0 and later. The rules come from the [harfanglab-1.0](https://github.com/opentidehq/specifications/blob/main/specs/platforms/harfanglab-1.0.md#sigma-language-and-dialect) and [sigma-1.0](https://github.com/opentidehq/specifications/blob/main/specs/languages/sigma-1.0.md) specs, which record what a HarfangLab 6.3.25 tenant accepts.

## Where each severity shows

| Severity | Means | Shown by |
|---|---|---|
| **error** | The tenant refuses the rule, or it is not valid Sigma | `opentide validate`, `opentide validate query`; both fail |
| warning | Not known to be accepted, or it loads and does not do what it seems | `opentide lint`; fails only under `--strict` |
| hint | Advice | `opentide lint` with `--verbose`; never fails |

The editor shows all three. JSON reports them under the `queries` check, and `opentide validate --queries warn` turns the errors into warnings.

## Two dialects

- **`harfanglab`**: every `sigma` block, and a file run with `opentide validate query --platform harfanglab --file`. A `.yml` or `.yaml` file is taken when it reads as Sigma (a top-level `detection` and `logsource`, or `correlation`, or `filter`).
- **`standard`**: a `.sigma` file with no `--platform`, in `opentide lint --file` and in the editor. It knows SigmaHQ's taxonomy, and gives only hints on a log source or field it does not know. It does not say what HarfangLab refuses.

Over MCP, `validate_query` takes `platform: harfanglab` with `language: sigma`.

## The document that is checked

Deploy assembles one Sigma document from the rule, and each finding lands on the block field it comes from:

| Document | From |
|---|---|
| `title`, `id`, `author`, `description` | `name`, `metadata.uuid`, `metadata.author`, `description` |
| `references`, `date`, `modified` | `references.public`, `metadata.created`, `metadata.modified` |
| `level` | `response.alert_severity`; missing is `medium` |
| `tags`, `falsepositives` | `tags`, `sigma.false_positives` |
| `logsource` | `sigma.logsource.product`, `.category`, `.service` |
| `detection.<name>` | The `selections` entries of that `name`: one map, or a list of maps, one per `group` |
| `detection.condition` | `sigma.condition` |

## The codes

| Code | Severity | Meaning and fix |
|---|---|---|
| `sigma_unknown_identifier` | **error** | The condition names a selection no entry defines. Define it, or correct the name (case matters) |
| `sigma_pattern_matches_none` | **error** | A `1 of`, `any of` or `all of` pattern, or `them`, matches no selection. A name starting with `_` is matched only by a pattern that starts with `_` |
| `sigma_unknown_modifier` | **error** | A word that is no Sigma modifier (`contians`) |
| `sigma_modifier_unsupported` | **error** | A Sigma modifier the tenant refuses: `exists`, `cased`, `windash`, `wide`, `utf16`, `expand`, `neq`, `i`, `m`, `s` and the time parts. The skill's modifier section says what to write instead |
| `sigma_modifier_combination` | **error**, or warning | Error: `re` or `cidr` not first; a comparison with a value that is no number (`'5'` is a string); a text modifier (`contains`, `re`, …) with a number, boolean or `null`; `base64` after `contains`, or with a wildcard in the value; `version` alone. Warning: `utf16le` or `utf16be` with no `base64` or `base64offset` after it; `all` on one value; `version` beside anything but a comparison, or with an unquoted value |
| `sigma_comparison_decimal` | **error** | A decimal with `gt`, `gte`, `lt` or `lte` (`1.5`). Use an integer |
| `sigma_unknown_logsource` | **error**, or warning | A category the product lacks (`windows` / `dns`: it is `dns_query`), a service outside the eight, or neither a category nor a service. A warning where the tenant is not known to refuse it, such as `linux` with `auditd` |
| `sigma_unknown_field` | **error**, or warning | Error: a field of another log source, one of the seven refused event log names (`Provider`, `Message`, …), or any unknown field with a service alone. Warning: a name that is in no log source's list |
| `sigma_duplicate_key` | **error** | The same field with the same modifiers twice under one `name` and `group`. Merge the values into one list |
| `sigma_invalid_regex` | **error**, or warning | Error: a `re` value HarfangLab's engine cannot read (look-around, back-reference, `\Q…\E`, an unclosed group). Warning: a lazy quantifier (`.*?`). `(?i)` is fine |
| `sigma_invalid_cidr` | **error** | Not a network: a bad address or length, host bits set (`10.0.0.1/8`), or a netmask |
| `sigma_parse_error` | **error** | The condition does not parse: empty, an unbalanced parenthesis, a dangling `and`, `2 of`. Upper-case `AND` and `OR` are accepted here and refused by the standard dialect; write lower case |
| `sigma_aggregation` | **error** for `count()`, warning for others | A Sigma 1 aggregation after the condition. Write a plain condition |
| `sigma_unused_identifier` | warning | A selection the condition never reaches. Use it or delete it |
| `sigma_all_of_them` | hint | `all of them` breaks as soon as someone adds a filter. Use `all of selection_*` |
| `sigma_attribute_type` | **error**, or warning | A value of the wrong type. A tag with no namespace is a warning |
| `sigma_missing_attribute`, `sigma_unknown_attribute` | **error**, hint | A missing or undefined top-level key. Standalone files only, in practice |
| `harfanglab_sigma_name` | **error** | The rule's `name` is over 100 characters |
| `harfanglab_sigma_group_mixed` | **error** | Under one selection `name`, some entries have a `group` and others none |
| `harfanglab_sigma_empty` | **error** | An empty `group` or `service` |

## Coming from 1.4.x

- `harfanglab_sigma_condition` is now `sigma_unknown_identifier` or `sigma_pattern_matches_none`.
- `harfanglab_sigma_modifier`, a warning, is now `sigma_unknown_modifier` or `sigma_modifier_unsupported`, both errors.
- Both moved from the `schema` check to the `queries` check.
- Rules that now fail for a modifier, a field or a log source were never deployed: the tenant refused them, and some earlier versions still reported them as deployed.
