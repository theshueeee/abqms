---
id: API-ANALYTICS
title: API — Analytics
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, index/roles-and-rbac.md, features/F-13-analytics.md]
last_verified: 2026-12-22
---

# API — Analytics

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/analytics/dashboard` | **admin only** | Every figure on the Reports page | `F-13` |

Formulas, windows and rounding are defined once, in `features/F-13-analytics.md` § Definitions.

## `GET /analytics/dashboard`

**Query parameters:**

| Name | Format | Meaning |
|---|---|---|
| `date` | `YYYY-MM-DD`, optional | Day D, a clinic calendar day (`Asia/Kuala_Lumpur`). Defaults to today on the clinic clock. |

The request is read-only and is not audited.

**`200` response** (all dates are `YYYY-MM-DD` clinic days; instants are ISO 8601 UTC):

```json
{
  "date": "2030-02-13",
  "week": { "start": "2030-02-11", "end": "2030-02-17" },
  "window": { "start": "2030-01-21", "end": "2030-02-17" },
  "kpis": {
    "walk_ins": { "count": 47, "baseline_avg": 42.0, "delta_pct": 12 },
    "no_show": { "rate": 8.3, "no_shows": 1, "due": 12, "target": 5 },
    "avg_wait": { "minutes": 22, "compare_date": "2030-02-12", "compare_minutes": 25, "delta_minutes": -3 },
    "suggested_accounts": { "count": 3 }
  },
  "daily_volume": [
    { "date": "2030-02-11", "weekday": 1, "total": 30, "online": 8, "walk_in": 22, "no_shows": 1 }
  ],
  "visits_by_doctor": {
    "total": 142,
    "doctors": [{ "doctor_id": "…", "name": "Dr. Aisha Rahman", "visits": 80 }]
  },
  "cancel_vs_reschedule": [
    { "week_start": "2030-01-21", "cancellations": 4, "reschedules": 6 }
  ],
  "peak_hours": {
    "hours": [8, 9, 10, 11, 12, 13, 14, 15, 16],
    "max": 42,
    "rows": [{ "weekday": 1, "counts": [24, 42, 35, 28, 5, 9, 7, 4, 1] }]
  },
  "overrides": [
    { "staff_id": "…", "name": "Nur Izzati", "count": 2, "last_override_date": "2030-02-12" }
  ]
}
```

- `weekday` is ISO: `1` = Monday … `7` = Sunday.
- `daily_volume` and `peak_hours.rows` always hold Monday to Friday, plus Saturday or Sunday only when
  that day has data. `cancel_vs_reschedule` always holds exactly 4 weeks, oldest first.
- `delta_pct` is `null` when the baseline is 0. `avg_wait.minutes` and every `compare_*`/`delta_*` field are
  `null` when there is no data to compare.
- **Empty period:** every count is 0, `rate` is `0.0`, the lists are zero-filled as above, and
  `visits_by_doctor.doctors` and `overrides` are empty arrays. It is never an error.
- **Aggregates only (`FR-AN-05`):** the only identifiers are doctor and staff ids and names. No patient
  name, IC, email, phone or patient id is ever returned.

**Errors:** `400` when `date` is malformed or not a real calendar day; `401` without a session; `403` for
a patient session; `500` when the read fails.

## Performance (`OQ-22`, F-13 note)

One request runs aggregate queries only (`groupBy` and grouped SQL) in parallel and never loads
per-patient rows. Every query is bounded: the window is 28 days, the baseline adds 4 single days, and the
wait comparison looks back at most 28 days. There is no caching.
