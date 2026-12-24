# Datadog block examples

Read with `../SKILL.md` section 3; section numbers below are that file's.

## A complete threshold block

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

## One block per method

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

### Defaults of the anomaly method

Under `anomaly`, Datadog fills in what the block leaves out: `bucket` 5 minutes (300 s), `learning`
1 day (24 h), `tolerance` 5. opentide sends only what the block writes, and its drift compare knows
these defaults, so a rule that leaves them out deploys unchanged. The exact effect of
`detect_ip_transitions` is **(unverified)**.
