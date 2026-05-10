# Jack vs Ash

React Native Expo app for a two-person fitness competition backed by Azure Functions.

## What it exports

The app posts a JSON payload containing:

- `type`, currently `apple-health-data`.
- `user_id`, selected or created from the backend user list.
- `date`, the local calendar date the payload represents.
- `active_energy_kcal`, active calories burned.
- `exercise_minutes`, Apple exercise minutes.
- `stand_hours`, Apple stand time converted to hours.

Example top-level shape:

```json
[
  {
    "type": "apple-health-data",
    "user_id": "Jack",
    "date": "2026-05-04",
    "active_energy_kcal": 642,
    "exercise_minutes": 48,
    "stand_hours": 11
  }
]
```

## Local setup

Use Node `>=20.19.4`; the React Native toolchain used by Expo SDK 54 requires it.

```bash
npm install
npx expo start --dev-client
```

Apple HealthKit does not run inside Expo Go. Build a custom iOS app with EAS:

```bash
npm install -g eas-cli
eas login
eas build --platform ios --profile preview
```

Install the internal build on both iPhones. On first launch, each user completes setup:

- Select an existing user from `GET /users`, or create a user with name, goal weight kg, and average daily calorie target.
- The selected `userID` is stored locally on that phone.
- Once selected, the app loads `GET /app/bootstrap?user_id=<userID>`.
- The main app has tabs for scores, user details, challenge, and export settings.

User details can update `goalWeightKg` and `averageDailyCalorieTarget` with `PATCH /users/{user_id}`. The export settings tab keeps Health permission, manual upload, and auto export controls. API URL and bearer token are not shown in the UI.

## Environment values

`.env` is intentionally ignored by git. `app.config.js` reads the following values and bundles them into the app as defaults:

```env
AZURE_FUNCTION_URL=https://your-function.azurewebsites.net/api
AUTH_TOKEN=optional-bearer-token
```

The app uses those values internally for exports. Users cannot view or edit the Azure Function URL or bearer token in the app UI.

Use `.env.example` as the template for local or EAS environment values; keep the real `.env` file uncommitted.

For mobile apps, values bundled at build time are not true secrets because they can be extracted from the installed app. Treat the bearer token as a revocable app token, or issue separate per-user tokens and validate them in Azure if you need stronger access control.

Enabling auto export also schedules a weekly local notification for Saturday at 9 PM:

> Open the app to ensure clean sync ahead of tomorrow's results

## Azure Function contract

All API calls use the configured Azure API base URL and optional bearer token. If `AZURE_FUNCTION_URL` points at `/api/health-export`, the app derives the `/api` base from it for the other endpoints.

Required endpoints:

- `GET /users`
- `POST /users`
- `PATCH /users/{user_id}`
- `GET /app/bootstrap?user_id=<userID>`
- `GET /challenges/current-or-upcoming`
- `GET /challenges/{challengeID}/leaderboards/latest?kind=week`
- `GET /challenges/{challengeID}/leaderboard-messages?kind=week|month|final`
- `GET /health-export?action=missing-dates&user_id=<userID>&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&todayDate=YYYY-MM-DD`
- `POST /health-export`

The Scores tab shows a running tally from the latest leaderboard endpoint. Historical leaderboard sections show only persisted AI message documents from `leaderboard-messages`, returned either as an array or a wrapper such as `{ "messages": [...] }`, `{ "items": [...] }`, or `{ "rows": [...] }`.

Health export sends:

- Method: `POST`
- Content type: `application/json`
- Optional auth: `Authorization: Bearer <token>` when `AUTH_TOKEN` is configured.

Minimal Python Azure Function handler:

```python
import azure.functions as func
import json

def main(req: func.HttpRequest) -> func.HttpResponse:
    payload = req.get_json()
    rows = payload if isinstance(payload, list) else [payload]

    # Store payload in Cosmos DB, Blob Storage, Table Storage, or your database.
    print(json.dumps({"rows": len(rows)}))

    return func.HttpResponse(
        json.dumps({"ok": True}),
        status_code=200,
        mimetype="application/json",
    )
```

## iOS notes

HealthKit requires a real iPhone, an Apple Developer account, and the HealthKit capability for the app identifier. The Expo config includes the HealthKit plugin and `UIBackgroundModes: ["fetch"]`.

iOS decides when background fetch runs, so exports are automatic but not guaranteed to run at an exact interval or exactly at midnight. When iOS wakes the app, it uploads the last 6 complete local calendar days plus today's partial data as one batch. The Azure API should upsert records by `user_id` and `date`, so today's row can be updated throughout the day.

Use **Sync Missing Dates** after setup to ask Azure which dates are missing or refreshable in Cosmos DB, then upload every date returned by the API. The lookup includes `todayDate` from the phone's local calendar date, so a Saturday evening manual sync can refresh today's partial data up to the current time even if today's row already exists. The earliest manual sync date is configured in [src/manualExportConfig.ts](c:/Users/jlond/Documents/Programming/iOS/health-data-export/src/manualExportConfig.ts).

The Azure Function must support this lookup:

```http
GET /health-export?action=missing-dates&user_id=Jack&startDate=2026-01-01&endDate=2026-05-10&todayDate=2026-05-10
Authorization: Bearer <token>
```

Expected response:

```json
{
  "missingDates": ["2026-04-29", "2026-05-10"]
}
```

The app then uploads every returned date as a list of daily payloads. Past dates are complete local calendar days; today's row is partial through the current time and can be safely upserted repeatedly.
