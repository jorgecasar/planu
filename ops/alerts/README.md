# Alerts as code (HU-666)

Cloud Monitoring policies live here as JSON; they are applied by hand with
`gcloud`. Nothing in this folder runs in CI or touches the cloud by itself.
Sentry has no repo-side config, so its rules are listed below.

## What the owner must supply

| Parameter | Used by | How to get it |
| --- | --- | --- |
| `PROJECT_ID` | all commands | Firebase/GCP project id (the functions use `GCLOUD_PROJECT`) |
| `CHANNEL_ID` | Monitoring policies | `gcloud beta monitoring channels list --project "$PROJECT_ID"` (create an email channel first if none exists); the full name is `projects/$PROJECT_ID/notificationChannels/<id>` |
| `BILLING_ACCOUNT_ID` | budget | `gcloud billing accounts list` (format `XXXXXX-XXXXXX-XXXXXX`) |
| `BUDGET_AMOUNT` | budget | Monthly amount in EUR. No budget is defined in ADR 0024 (it only covers the AI usage report), the owner decided 10 EUR per month |

Policies carry no channel and no project id on purpose; the channel is passed
on the command line.

## Policies

| File | Fires when |
| --- | --- |
| `functions-error-logs.json` | any log entry with `severity>=ERROR` from Gen2 functions (`resource.type="cloud_run_revision"`) in `europe-west1`. Functions call `logger.error(message, asError(cause))`, so Error Reporting groups the same entries. Notified at most once per hour |
| `functions-ai-error-rate.json` | more than 10% of `generateWithCloudAi` requests (Cloud Run service `generatewithcloudai`) answer 5xx for 10 minutes. 4xx (auth, App Check, daily cap) are expected and do not count. With very low traffic the ratio is noisy; adjust `thresholdValue` / `duration` once there is real data |

## Validate (no cloud access)

```sh
npm run test --workspace apps/functions -- alerts-config   # JSON parses, required keys, region, no ids
for f in ops/alerts/*.json; do node -e 'JSON.parse(require("fs").readFileSync(process.argv[1]))' "$f" && echo "ok $f"; done
```

The test checks `displayName`, `combiner`, `enabled`, `conditions`, the pinned
region and that no channel or project id is hardcoded. It cannot prove that
Monitoring accepts the policy; the first real `create` is the final check.

## Apply

```sh
export PROJECT_ID=...   CHANNEL_ID=...
CH="projects/$PROJECT_ID/notificationChannels/$CHANNEL_ID"
for f in ops/alerts/functions-error-logs.json ops/alerts/functions-ai-error-rate.json; do
  gcloud alpha monitoring policies create --project "$PROJECT_ID" \
    --policy-from-file "$f" --notification-channels "$CH"
done
```

Run it once: `create` makes a new policy each time. To change one, find it with
`gcloud alpha monitoring policies list --project "$PROJECT_ID"` and use
`policies update POLICY_NAME --policy-from-file ...`.

## Budget (50 / 90 / 100 %)

```sh
export BILLING_ACCOUNT_ID=XXXXXX-XXXXXX-XXXXXX   BUDGET_AMOUNT=10
gcloud billing budgets create --billing-account "$BILLING_ACCOUNT_ID" \
  --display-name "planu monthly budget" \
  --filter-projects "projects/$PROJECT_ID" \
  --budget-amount "${BUDGET_AMOUNT}EUR" \
  --threshold-rule percent=0.5 \
  --threshold-rule percent=0.9 \
  --threshold-rule percent=1.0 \
  --notifications-rule-monitoring-notification-channels "$CH"
```

A budget only notifies; it does not stop spending. If the flags differ in your
gcloud version, check `gcloud billing budgets create --help`. Needs the Billing
Account Costs Manager role (or Administrator) and the Cloud Billing Budget API.

## Sentry (create by hand in the Sentry UI)

Project: the web app (`apps/web/src/infrastructure/sentry/`). Sentry only runs
after consent, so silence is not proof of no incident. Alerts > Create Alert >
Issues, environment `production`, action: notify the owner's email/team:

1. **New issue in production**: When "A new issue is created" and environment
   is `production`.
2. **Spike in events**: Metric alert on "Number of errors" for
   `environment:production`, critical when above a threshold over 1 hour (start
   at about 10x the normal hourly count) or use "Change in events vs. one day
   ago" > 200%.
3. **Regression**: When "The issue changes state from resolved to unresolved"
   (a resolved issue comes back), environment `production`.

Optionally, a fourth rule filtered by the fixed `context` tag (for example
`ai-cover-upload`) for handled failures the app reports on purpose.
