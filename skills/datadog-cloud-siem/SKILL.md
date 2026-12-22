---
name: datadog-cloud-siem
description: >-
  Datadog Cloud SIEM detection engineering for opentide: real-time log detection rules as
  configurations.datadog blocks (queries, detection, cases, signal), the threshold, new value, anomaly,
  impossible travel, third-party and sequence methods, scheduled rules and calculated fields, rules
  that correlate other opentide rules' signals, the case condition grammar (parentheses, THEN, case names), the
  Datadog log search syntax and its silent traps (AND binds tighter than OR, forms Datadog accepts
  but never matches, curly quotes, wildcards inside quotes, @attributes versus bare tags), the engine's rule and search profiles, and how opentide deploys
  through the v2 Security Monitoring API (validation first, unchanged rules not sent, default rules
  untouched), validate query --live through
  rules/validation and Logs Search, and opentide query. Use when authoring or reviewing
  Datadog-keyed detection rules, system datadog hunts or .datadog files, or translating a detection
  from KQL, SPL or Exabeam to Datadog.
---

# Datadog Cloud SIEM: detection rules

This skill carries the operational context for `configurations.datadog` blocks in opentide detection
rules (`platform::datadog::1.0`), and for hunts with `system: datadog`. One block is one Datadog
Cloud SIEM **real-time log detection rule** (`log_detection`), deployed through the v2 Security
Monitoring API. Its queries are written in the **Datadog log search syntax** (language id `datadog`,
file suffix `.datadog`).

> **Pair with**: `opentide-rule` (the rule object, description, response), `detection-engineering`
> (hunt-to-rule lifecycle), `amazon-web-services`, `okta-identity` and the other telemetry skills
> (what the logs mean), `mitre-attack` (technique mapping).

> **The contract.** opentidehq/specifications holds the platform spec
> `specs/platforms/datadog-1.0.md` (version **1.2**) and the language spec
> `specs/languages/datadog-1.0.md` (version **1.1**). RFC 0027 corrected the 1.0 text to what a live
> Datadog organisation accepts, refuses and matches; RFC 0031 added the third-party, sequence,
> scheduled and signal-correlating forms (section 3, "Rule forms of 1.2"). The schema id stays
> `platform::datadog::1.0`. opentide 1.1.0 and earlier do not know the platform; opentide 1.2.0
> implements 1.0, which refuses upper-case tags, `THEN` and parentheses in conditions and sends
> `new_value` rules a window Datadog refuses. opentide 1.3.0 implements 1.1 and 1.2, as described
> below: check the installed version with `opentide --version`. Facts still marked **(unverified)**
> are ones no tenant probe settled: do not present them as Datadog behaviour.

---

## 1. Surface identification

