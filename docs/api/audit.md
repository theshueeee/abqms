---
id: API-AUDIT
title: API — Audit Logs
status: active
parent: docs/SPEC.md
related: [api/_conventions.md, data-model/audit-notification.md, index/business-rules.md, features/F-15-audit-logging.md]
last_verified: 2026-12-21
---

# API — Audit Logs

| Method | Path | Access | Purpose | Feature |
|---|---|---|---|---|
| `GET` | `/audit-logs` | **admin only** | Read the audit trail | `F-15` |

No route writes, updates or deletes entries (`FR-AUDIT-08`), except that deleting
a patient's data clears their IP addresses and registration number (`F-23`). Rows are written only by `recordAudit`
on the server.

## `GET /audit-logs`

**Query parameters** (all optional):

| Name | Format | Meaning |
|---|---|---|
| `date` | `YYYY-MM-DD` | One clinic calendar day (`Asia/Kuala_Lumpur`, UTC+8). Can't be combined with `from`/`to`. |
| `from`, `to` | ISO 8601 with offset | Half-open range `[from, to)` |
| `actor_type` | `patient` · `staff` · `system` | The role filter |
| `module` | `appointments` · `queue` · `walkin` · `authentication` · `user_management` · `account_review` · `patient_data` · `clinic_settings` | Events grouped by prefix (`features/F-15-audit-logging.md`) |
| `event` | one event name | Takes precedence over `module` |
| `actor_id` | UUID | One patient or staff member |
| `page` | integer ≥ 1, default `1` | |
| `page_size` | 1–100, default `20` | |

Entries come newest first (`created_at desc, log_id desc`).

**`200` response:**

```json
{
  "entries": [{
    "log_id": "…", "created_at": "2030-02-10T06:32:01.000Z",
    "actor_type": "staff", "actor_id": "…", "actor_name": "Dr. J. Smith",
    "event": "appointment.book", "module": "appointments",
    "action": "POST", "resource": "/appointments",
    "ip_address": "192.168.1.105", "details": { "appointment_id": "…" }
  }],
  "page": 1, "page_size": 20, "total": 142
}
```

`actor_name` is `"System"` for `system` rows, and `null` when the account no longer exists.
`ip_address` is `null` for `system` rows and for rows written before F-15.

**Errors:** `400` for invalid filters, `401` without a session, `403` for a patient session, `500`
when the read fails.

## Writing (`recordAudit`)

- `FR-AUDIT-01`: every mutating request writes exactly one row, with actor, actor type, event, verb,
  path, client IP and timestamp.
- `FR-AUDIT-02`: writing is **silent and non-blocking**. A failure is logged on the server and
  never reaches the caller (`BR-06`, `NFR-AUD-01`).
- `FR-AUDIT-05`: before the write, `details` loses any key that matches `password`, `token`,
  `secret` or `hash`.
- Retention is indefinite (`OQ-22`, decided 2026-12-21), but IP addresses are cleared after 24 months (`F-24`).
