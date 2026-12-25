# Datadog rule forms of 1.2, and blocks written for 1.0

Read with `../SKILL.md` section 3; section numbers below are that file's.

## Rule forms of 1.2

`detection.method` takes six values: `threshold`, `new_value`, `anomaly`, `impossible_travel`,
`third_party` and `sequence`. Datadog's `hardcoded` method and the `signal_correlation` rule type are
not offered: Datadog refuses to create either (`signal_correlation` with `403` even though its
validation endpoint accepts the body), and a `threshold` rule over `from: signals` replaces the
second.

**Third-party** turns another product's findings into signals. Each query is a root query (`query`
and `group_by` only, `datadog_third_party`); every case has a `query` that picks its findings and no
`condition`. Cases may go unnamed or share a name. `detection.signal_title` (template variables such
as `{{@title}}`), `default_severity` and `default_notify` cover a finding no case matches.

```yaml
detection:
  method: third_party
  signal_title: "{{@title}}"
  default_severity: low
queries:
  - query: source:guardduty
    group_by: ["@finding.id"]
cases:
  - severity: high
    query: "@severity:high"
```

**Sequence** matches steps in order. `detection.steps` holds two to ten steps, each with a `name`
(`[a-z][a-z0-9_]*`), a `condition` over the queries with whole numbers, and a `window`; every step but
the first sets `within`, how soon after the step before it it must match. There is no
`detection.window`. Each case's `condition` names **steps**, not queries (`datadog_sequence`,
`datadog_condition`).

```yaml
queries:
  - name: failed
    query: source:okta @evt.outcome:FAILURE
    group_by: ["@usr.email"]
  - name: success
    query: source:okta @evt.outcome:SUCCESS
    group_by: ["@usr.email"]
detection:
  method: sequence
  steps:
    - { name: brute, condition: failed > 10, window: 10m }
    - { name: login, condition: success > 0, window: 5m, within: 15m }
cases:
  - name: Brute force then login
    severity: high
    condition: brute > 0 && login > 0
```

**Scheduled rules.** Any method may run on a `schedule` instead of in real time: `rrule` (RFC 5545
without the `RRULE:` prefix, upper case, one `FREQ`), `timezone` (IANA) and an optional `start`
(`YYYY-MM-DDThh:mm:ss`, no offset; with it, runs are at least 30 minutes apart) (`datadog_schedule`).
Each run reads the `detection.window` before it. Only a scheduled rule may define
`calculated_fields` (`name`, `expression`), which its queries read as `#name`
(`datadog_calculated_field`).

```yaml
schedule: { rrule: FREQ=HOURLY;INTERVAL=1, timezone: UTC }
calculated_fields:
  - { name: host, expression: lower(@network.client.host) }
queries:
  - query: "#host:*.example.com"
```

**Rule references.** A `from: signals` query's `rules` lists the UUIDs of other opentide rules whose
signals it counts. The file never holds a Datadog id: deploy reads each named rule's id on the tenant
from deployment state and sends `@workflow.rule.id:(<id> OR …) (<query>)`. In one deploy a named rule
goes before the rule naming it; a named rule with no id on the tenant fails the naming rule with
`datadog_rule_reference` before any request. `validate` reports the same code for a UUID that names
no workspace rule, a rule without a `datadog` block, or the rule itself. The dry run shows each id as
`<rule:<uuid>>`. A Datadog default rule is written as its own id in the query
(`@workflow.rule.id:def-000-h6a`).

```yaml
queries:
  - name: related
    from: signals
    rules: ["5f0e…", "8a1c…"]
    query: "*"
    group_by: ["@usr.email"]
cases:
  - condition: related > 1
```

## Blocks written for 1.0

A 1.0 block that validated still validates under 1.1, but for:

- an `anomaly` block with a `window` other than `30m`: remove it (Datadog held 30 minutes anyway);
- a `new_value` block with a `window`: remove it (Datadog refused such a rule; it never deployed);
- a `threshold` block with `window: 0` and default signal durations: set `keep_alive: 0` and
  `max_duration: 0`;
- a query no condition uses: use it, or remove it;
- several cases with one unnamed, or two with one name: name each;
- a query now refused: `*:term` in a rule, a second unescaped `:` in a value, `@attr>N` (section 5).