| Surface | What it is | Managed by opentide? |
|---|---|---|
| **Real-time log detection rule** | Queries over incoming logs (or audit, events, signals), a detection method, cases | **Yes**: a `datadog` block. Methods `threshold`, `new_value`, `anomaly`, `impossible_travel`, `third_party`, `sequence` |
| **Sequence rule** (steps) | Ordered steps over the rule's queries, each with its own window | **Yes**: `method: sequence` (section 3, "Rule forms of 1.2") |
| **Third-party rule** | Another product's findings turned into signals | **Yes**: `method: third_party` (section 3) |
| **Scheduled rule**, calculated fields | Any method run on a recurrence; `#name` fields computed per run | **Yes**: `schedule`, `calculated_fields` (section 3) |
| **Signal correlation rule** | The older cross-rule correlation | No. Datadog no longer accepts new ones (a 403, per the Terraform provider's tests); a query `from: signals` with `rules` does that work |
| **Default rules** | Rules Datadog ships and maintains (`isDefault: true`) | No. opentide never changes or deletes one (`datadog_rule_default`); tuning one is a later version |
| **Suppression rules, security filters** | Tenant-side exclusions | No: console or Terraform |
| **Rule tests, historical jobs** | `POST /rules/test`, historical jobs | Not as rules. `opentide backtest` runs a historical job only on a tenant with `native_jobs` (see the Backtest section) |
| **Content anomaly**, reference tables | Other rule forms | No: each needs its own RFC |
| **Workload Protection** (SECL Agent rules), DDSQL queries | Other languages | No: out of scope |
| **Notification rules** | Org-wide routing of signals by severity, tags or rule | No, but they matter: they route signals whatever a rule's own `notify` says (section 7) |
| **Logs Search** | Interactive log search | Read-only: `opentide query --platform datadog`, hunts in `response.procedure.searches`, and the live check of `.datadog` files |

Decide first whether the intent is a **rule** (a block; its queries are checked under the `rule`
profile) or a **search** (a hunt or a `.datadog` file; the `search` profile). Cross-rule
correlation is a query `from: signals` whose `rules` names the other opentide rules (section 3,
"Rule references"); deploy filters it on `@workflow.rule.id`.

---

## 2. Resolve the structure from the engine, not from this skill

Do not author the block from memory, and do not treat the tables here as the schema. The keys, the
allowed values and the constraint codes ship with the installed opentide and move with it.

1. **Block keys**: `opentide://schemas/rule` (MCP; the `configurations.datadog` sub-schema), else
   `.opentide/schemas/` for the rule's `metadata.schema`, else `opentide generate schemas`.
   `opentide new rule --name "…" --platform datadog --objective <uuid>` starts a file from the
   template.
2. **Capability**: `opentide --json info --platform datadog` or `opentide://platforms`. Datadog
   deploys, validates live, checks offline and runs `opentide query`.
3. **Attributes**: the engine's catalogue holds Datadog's reserved attributes (searched bare: `host`,
   `device`, `source`, `status`, `service`, `trace_id`, `message`, `env`, `version`) and its standard
   attributes (searched as `@<name>`). Use editor hover and completion (`opentide lsp start`, or
   `opentide tui`). The catalogue never makes a finding, because a team's pipelines remap
   attributes: an unknown `@attribute` passes silently, so confirm it against real logs.
4. **Any finding code**: `opentide explain <code>` (every `datadog_*` code has a page).

What follows is what the schema does not tell you: what each concept means on Datadog, and what
separates a rule that works from one that only validates.

---

## 3. The block: four groups

opentide groups the rule by meaning, not by the API's layout:

| Group | Question it answers | Holds |
|---|---|---|
| `queries` | What to look at | One or more searches, each with a name, a source and a measure |
| `detection` | How the queries become a match | The method, the evaluation window, the method's learning settings |
| `cases` | When a match becomes a signal | Named conditions over query names, in order, each with a severity and notification targets |
| `signal` | What happens to the signal | Grouping, how long it stays open, the non-production downgrade, the notification title |

Plus `message` (Markdown with Datadog template variables), `tags`, and the shared block keys
(`schema`, `status`, `enabled`, `name`, `flags`, `tenants`, `contributors`). `type` is always
`log_detection` and is not written.

### The smallest block

```yaml
configurations:
  datadog:
    schema: platform::datadog::1.0
    status: PRODUCTION
    queries:
      - query: source:cloudtrail @evt.name:ConsoleLogin @evt.outcome:Failure
    cases:
      - condition: a > 5
```

Defaults fill the rest: method `threshold`, window `5m`, the query named `a` and counting events,
the case severity from `response.alert_severity` (else `info`), `keep_alive` `1h`, `max_duration`
`1d`, no signal grouping.

### A complete threshold block

From the spec's complete fixture:

```yaml
configurations:
  datadog:
    schema: platform::datadog::1.0
    enabled: true
    status: PRODUCTION
    queries:
      - name: failed
        query: source:okta @evt.name:user.session.start @evt.outcome:FAILURE
        from: logs
        group_by: ["@usr.email"]
      - name: success
        query: source:okta @evt.name:user.session.start @evt.outcome:SUCCESS
        group_by: ["@usr.email"]
    detection:
      method: threshold
      window: 5m                     # the cases are tested over the last 5 minutes
    cases:
      - name: brute force then success
        condition: failed > 10 && success > 0
        severity: high               # default: response.alert_severity
        notify: [soc]                # tenant aliases or raw @handles
    signal:
      group_by: ["@usr.email"]       # one signal per user
      keep_alive: 1h                 # open while matches keep arriving within an hour
      max_duration: 1d               # closed a day after the first match regardless
      downgrade_non_production: true # one level lower when env starts with staging, test or dev
      group_in_notification_title: true
    message: |
      {{@usr.email}} failed to log in {{events_matched_per_query.failed}} times, then succeeded.
    tags: ["team:identity"]
```

The condition `failed > 10 && success > 0` compares **counts within the window**: nothing in it
orders the two queries' events. "Failures, then a success" in that order is `THEN` (section 4):

```yaml
    queries:
      - name: failed
        query: source:okta @evt.name:user.session.start @evt.outcome:FAILURE
        group_by: ["@usr.email"]
      - name: denied
        query: source:okta @evt.name:user.authentication.auth_via_mfa @outcome.reason:"User rejected Okta push verify"
        group_by: ["@usr.email"]
      - name: success
        query: source:okta @evt.name:user.session.start @evt.outcome:SUCCESS
        group_by: ["@usr.email"]
    detection:
      window: 30m
    cases:
      - name: brute force then success
        condition: (failed > 10 || denied > 3) THEN success > 0
      - name: more failures than successes   # two cases: each needs its own name
        severity: low
        condition: failed > success
    tags: ["Team:Identity"]                  # case is kept
```

### `queries[]`

- `name`: `[a-z][a-z0-9_]*`, unique in the block. Unnamed queries are `a`, `b`, … by position, so a
  query named `a` after an unnamed first query clashes (`datadog_query_name`). A `new_value` query
  may be named, as Datadog's own are; unnamed, it is sent without a name.
- `query`: Datadog search syntax under the `rule` profile (section 5), a plain scalar or a `|`
  block. Start it with `source:<integration>`: deploy derives the rule's `source:` tags from it.
- `from`: `logs` (default), `audit`, `events` or `signals`.
- `group_by`: field paths; matches are counted per distinct combination. `keep_missing_groups: true`
  keeps an event that lacks a value (grouped as `N/A`) instead of dropping it.
- **One measure at most** (`datadog_measure`): none counts events; `count_distinct: "@field"` counts
  distinct values; `sum` and `max` take one numeric field; `new_value` lists one to five fields and
  only goes with `method: new_value` (where every query sets it). An `impossible_travel` query takes
  no measure: opentide sends Datadog's `geo_data` on the query's `location`.
- `location`: `impossible_travel` only (else, or blank, `datadog_measure`): the field whose
  geolocation is compared between two events of a user. Default `@network.client.geoip`; Datadog's
  own rules also use `@network.client.ip`.
- **Every query must be used** by some case's condition (section 4).
- The maximum number of queries per rule is **(unverified)**; the schema caps it.

### `detection` and the methods

`window` (the evaluation window) takes `0`, `1m`, `5m`, `10m`, `15m`, `30m`, `1h`, `2h`, `3h`, `6h`,
`12h` or `1d`, nothing else (`datadog_duration`). Each method narrows it:

- `anomaly`: **`30m` only** (its default; another value is `datadog_duration`). Datadog stores
  1800 s on every new anomaly rule whatever is sent.
- `new_value`: **no `window`** (`datadog_detection_option`). Datadog refuses one ("New value rules do
  not use evaluation window"), so opentide sends `evaluationWindow: 0`, as Datadog's own rules store
  it.

`datadog_window_order` holds the signal durations to the window: `signal.keep_alive` and
`signal.max_duration`, written or default, are each at least the window (a `2h` window needs a
longer `keep_alive` than the `1h` default); `max_duration` is at least `keep_alive`; and a
`threshold` window of `0` needs `keep_alive: 0` and `max_duration: 0`. A `new_value` rule has no
window to compare, so its signal keys may be `0`. A key the method does not take is
`datadog_detection_option`.

| Method | Takes | Notes |
|---|---|---|
| `threshold` (default) | `window` | Every case has a condition; its numbers are whole (`a > 0.5` is refused) |
| `new_value` | `learning` (`0d`–`30d`, default `1d`) **or** `learning_threshold` (`0` or `1`), not both; `forget_after` (`1d`–`30d`, **required**, at least `learning`) | Fires on a value of the `new_value` fields unseen while learning. `learning: 0d` alerts on every new value after the first is learned; `learning_threshold` learns until a value has been seen that many times (Datadog's `learningMethod: threshold`). No `window`, and **no case condition** |
| `anomaly` | `learning` (`1h`, `6h`, `12h`, `1d`, `2d`, `7d`, `14d`), `bucket` (`5m`, `10m`, `15m`, `30m`, `1h`, `3h`), `tolerance` (1–5) | Window `30m`. A case's condition is **optional**; its number is a **percentile**, `0.95`, `0.99`, `0.995` or `0.999`, with `>` or `>=`: `denied > 0.995` fires when the count beats 99.5% of past periods |
| `impossible_travel` | `learning` (`1d`–`30d`), `baseline_user_locations`, `detect_ip_transitions`; `queries[].location` | Cases have no condition: Datadog refuses one, and `opentide validate` reports it as `datadog_condition`. `learning` turns on the per-user location baseline for that long; `baseline_user_locations: true` alone turns it on for Datadog's own duration; `learning` with `baseline_user_locations: false` is `datadog_detection_option`. May set nothing |

Under `anomaly`, Datadog fills in what the block leaves out: `bucket` 5 minutes (300 s), `learning`
1 day (24 h), `tolerance` 5. opentide sends only what the block writes, and its drift compare knows
these defaults, so a rule that leaves them out deploys unchanged. The exact effect of
`detect_ip_transitions` is **(unverified)**.

```yaml
    # New value: a user logs in from a country not seen for them in the last 30 days.
    queries:
      - name: login
        query: source:okta @evt.name:user.session.start @evt.outcome:SUCCESS
        group_by: ["@usr.email"]
        new_value: ["@network.client.geoip.country.name"]
    detection:
      method: new_value              # no window
      learning: 7d                   # or learning_threshold: 1
      forget_after: 30d
    cases:
      - severity: medium             # no condition

    # Anomaly: more denied API calls than 99.5% of this role's past periods.
    queries:
      - name: denied
        query: source:cloudtrail @error.kind:AccessDenied
        group_by: ["@userIdentity.arn"]
    detection:
      method: anomaly                # window is 30m; do not write another
      bucket: 15m
      learning: 7d
    cases:
      - condition: denied > 0.995

    # Impossible travel compared on another location field, baseline on.
    queries:
      - query: source:okta @evt.name:user.session.start @evt.outcome:SUCCESS
        group_by: ["@usr.email"]
        location: "@network.client.ip"
    detection:
      method: impossible_travel
      baseline_user_locations: true  # Datadog's own baseline duration
    cases:
      - severity: high

    # Distinct values: many users fail to log in from one address.
    queries:
      - name: failures
        query: source:okta @evt.outcome:FAILURE
        group_by: ["@network.client.ip"]
        count_distinct: "@usr.email"
    detection:
      window: 10m
    cases:
      - condition: failures > 20
```

### `cases[]`

Cases are tested **in order**; the first that matches creates or updates the signal. Put the most
severe case first.

- `name`: optional with one case. With **more than one case, every case needs a non-blank name, and
  no two may share one** (`datadog_case_name`): Datadog refuses the rule otherwise ("Case name cannot
  be empty when there are multiple cases", "Case name must be unique").
- `condition`: section 4. Required with `threshold`, optional with `anomaly`, none with `new_value`
  (refused, `datadog_condition`) and `impossible_travel` (leave it out).
- `severity`: `info`, `low`, `medium`, `high` or `critical`, lower case (`datadog_severity`).
  Default: `response.alert_severity` mapped (Informational → `info` … Critical → `critical`), else
  `info`.
- `notify`: an entry starting with `@` is a Datadog handle sent as written; any other is an alias
  the tenant's `[tenants.setup.notifications]` maps to a handle. An alias the tenant lacks is
  `datadog_notification_alias` at deploy, `--dry-run` and `--live`. Dropped under `PREVIEW`.

### `signal`

- `group_by`: matches with the same values update one signal. Each field must be in some query's
  `group_by` (`datadog_signal_group_by`); the exact subset rule Datadog applies is **(unverified)**.
  Unset means no signal grouping.
- `keep_alive` (default `1h`): the signal stays open while a case matches again within this time.
- `max_duration` (default `1d`, at least `keep_alive`): the signal closes this long after its first
  match, whatever still matches.
- `downgrade_non_production`: one severity lower when the `env` tag starts with `staging`, `test` or
  `dev`.
- `group_in_notification_title`: notifications put the group-by values in their title.

### `message` and `tags`

- **Message**: left out, opentide derives `## Goal` (from `description`), `## Strategy` (the queries,
  the method and window, and the cases, in words; `new_value` has no window, `anomaly`'s is `30m`)
  and `## Triage and response` (from `response.procedure`), with any `{{` in the rule's text
  escaped. A hand-written `message` takes Datadog template variables (`{{@usr.email}}`,
  `{{events_matched_per_query.<query>}}`); check each against Datadog's notification-variables page.
  `opentide validate` and `lint` warn of a conditional or helper tag Datadog does not document, such as
  `{{#is_mtach …}}`, which Datadog may render as written (`datadog_message_template`); a variable is
  never reported, whatever its name.
- **Tags keep their case.** Datadog stores a rule tag as written (`Team:Identity`,
  `technique:T1098-account-manipulation`); only signals show it in lower case. A block tag is at most
  200 characters, starts with an ASCII letter or a digit, holds only ASCII letters, digits and
  `_-:./`, and **does not end with `:`** (`datadog_tag`): Datadog refuses a space, `env:`, `:x` and
  non-ASCII. The tenant's `tags` follow the same rule at deploy.
- **Derived tags**: deploy adds lower-case `source:<x>` for each plain `source:` term the queries
  name, `tactic:` and `technique:` tags from the rule's ATT&CK techniques (a sub-technique as its
  parent), `security:attack` unless the block's tags already name a `security:` category,
  `opentide_uuid:<uuid>`, and the tenant's `tags`. `security:` tags are Datadog's rule categories
  and may combine: tag a compliance rule `security:compliance` (add `security:attack` yourself to
  keep both). `opentide_uuid` is advisory: only the deployment-state shard proves a rule is opentide's.

### Rule forms of 1.2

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

### Blocks written for 1.0

A 1.0 block that validated still validates under 1.1, but for:

- an `anomaly` block with a `window` other than `30m`: remove it (Datadog held 30 minutes anyway);
- a `new_value` block with a `window`: remove it (Datadog refused such a rule; it never deployed);
- a `threshold` block with `window: 0` and default signal durations: set `keep_alive: 0` and
  `max_duration: 0`;
- a query no condition uses: use it, or remove it;
- several cases with one unnamed, or two with one name: name each;
- a query now refused: `*:term` in a rule, a second unescaped `:` in a value, `@attr>N` (section 5).

---

## 4. The case condition grammar

```text
condition  = expr ( "THEN" expr )?
expr       = and_expr ( "||" and_expr )*
and_expr   = operand ( "&&" operand )*
operand    = comparison | "(" expr ")"
comparison = query_name ( ">" | ">=" | "<" | "<=" ) ( number | query_name )
```

Traps, each `datadog_condition` unless noted:

- **The query name comes first.** `failed > 3`, never `3 < failed`. The right side is a number or
  another query: `exits > enters`.
- **Name a query the block has**, by its explicit name or its positional `a`, `b`, ….
- **Every query is used.** When the block has any condition, each query must appear in one, on
  either side of a comparison; an unused query is reported at the query (Datadog: "Query b must be
  used at least once in a case").
- **`THEN` orders two conditions** within the window: `failed > 4 THEN success > 0`. Upper case,
  at most once, outside parentheses, each side may use `&&`, `||` and parentheses. Datadog refuses a
  lower-case `then`, a second `THEN`, and `THEN` with `detection.window: 0`.
- **Numbers.** Whole under `threshold`; under `anomaly`, `>` or `>=` with `0.95`, `0.99`, `0.995` or
  `0.999` only.
- **Refused**: `=`, `==`, `!=`, `!`, `and`, `or`, a sign, an exponent, a bare name.
- **`&&` with `||` in one group without parentheses is `datadog_condition_mixed`** (a warning): Datadog
  documents both but not which binds tighter in a condition, and the tenant probes did not settle it.
  A group is the text between a pair of parentheses, or either side of `THEN`. Add parentheses,
  split into two cases, which Datadog tests in order, or keep to one operator.
- The condition is **not** the search syntax: `&&` and `||` belong here, `AND` and `OR` in queries.

---

## 5. Datadog search syntax: idioms and silent traps

A query is a filter: terms and `field:value` clauses joined by `AND`, `OR`, `NOT`, `-` and
parentheses. Datadog publishes no grammar; opentide's engine is written from Datadog's Log Search
Syntax page and held to the queries Datadog itself publishes, to VRL's grammar (Observability
Pipelines), and to 83 probes recorded on a live organisation, each with its rule API and Logs Search
verdict and whether it matched a seeded event.

| Intent | Write | Not |
|---|---|---|
| Attribute | `@evt.outcome:FAILURE`, `@usr.email:alice@example.com` | `evt.outcome:FAILURE` (a dotted bare key searches a **tag**: `datadog_unknown_attribute`, a hint) |
| Tag or reserved attribute | `source:okta`, `service:web`, `env:prod` | `@source:okta` |
| Phrase | `@evt.name:"Console Login"` (straight quotes) | `“Console Login”` (`datadog_curly_quote`: the words are searched separately) |
| One of several | `@evt.name:(ConsoleLogin OR AssumeRole)` | `@evt.name:ConsoleLogin OR AssumeRole` (`datadog_or_free_text`: `AssumeRole` is free text); `@evt.name IN (…)`; `@a:(x OR y or z)` (`datadog_lowercase_operator`) |
| Exclude | `-@usr.email:svc_backup*`, `NOT @level:debug`, `-(…)` | `- @level:debug` (`datadog_detached_operator`); `!@level:debug` (works, `datadog_symbol_operator`); `@level != debug` |
| Contains / wildcard | `@http.url:*wp-admin*`; `*` within a word, `**` across words, `?` one character, `\ ` joins words | `"*wp-admin*"` (`datadog_wildcard_in_phrase`: inside quotes `*` is a literal character) |
| Exists / absent | `@usr.email:*`, `-@usr.email:*` | `_exists_:usr.email` (`datadog_pipelines_only`) |
| Number | `@http.status_code:>=400`, `@http.status_code:[400 TO 499]`, `@duration:>1000000000` (the attribute's own unit) | `@http.status_code>=400` (no colon: `datadog_comparison_without_colon`, an **error**); `@duration:>1s` in a rule (`datadog_duration_in_rule`); `[400 to 499]` (`datadog_range`: `TO` upper case); `[1 TO 5}` (mixed bounds, a warning) |
| Network | `CIDR(@network.client.ip, 10.0.0.0/8, fc00::/7)` | `@network.client.ip:10.0.0.0/8` in a rule (`datadog_cidr_as_value`: compared as text); `CIDR(network.client.ip, …)` or a bad block (`datadog_cidr`) |
| Special characters | Escape with `\`: `@x:\-1`, `foo\!bar`, `@usr.id:system\:serviceaccount\:x`, `@url:http\://x\:8080/y`. `<` and `>` inside a term are literal: `@q:*<script*` is fine | `@x:-1` (an exclusion: `datadog_unescaped_special`); `foo!bar` (`!` reads as NOT: `datadog_unescaped_special`, an error); a second unescaped `:` in a value (`datadog_unescaped_colon`, an error, but in a value group of `tags`: `tags:(env:prod)` is fine) |
| Regular expression | Wildcards | `foo~2`, `foo^2` (`datadog_regex`); `@url:/admin.*/` (`datadog_slash_regex`: `/…/` is literal text) |

The traps that change what a rule matches **without an error** from Datadog:

- **AND binds tighter than OR, and a space is AND.** Recorded in rules and in Logs Search:
  `service:x status:error OR warning` reads as `(service:x status:error) OR warning`, so any log
  with the word `warning` matches. The same inside a value group: `@f:(*.exe OR *.rar *.7z)`.
  Parenthesise every mix (`datadog_mixed_boolean`).
- **`@a:x OR y` searches `y` as free text**, not as a value of `@a` (`datadog_or_free_text`). Write
  `@a:(x OR y)`.
- **Operators are upper case only.** A lower-case `and`, `or`, `not` between field clauses is a
  free-text term ANDed in (`datadog_lowercase_operator`). Between free-text words it is just a
  word and is not reported.
- **`&&`, `||` and `!`.** Standing alone between clauses, both APIs read `&&` and `||` as AND and OR,
  and `!` touching what it negates as NOT; the engine warns (`datadog_symbol_operator`) and suggests
  the word. A space after `!` does not parse. Glued, they are not reliably operators (also
  `datadog_symbol_operator`): `alpha&&beta` between free-text words is AND, but `alpha||beta` is one
  term and `@a:y&&x` matches the value `y&&x`; `@a:x&&@b:y` leaves a second `:` in the value
  (`datadog_unescaped_colon`). Write `AND`, `OR`, `NOT` or `-`, with spaces.
- **Accepted, never matched.** Datadog's rule API takes these, so `--live` passes them, and a rule
  holding one never fires on what it seems to: `@port>400` (an error offline, on purpose),
  `@duration:>1s`, `@ip:10.0.0.0/8`, `/regex/`, `"*foo*"`, curly quotes, `#calculated` fields and
  dotted bare keys (`evt.name:x`). Only the offline engine catches them.
- **Curly quotes are not quotes**, and **`*` inside quotes is not a wildcard**.
- **`-` exclusion is written against what it excludes**; a value starting with `-` must be escaped.
- **Bare dotted keys are tags.** `@` is what makes a path an attribute.
- **Case.** Operators and attribute values are case-sensitive; free-text search is not. Free text
  searches only `message`, `@title`, `@error.message` and `@error.stack`.

### Profiles: `rule` versus `search`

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

### Where the findings appear

`opentide validate` and `opentide validate query --platform datadog` (offline) report the block's
constraint errors and the query errors. The engine's warnings and hints (`datadog_mixed_boolean`,
`datadog_or_free_text`, `datadog_duration_in_rule`, …) and `datadog_condition_mixed` appear in
`opentide lint` (its `queries` check), in MCP `validate_query` and in the editor. A query that does
not parse gets its first syntax error only.

---

## 6. Tenant setup

`opentide setup platforms --datadog` writes `.opentide/configurations/platforms/datadog.toml`:

```toml
[[tenants]]
name = "datadog-eu"
strategies = ["RELEASE", "PREVIEW"]
[tenants.setup]
site = "datadoghq.eu"
api_key = "$DD_API_KEY"
app_key = "$DD_APP_KEY"
tags = ["managed-by:opentide"]
[tenants.setup.notifications]
soc = "@slack-soc-alerts"
```

- `site` is one of `datadoghq.com`, `us3.datadoghq.com`, `us5.datadoghq.com`, `datadoghq.eu`,
  `ap1.datadoghq.com`, `ap2.datadoghq.com`, `uk1.datadoghq.com`, `ddog-gov.com`, `us2.ddog-gov.com`;
  calls go to `https://api.<site>`. `api_url` replaces that base (a new site, a proxy). Anything
  else, such as `app.datadoghq.eu`, is `datadog_site`.
- `api_key` and `app_key` are `$NAME` placeholders, never literal keys. They are sent as `DD-API-KEY`
  and `DD-APPLICATION-KEY`.
- Use a service account's application key scoped to `security_monitoring_rules_read` and
  `security_monitoring_rules_write` (validation needs write), plus `logs_read_data` for
  `opentide query` and for checking searches live. A key that can validate can also delete.
- **Cloud SIEM must be activated** in the organisation: before activation the rules API answers
  `403` whatever the key's scopes.
- `notifications` maps the aliases a case's `notify` names; `tags` are added to every rule.
- `opentide doctor --live` makes one read-only request (`GET` one detection rule).

---

## 7. How opentide deploys

The block's `status` maps to a strategy through `deployment.toml`, as on every platform:

| Strategy | What deploy does on Datadog |
|---|---|
| `INERT` | Nothing |
| `PREVIEW` | Creates or updates the rule **enabled, with no notifications on its cases**, tagged `opentide_strategy:preview` |
| `RELEASE`, `UNIVERSAL` | Creates or updates the rule enabled, with its notifications |
| `DISABLEMENT` | Sets `isEnabled: false`; the rule and its history stay |
| `DELETION` | Deletes the rule. Never a default rule, never a rule whose id it does not hold |

The lifecycle:

1. **Validation first.** Every create and update is first sent to
   `POST /security_monitoring/rules/validation`; a `400` is `datadog_rule_invalid` with Datadog's
   reasons, and nothing changes. Datadog answers in one of three shapes, all read: `{"errors": [...]}`,
   `{"error": {"code", "message", "details": [{"code", "message", "target"}]}}` (the rule API's), and
   `{"title", "detail"}`. Each detail is reported at the block field its `target` names
   (`evaluationWindow` reads `detection.window`, `cases[0].condition` reads `cases.0.condition`),
   reasons joined with `; `.
2. **Create** (no id in `.opentide/states/deployment/`): `POST /security_monitoring/rules`, and the
   returned id is recorded in the rule's shard. Commit the shard: the id is how the next run finds
   the rule. A create that gets no answer or a `5xx` may have created it, so deploy lists the
   organisation's custom rules and matches the tag `opentide_uuid:<uuid>`: one match is recorded as
   the create's id (warning `datadog_create_confirmed`); none sends the create once more, and a
   second unconfirmed create fails with `datadog_create_unconfirmed`; more than one match fails with
   `datadog_rule_duplicated`, naming every id, and records nothing. Deploy sends at most four rules of
   a tenant at once; results, log lines and deployment-state writes follow the plan's order.
3. **Update** (id recorded): `GET` the rule, then `PUT` only if a property opentide writes differs
   from the compiled body (`name`, `isEnabled`, `queries`, `cases`, `options`, `message`, `tags` as a
   set, `groupSignalsBy`, `hasExtendedTitle`). The compare fills in the method options Datadog adds
   when not sent (anomaly `bucketDuration` 300, `learningDuration` 24, `detectionTolerance` 5,
   `instantaneousBaseline: false`, `instantaneousBaselineTimeoutMinutes` 30; new value
   `learningThreshold` 0, `instantaneousBaseline: false`, `instantaneousBaselineTimeoutMinutes` 30)
   and skips an anomaly rule's `evaluationWindow` (Datadog stores 1800 on a new anomaly rule; an
   older one keeps its own). **An unchanged rule is sent nothing** (`rule_unchanged`); an update's
   `--json` row lists the properties that drifted in `changed`. The `PUT` carries the `version` the
   `GET` returned; Datadog answers a stale version with `409` (`ConcurrentModification`):
   `datadog_concurrent_modification`, so deploy again, and find what else edits the rule if it
   repeats. A console edit to one of those properties is a difference, so the next deploy overwrites
   it.
4. **Default rules are never touched.** A recorded id whose rule is `isDefault: true` is refused
   before any write (`datadog_rule_default`): remove the id from the shard.
5. **A recorded rule that is gone** (`404` or `isDeleted`) is created again
   (`datadog_rule_recreated`, reported as the action `create`), or forgotten under `DISABLEMENT` or
   `DELETION` (`datadog_rule_missing`; a `DELETION` row is `skipped`, `already gone from the
   tenant`). Datadog's `404` body does not name the rule, so a wrong `api_url` reads the same:
   before a rule is forgotten, deploy lists the org's custom rules after the `404` (every page), and
   the rule is gone only when that list lacks its id. A list that still holds it, or that fails,
   fails the rule (`datadog_request_failed`) and keeps its id; `isDeleted: true` is gone as read.
6. **Keys and limits.** A `401` or a `403` anywhere stops the tenant with
   `datadog_tenant_unauthorized`: a refused key, or, once the keys are valid, a missing scope or
   Cloud SIEM not activated. DNS, TLS or a timeout is `datadog_tenant_unreachable`. A `429` is waited
   out for the seconds `X-RateLimit-Reset` gives, three resends at most, never for more than 120
   seconds (`datadog_rate_limited`).

What `PREVIEW` means on Datadog, and what it does not:

- **Signals still appear.** Datadog has no mode that runs a rule without creating signals.
- **Notification rules still route signals.** They apply whatever a rule's own notifications say.
  Exclude `opentide_strategy:preview` from the organisation's notification rules, or a preview rule
  can page someone.
- **A CI preview run cannot create rules.** Datadog keeps ids in deployment state, so a CI run other
  than the production job refuses every create, recreations included
  (`deployment_state_unpersisted`), unless the pipeline commits the state itself
  (`--persist-state-externally`). Preview updates rules that already exist; new rules come from the
  production job or a deploy run outside CI.
- **Learning may restart on promotion.** Datadog's docs say a modified rule's learning period
  restarts at day 0. Promotion from `PREVIEW` changes notifications and tags; whether a change to
  only those restarts a `new_value` or `impossible_travel` rule's learning is **(unverified)**.
  Plan the promotion of those methods knowing the baseline may start again as the rule goes live.

Taking over existing rules:

- **Terraform.** A rule managed by Terraform as well is changed back and forth on every run: remove
  it from Terraform's state before opentide takes it over.
- **Adopting a rule made in Datadog.** Write its block, then record its id under
  `platforms.datadog.<tenant>` in `.opentide/states/deployment/<uuid>.json` and commit it before the
  first deploy. Deploy never adopts by name. A default rule cannot be adopted. An older anomaly rule
  may hold a `3600` or `300` window: the block still writes none (or `30m`), and the compare ignores
  the stored one.
- **Rule ids** are stored as Datadog returns them; Datadog documents no format, so none is enforced.

`opentide deploy --dry-run` shows the exact body per tenant (`--json` prints it), an alias as
`<tenant:notifications.ALIAS>` when no tenant is reached.

---

## 8. What each check catches

| Check | Command | Catches |
|---|---|---|
| Block constraints | `opentide validate` | `datadog_method_unsupported`, `datadog_duration`, `datadog_window_order`, `datadog_query_name`, `datadog_measure`, `datadog_detection_option`, `datadog_signal_group_by`, `datadog_condition`, `datadog_severity`, `datadog_case_name`, `datadog_tag`, `datadog_third_party`, `datadog_sequence`, `datadog_schedule`, `datadog_calculated_field`, `datadog_rule_reference` (each at its field path), and the warnings `datadog_condition_mixed` and `datadog_message_template` |
| Offline engine | `opentide validate`, `validate query --platform datadog` for errors; `lint --check queries` and the editor for warnings and hints | Parse errors, `!` in a term, comparisons without a colon, unescaped colons, `*:term` in a rule, regex operators, `CIDR()` arguments, ranges (an open bound in a search); the accepted-but-never-matched forms and silent traps of section 5 |
| Live, a block | `opentide validate query --platform datadog --live` | Each rule compiled per tenant (aliases resolved) and sent whole to `POST /security_monitoring/rules/validation`, which creates nothing. `2xx` passes; `400` is `datadog_rule_invalid` with Datadog's reasons, at the block fields they name; a missing alias fails with `datadog_notification_alias`; any other answer is an error, never a pass |
| Live, a search | `opentide validate query --platform datadog --live --file hunt.datadog` | Each `.datadog` file, on its own, sent to `POST /api/v2/logs/events/search` over the last minute with `page.limit: 1`, on every Datadog tenant. A `200` passes whatever it found; a `400` is `query_rejected` with Datadog's own message (such as `incomplete range query`) at the file's line 1; a `401` or `403` is `authentication_failed` for that tenant, and the next is checked. A `.datadog` file with a rule file, `--uuid` or `--changed` is a usage error |
| Live, a rule's hunts | `opentide validate query --platform datadog --live` | Each `system: datadog` hunt of a rule with a `datadog` block, after the rule, on each tenant the rule's check reaches, through Logs Search as a `.datadog` file; labelled `hunt <n>` by its place in `response.procedure.searches`. A hunt in a rule without a block is checked offline only |

The offline engine is an approximation of a syntax Datadog publishes no grammar for: never report an
offline pass as Datadog's verdict. The reverse holds too: Datadog's validation accepts queries that
never match (section 5), so a `--live` pass does not prove the rule fires. Run `--live` before
`RELEASE` where credentials exist. MCP `validate_query` takes `datadog` (offline; `position: rule`
for a rule's query).

---

## 9. Hunting with `opentide query`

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

---

## 10. Translating from other platforms

Map the **logic**, then the fields. Datadog attribute names depend on the team's pipelines; confirm
each with a search before relying on it.

| Source idiom | Datadog |
|---|---|
| KQL `where A and (B or C)`; SPL `A (B OR C)` | `A (B OR C)`: always parenthesise an OR |
| KQL `Field in ("a", "b")`; SPL `Field IN (a, b)`; Exabeam `field:("a", "b")` | `@field:(a OR b)`, never `@field:a OR b` |
| KQL `Field != "x"`, `not(...)`; SPL `NOT Field=x`; Exabeam `AND NOT field:"x"` | `-@field:x` (no space after `-`) |
| KQL `Field > 400`; SPL `Field>400` | `@field:>400` (the colon first) |
| KQL `contains`, `has`; SPL `*x*`; Exabeam `WLDi("*x*")` | `@field:*x*`. Attribute values are case-sensitive: there is no case-insensitive wildcard function |
| KQL `matches regex`; SPL `rex`, `regex`; Exabeam `RGX(…)` | No regex in the search syntax (`/…/` is literal text): approximate with wildcards and say so in the description, or keep the detection on a platform that has one |
| KQL `isnotempty(F)`; SPL `F=*` | `@f:*`; absent: `-@f:*` |
| KQL `ipv4_is_in_range`; SPL `cidrmatch` | `CIDR(@network.client.ip, 10.0.0.0/8)`, never `@network.client.ip:10.0.0.0/8` |
| A duration comparison (`Duration > 1s`) | The attribute's own unit in a rule (`@duration:>1000000000` for nanoseconds) |
| `summarize count() by user \| where count_ > 10`; `stats count by user \| where count > 10`; Exabeam `threshold: count more_than 10` with `group_by` | `group_by` on the query, `condition: a > 10`, `detection.window` |
| `dcount(x)`; `stats dc(x)`; Exabeam `unique_count` | `count_distinct: "@x"` |
| `sum`, `max` | `sum`, `max` on a numeric attribute; no average |
| Two filters joined on an entity in one window (KQL `join`, SPL `stats … by user` over two conditions) | Two queries with the same `group_by`, condition `a > 0 && b > 0` (co-occurrence), or `a > 0 THEN b > 0` when `a` must come first |
| Exabeam ordered sequences, `correlation.within` | Two conditions in one window: `THEN` within `detection.window`. More, or steps with windows of their own: `method: sequence` (two to ten steps, each `within` of the one before) |
| Exabeam `suppression`, Sentinel alert grouping | `signal.group_by`, `keep_alive`, `max_duration` merge matches into one signal; Datadog suppression rules are outside opentide |
| Lookback longer than a day | Not a threshold window (`1d` maximum). For "new for this entity", use `new_value` with `forget_after` |
| Exabeam context tables, Splunk lookups | Reference tables are outside the block; name the exclusion in the query or the description |
| `index=`, `sourcetype=`, a Sentinel table | `source:<integration>` first, then attributes |

Keep group-by entities equivalent across platforms (`@usr.email` with Sentinel's
`UserPrincipalName` or Exabeam's `user_upn`; `@network.client.ip` with `IPAddress` or `src_ip`) so
the hunt in `response.procedure.searches` lands on the signal's entity.

---

## 11. Anti-patterns

| Anti-pattern | Fix |
|---|---|
| `a OR b c`, or `service:x status:error OR warning` | Parenthesise: `a OR (b c)`, `status:(error OR warning)` |
| `@evt.name:StopLogging OR DeleteTrail` | `@evt.name:(StopLogging OR DeleteTrail)` |
| `and`, `or`, `&&`, `\|\|`, `!` in a query | `AND`, `OR`, `NOT` or `-` |
| `@port>400` | `@port:>400` |
| `@duration:>1s`, `@ip:10.0.0.0/8`, `@url:/admin.*/` in a rule | The attribute's unit; `CIDR(@ip, 10.0.0.0/8)`; wildcards |
| `"*mimikatz*"`, curly quotes from a document | `@<attribute>:*mimikatz*`; straight quotes |
| `evt.name:ConsoleLogin` | `@evt.name:ConsoleLogin` |
| `*:term` or `#calculated` in a rule query | Name the attribute |
| `@url:http://x:8080/y` | Escape the colons: `@url:http\://x\:8080/y` |
| `[443 TO *]` in a hunt or `.datadog` file | `>=443` |
| `3 < failed`; `failed > 1 \|\| ok > 1 && x > 1` | Name first; parentheses, two cases or one operator |
| `condition: a > 5` or `a > 0.9` under `anomaly` | A percentile: `a > 0.95`, `0.99`, `0.995` or `0.999` |
| A condition on a `new_value` or `impossible_travel` case | Remove it |
| A query no condition uses | Use it in a case, or remove it |
| Two cases, one unnamed or both named alike | A distinct name on each |
| Reading `failed > 10 && success > 0` as "failures, then success" | `failed > 10 THEN success > 0`, or say "in the same window" in the description |
| `THEN` with `window: 0`, or lower-case `then` | A window above `0`; upper-case `THEN` |
| A `2h` window with the default `keep_alive` | Raise `keep_alive` and `max_duration` to at least the window |
| `window: 0` with the default `keep_alive` and `max_duration` | Set both to `0` |
| `window` on `new_value`; anything but `30m` on `anomaly` | Remove it |
| `new_value` without `forget_after`, or shorter than `learning` | Set it, at least `learning`: there is no default |
| Spaced tags or a trailing colon (`team identity`, `env:`) | `team:identity`; upper case is fine |
| Relying on `PREVIEW` to keep quiet | Exclude `opentide_strategy:preview` from notification rules |
| Expecting a CI preview run to create a new rule | The production job creates; preview updates |
| Recording a default rule's id to "manage" it | Not possible; write a rule of your own |
| The same rule in Terraform and opentide | One owner: remove it from Terraform's state |
| Deploying again after `datadog_create_unconfirmed` or `datadog_rule_duplicated` without looking | Find the rules tagged `opentide_uuid:<uuid>` in the console; delete the extras, and record the one kept in the shard |
| `.opentide/states/deployment/` not committed | Commit it; deploy never adopts by name |
| Treating a `--live` pass as proof a rule fires | Fix every offline warning too: Datadog accepts forms that never match |

---

## 12. Authoring checklist

- [ ] The behaviour fits one of the six methods, real time or on a `schedule` (not a suppression or a default-rule tune).
- [ ] Block keys checked against the resolved schema, not memory.
- [ ] Every query names `source:` and real `@attributes` (confirmed in Logs Search or the editor); no dotted bare keys.
- [ ] Every OR beside an AND parenthesised; `field:(x OR y)`, never `field:x OR y`; operators upper case; no `&&`, `||` or `!` in queries; straight quotes; no wildcards inside quotes.
- [ ] Comparisons written `@attr:>N`, in the attribute's own unit; addresses through `CIDR()`; colons in values escaped.
- [ ] No `*:term` or `#calculated` in rule queries; no open range bound in hunts.
- [ ] Query names valid and unique, or positional names used consistently; every query used by some condition.
- [ ] One measure per query; `new_value` only with `method: new_value`, with `forget_after` (at least `learning`) and no `window`.
- [ ] Window from the allowed values (`30m` or none under `anomaly`), no longer than `keep_alive`, `keep_alive` no longer than `max_duration`; `window: 0` with signal durations of `0`.
- [ ] Conditions name first, whole numbers under `threshold`, a percentile (`0.95`, `0.99`, `0.995`, `0.999`) under `anomaly`, none under `new_value` and `impossible_travel`; `&&` and `||` grouped by parentheses; `THEN` for order.
- [ ] With more than one case, each has its own name; cases ordered most severe first; severities deliberate; `notify` aliases exist on every target tenant.
- [ ] `signal.group_by` fields appear in the queries' `group_by`.
- [ ] Block tags valid: no space, no trailing `:`, ASCII only (case is kept).
- [ ] Anomaly `bucket`, `learning`, `tolerance` written when Datadog's defaults (5m, 1d, 5) do not fit.
- [ ] `opentide validate` clean, and `opentide lint --check queries` warnings resolved or understood.
- [ ] `validate query --platform datadog --live` run before `RELEASE` where credentials exist, and `.datadog` hunts checked with `--live --file`.
- [ ] A `system: datadog` hunt in `response.procedure.searches` for analyst pivots.
- [ ] Notification rules exclude `opentide_strategy:preview` before the first `PREVIEW` deploy.
- [ ] `deploy --dry-run` reviewed; `.opentide/states/deployment/` committed after deploy.

---

## 13. When unsure

Datadog publishes no grammar for its search syntax and documents neither the condition precedence
nor several limits. opentidehq/specifications records what a live organisation answered:
`specs/platforms/datadog-1.0.md`, `specs/languages/datadog-1.0.md` (version 1.1) and RFC 0027, with
its evidence. Then go to Datadog's pages under `docs.datadoghq.com`: `logs/explorer/search_syntax`,
`security/cloud_siem/detection_rules`, `standard-attributes`, `security/notifications/variables`, and
the v2 Security Monitoring API reference. The probes are of one organisation in December 2026, and
Datadog may change its validation without notice. `--live` (Datadog's own rule validation) outranks
the offline engine on what Datadog refuses, the offline engine outranks `--live` on what never
matches, and both outrank this skill. Never invent syntax to get past a diagnostic.

---

## Backtest

`opentide backtest` counts the alerts a `configurations.datadog` rule would have raised over a past window and holds it to the alert budget; read the `backtest` skill for when to run it and how to read a result. Fidelity **estimated** by default: Logs Aggregate per query and window (counts, not events, so a row has a resolution of one minute), then the signal model: matches per window and group, an open signal kept for `keep_alive` (1 hour by default) up to `max_duration` (1 day). `new_value` and `sequence` rules are estimated too. On a tenant whose `[tenants.backtest]` sets `native_jobs = true` the platform's own historical job replays the rule (**native**): that is the one write a backtest makes, it needs a key that may write rules, and the job is always cancelled and deleted afterwards. When deletion cannot be confirmed the result carries `job_may_remain` and the job is named on standard error: tell the person to delete it. `anomaly`, `impossible_travel`, `from: signals` queries and `third_party` rules are `unsupported`, as is an `HOURLY`, `MINUTELY` or `SECONDLY` recurrence with `INTERVAL` above 1 across a clock change and any recurrence the backtest does not read (`MONTHLY`, `COUNT`, `BYMONTH`, ordinal `BYDAY` and the like): it is named, never approximated. Schedules are read in `schedule.timezone`.

Fidelity is `estimated` here; the platform's calibration on a real tenant is not yet done, so quote the count as a measurement with its fidelity and notes, never as exact. Check the installed engine with `opentide --json info --platform datadog` (`backtest.state`, `backtest.fidelity`).
