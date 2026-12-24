# Datadog case condition grammar

Read with `../SKILL.md` section 4.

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
