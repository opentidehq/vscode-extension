# Datadog tenant setup

Read with `../SKILL.md` section 6.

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
