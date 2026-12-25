# Datadog search profiles and hunting

Read with `../SKILL.md` sections 5 and 9; section numbers below are that file's.

## Profiles: `rule` versus `search`

Each profile follows the Datadog API it stands for: a form that API refuses is an error there.

| Profile | Applies to | Difference |
|---|---|---|
| `rule` | `configurations.datadog.queries[].query`; `validate query --platform datadog --position rule --file x.datadog`; MCP `validate_query` with `platform: datadog`, `position: rule` | The rule API. Full-text `*:term` is the **error** `datadog_full_text_in_rule` (Datadog: `The syntax *: is not supported here`). Warnings, as a rule accepts them and never matches them: a calculated field `#name` (`datadog_calculated_field_in_rule`), a duration unit (`datadog_duration_in_rule`), a CIDR block as a value (`datadog_cidr_as_value`). An open range bound (`[443 TO *]`) is accepted. `*:*` is fine |
| `search` | `.datadog` files, `system: datadog` hunts, `opentide query` | Logs Search. `*:term`, calculated fields, duration units and CIDR values are accepted. An open range bound is the **error** `datadog_range` (Logs Search: `incomplete range query`): write `>=443` |

Fix `*:mimikatz` in a rule by naming the attribute the term is in (`@<attribute>:*mimikatz*`, the
attribute confirmed against real logs), and `#duration_ms:>500` by using the attribute it is computed
from. `_exists_:` and `_missing_:` stay warnings (`datadog_pipelines_only`), and a space after a
field's `:` is accepted. Whether `{a TO b}` is exclusive in Logs Search as it is in rules was not
probed. No maximum query length was hit, and none is checked.

## Where the findings appear

`opentide validate` and `opentide validate query --platform datadog` (offline) report the block's
constraint errors and the query errors. The engine's warnings and hints (`datadog_mixed_boolean`,
`datadog_or_free_text`, `datadog_duration_in_rule`, …) and `datadog_condition_mixed` appear in
`opentide lint` (its `queries` check), in MCP `validate_query` and in the editor. A query that does
not parse gets its first syntax error only.

## Hunting with `opentide query`

`opentide query --platform datadog` runs a **search** through Logs Search
(`POST /api/v2/logs/events/search`): read-only, paged by `meta.page.after`, at most `--limit` events
per tenant (5,000 at most, as on every platform; one more is read to say whether the result was
truncated); `--index` names log indexes. `--rule <uuid>` or `--file <path>` runs **each** of a
block's `queries[].query` as its own result, labelled by its query name, without the method, window
or cases: a result is the events a query matches, not the signals the rule would raise. Logs Search
searches logs, so a query `from: audit`, `events` or `signals` does not return the data the rule
reads.

```yaml
response:
  procedure:
    searches:
      - system: datadog
        purpose: Failed Okta logins for one user, to pivot from the signal
        query: source:okta @evt.name:user.session.start @evt.outcome:FAILURE @usr.email:alice@example.com
```

A hunt is checked under the `search` profile, so `*:term` is allowed there, and an open range bound
(`[443 TO *]`) is not. `opentide lint --file hunt.datadog` lints a query file as one query, and
`--live` sends each hunt to Logs Search (section 8). `--from` and `--to` take Datadog's relative
times as well as ISO-8601: `opentide query --platform datadog --file hunt.datadog --from now-7d`.
