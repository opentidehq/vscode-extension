# How opentide deploys to Datadog — lifecycle and pull-request staging

Read with `../SKILL.md` section 7; section numbers below are that file's.

## Lifecycle

The lifecycle:

1. **Validation first.** Every create and update is first sent to
   `POST /security_monitoring/rules/validation`; a `400` is `datadog_rule_invalid` with Datadog's
   reasons, and nothing changes. Datadog answers in one of three shapes, all read: `{"errors": [...]}`,
   `{"error": {"code", "message", "details": [{"code", "message", "target"}]}}` (the rule API's), and
   `{"title", "detail"}`. Each detail is reported at the block field its `target` names
   (`evaluationWindow` reads `detection.window`, `cases[0].condition` reads `cases.0.condition`),
   reasons joined with `; `.
2. **Create** (no id in `.opentide/states/deployment/`, and no rule holding the marker: see
   *Pull-request staging* below): `POST /security_monitoring/rules`, and the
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
5. **A recorded rule that is gone** (`404` or `isDeleted`) is looked up by its marker and a copy
   found is adopted; with none it is created again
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

## Pull-request staging

From the release after opentide 1.4.1, a pull request's `PREVIEW` job creates rules as well as
updating them.

- **Marker.** The tag `opentide_uuid:<uuid>`, matched as a whole tag, trimmed, in exact case. Do not
  remove or rewrite it in Datadog.
- **Find before create.** A rule with no recorded id is looked up by that tag among the
  organisation's custom rules (`GET /api/v2/security_monitoring/rules`, every page of 100, one
  listing per tenant per run). None: created. One: adopted, then updated (or disabled or deleted,
  as the status says) and its id recorded (`datadog_rule_adopted`, `adopted: true` in `--json`).
- **Several** rules with the tag fail the rule (`datadog_rule_duplicated`): nothing is written until
  all but one are deleted on the tenant.
- **A failed listing**, or one short of the total Datadog counts, fails the rule
  (`datadog_rule_lookup_failed`) and never leads to a create.
- **Closed unmerged.** `opentide deploy retire-staging` deletes the staging copy of a pull request
  closed without merging, from the pull request's inflight id record, after reading the rule by its
  id and checking it carries the marker: a copy without the marker is left, and one the tenant no
  longer holds counts as deleted.

Taking over existing rules:

- **Terraform.** A rule managed by Terraform as well is changed back and forth on every run: remove
  it from Terraform's state before opentide takes it over.
- **Adopting a rule made in Datadog.** Write its block, then record its id under
  `platforms.datadog.<tenant>` in `.opentide/states/deployment/<uuid>.json` and commit it before the
  first deploy, or add the tag `opentide_uuid:<uuid>` to it in Datadog. Deploy never adopts by name.
  A default rule cannot be adopted. An older anomaly rule
  may hold a `3600` or `300` window: the block still writes none (or `30m`), and the compare ignores
  the stored one.
- **Rule ids** are stored as Datadog returns them; Datadog documents no format, so none is enforced.
