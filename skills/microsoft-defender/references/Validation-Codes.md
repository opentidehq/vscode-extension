# Defender block validation codes

Read with `../SKILL.md` section 10.

| Code | Rejects |
|---|---|
| `microsoft_defender_schema` | `schema` other than `platform::microsoft_defender::1.0` |
| `microsoft_defender_frequency` | `schedule.frequency` not `NRT`, `<n>H` or `<n>D` |
| `microsoft_defender_lookback` | `schedule.lookback` malformed, set with `NRT`, shorter than `frequency`, or over 30 days |
| `microsoft_defender_severity` | `alert.severity` outside `Informational`…`Critical` |
| `microsoft_defender_grouping` | `alert.grouping` not `alert_per_event` or `single_alert` |
| `microsoft_defender_custom_details` | `alert.custom_details` not a map of non-blank names to strings |
| `microsoft_defender_custom_details_limit` | more than 20 custom details (Graph refuses a 21st), or names alone over 4 KB (Defender drops every detail from such an alert) |
| `microsoft_defender_placeholder_limit` | more than three distinct `{{Column}}` columns in the alert title or in the description (Graph refuses a fourth when it enables the rule) |
| `microsoft_defender_entity_kind` | an unknown kind under `entities` |
| `microsoft_defender_entity_mapping` | a kind that is not a list, an empty mapping, or a field not of its kind |
| `microsoft_defender_entity_identifier` | a mapping that sets more than four fields |
| `microsoft_defender_action_kind` | an unknown action under `actions` |
| `microsoft_defender_action_target` | an empty action list, an empty target, a field not of its action, or empty `device_groups` |
| `microsoft_defender_isolation_type` | `isolation_type` not `full` or `selective` |
| `microsoft_defender_column` | a blank column name |
| `microsoft_defender_column_not_in_output` | a column the block names (entity field, action column, custom detail, alert `{{Column}}`) that the query's inferred output lacks — case-sensitive, with a suggestion |
| `microsoft_defender_required_columns` | an output that lacks `Timestamp`, `DeviceId`, `ReportId` or another column a custom detection needs |
| `microsoft_defender_scope` | `scope` not a non-empty `device_groups` list |
| `microsoft_defender_incident` | `incident` not `{exclude_from_correlation: <boolean>}` |

`microsoft_defender_no_entities`, `microsoft_defender_impacted_asset_identifier` (a device or account mapping with no strong identifier) and `microsoft_defender_column_type` (an entity mapped from a `dynamic`, `datetime`, `bool` or `timespan` column) are warnings, and `microsoft_defender_unprojected_output` (the query returns columns the block does not use) a note: advisories, never rejections. `validate --strict` and `lint --strict` fail on every warning. `microsoft_defender_custom_details_limit`, `microsoft_defender_placeholder_limit`, the four-field limit and the 30-day lookback are errors since opentide 1.3.0 (the two limits were warnings in 1.2): Graph refuses each when it creates the rule or, for most, only when it first enables it, so a rule deployed disabled can pass and fail later. `microsoft_defender_column_not_in_output` and `microsoft_defender_required_columns` are errors too. The output checks run offline, in `validate`, `lint` and the editor, and report nothing when the engine cannot infer the query's output (an unknown table or function, `evaluate`, `bag_unpack`). Run `opentide explain <code>` for any of them.
