# Translating KQL, SPL and Exabeam rules to Datadog

Read with `../SKILL.md` section 10.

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
