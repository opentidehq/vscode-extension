# PowerQuery function reference

Read with `../SKILL.md` section 4.

| Function | Purpose | Example |
|---|---|---|
| `count()` | Event count | `group n = count() by user.name` |
| `estimate_distinct(field)` | Distinct count, exact for small sets | `group host_count = estimate_distinct(endpoint.name) by user.name` |
| `min(field)` / `max(field)` | Range bounds | `group first_seen = min(timestamp) by user.name` |
| `sum(field)` / `avg(field)` | Arithmetic | `group total_bytes = sum(bytes) by user.name` |
| `min_by(a, b)` / `max_by(a, b)` | `a` where `b` is smallest or largest | `group last_ip = max_by(src.ip.address, timestamp) by user.name` |
| `split(field, delim)` | String to array | `array_get(split(user, "@"), 0)` |
| `geo_ip_country(ip)` | IP to country | `geo_ip_country(src.ip.address)` |
| `geo_ip_location(ip)` | IP to lat/lon | `geo_ip_location(src.ip.address)` |
| `geo_distance(loc1, loc2)` | Distance in km | `geo_distance(geo_ip_location(a.ip), geo_ip_location(b.ip))` |
| `running_sum(n)` | Running total | `running_sum(1)` for row numbering |
| `abs(n)` | Absolute value | `abs(b.timestamp - a.timestamp)` |
| `parse "pattern" from field` | Field extraction | `parse "User: $user$" from message` |
| `columns` | Field projection | `columns timestamp, user.name, src.ip.address` |
| `sort` | Ordering | `sort -count` (descending) |
| `join` | Cross-stream join, the first command | `join a=(...), b=(...) on key` |

## What SentinelOne refuses

`opentide validate` reports each of these in a hunt (opentide 1.5.0 and later).

| Wrong | Code | Write |
|---|---|---|
| `\| head 10`, `\| dedup x` | `s1ql_unknown_command` | `\| limit 10`, `\| group n = count() by x` |
| `\| sort n desc` | `s1ql_sort_direction` | `\| sort -n` |
| `\| columns *` | `s1ql_columns_star` | Name the columns |
| A filter, then `\| join` or `\| union` | `s1ql_command_position` | Put the filter in each branch |
| `\| let a = 1 \| let a = 2` | `s1ql_duplicate_let` | A new name |
| `first(x)`, `last(x)` with no `sort` before | `s1ql_first_last_without_sort` | `min_by(x, timestamp)`, `max_by(x, timestamp)` |
| `let known = (user = *)` | `s1ql_presence_in_expression` | `user != null` |
| `x in (… \| …)` after `group`, `sort` or `limit` | `s1ql_subquery_position` | Filter with it before them |
| `countDistinct(x)` | `s1ql_unknown_function` | `estimate_distinct(x)` |

`opentide explain <code>` gives the rest. The check reads no tenant: a missing lookup table or a column a stage no longer has only shows when the hunt runs (`opentide query --platform sentinel_one`).
