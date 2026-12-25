# Common Defender errors and forensic lookback

Read with `../SKILL.md` section 9.

| Error pattern | Cause | Fix |
|---|---|---|
| `The query references unknown table` | Table not in tenant schema | Verify against tenant table reference |
| `Failed to resolve column` | Column doesn't exist in this table | Look up correct column |
| `TimeGenerated > ago(7d)` rejected | Wrong time field | Replace with `Timestamp` |
| `Query exceeds the allowed limits` | Too many rows / too long | Add `take`, `summarize`, tighter time filter |
| `Entity 'Machine' must be mapped with between 1 and 4 identifiers` (`'User'` for accounts), on the deploy that enables a rule | A mapping sets five or more fields | Split it in two (`microsoft_defender_entity_identifier`) |
| `Dynamic properties in alertTitle and alertDescription must not exceed 3 fields`, on enable | A fourth `{{Column}}` in the alert title or description | Move the extra columns to `alert.custom_details` (`microsoft_defender_placeholder_limit`) |
| HTTP 429 | Rate limit exceeded | Wait ~65 s; stop if persistent |

## Forensic lookback

| Hunt category | Default lookback | Rationale |
|---|---|---|
| Persistence mechanisms | 30 days | Defender retention cap |
| Lateral movement | 30 days | Active movement |
| Initial access / phishing | 14–30 days | Campaign windows |
| Active C2 beaconing | 7 days | Current state |
| Data exfiltration | 7–14 days | Recent activity, high data volume |

> Defender retention is typically capped at 30 days. Sentinel allows longer lookbacks via the same `Device*` tables ingested through the M365 Defender connector — when 30 days is insufficient, write a Sentinel-side query against the same logical schema.
