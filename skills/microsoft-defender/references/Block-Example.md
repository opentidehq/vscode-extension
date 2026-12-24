# A complete `configurations.microsoft_defender` block

Read with `../SKILL.md` section 10.

```yaml
configurations:
  microsoft_defender:
    schema: platform::microsoft_defender::1.0
    status: STAGING
    query: |
      DeviceProcessEvents
      | where FileName =~ "powershell.exe" and ProcessCommandLine has "-enc"
      | project Timestamp, DeviceId, ReportId, DeviceName, AccountSid, AccountName,
          AccountDomain, ProcessCommandLine
    schedule:
      frequency: 1H
      lookback: 4H  # beta-only
    alert:
      severity: High
      recommendation: Decode the command line and review the device timeline.
      techniques: [T1059.001]
      custom_details:
        CommandLine: ProcessCommandLine
      grouping: single_alert  # beta-only
    entities:
      hosts:
        - device_id: DeviceId
          name: DeviceName
      accounts:
        - sid: AccountSid
          name: AccountName
          nt_domain: AccountDomain
    actions:
      initiate_investigations:
        - device_id: DeviceId
    scope:
      device_groups: [Tier 0]
    incident:  # beta-only
      exclude_from_correlation: false
```
