# Incidents

Lead Desk had six reported problems. Each one is written up below: how it was found, what caused it, and how it was fixed.

## 1. Late-night leads missing from the morning summary

**How I found it**

The digest runs at 9:00 AM IST and is supposed to cover the previous calendar day in India. In `server/lib/digest.js` the window end already used `+05:30`, but the window start was:

```js
const start = new Date(`${ymd}T00:00:00`);
```

That parses as midnight in the **server's local timezone**. The comment in the file assumed Mumbai region meant the clock was IST. AWS Lambda uses UTC unless `TZ` is set. I reproduced this by running the digest window with `TZ=UTC`:

- Digest time: 25 Dec 2026, 9:00 AM IST
- Start became `2026-12-24T00:00:00.000Z` (5:30 AM IST)
- A lead at 1:15 AM IST on 24 Dec was outside the window

Those after-midnight leads were also after the previous day's IST end, so they disappeared from both summaries.

**Cause**

The digest day was not pinned to IST. Start-of-day followed the host timezone, so late-night / after-midnight IST leads fell out of the summary.

**Fix**

`digestWindow()` now builds both ends of yesterday in IST:

- start: `YYYY-MM-DDT00:00:00.000+05:30`
- end: `YYYY-MM-DDT23:59:59.999+05:30`

The "Leads today" counter uses the same IST day range.

**Test**

`test/incidents.test.js` runs the window under `TZ=UTC` and checks that a 1:15 AM IST lead is included in the next morning's digest.

## 2. "Leads today" sometimes dropped back to zero on the live site

**How I found it**

The dashboard reads `GET /api/stats`, which returned an in-memory variable:

```js
let leadsToday = 0;
```

The README says production runs several Lambda copies, and idle copies are frozen and shut down. I started two API instances against the same database. After two enquiries, instance 1 reported `2` and instance 2 reported `0`. That matches "works on the developer's laptop" (one process) and "drops to zero on the live site" (another Lambda copy, or a cold start).

**Cause**

The counter lived in process memory. It was not shared across instances and was lost whenever a copy restarted. `/api/stats` also did not recompute the value from stored leads.

**Fix**

`GET /api/stats` now counts rows in `leads` whose `created_at` falls in the current IST day. Every instance reads the same database, so the number stays stable.

**Test**

The test creates two leads, then starts a second API instance on the same database and asserts both `/api/stats` responses are `2`.

## 3. Leads list took several seconds with a few hundred leads

**How I found it**

`GET /api/leads` loaded the lead rows, then for **each** lead ran two more queries: owner name and notes count. I wrapped `db.prepare` and listed 50 leads: that produced 57 prepares. Production notes say every query is a ~10 ms network round trip to hosted SQLite, so a few hundred leads becomes several seconds. Local SQLite hid the cost because there is no network hop.

**Cause**

N+1 queries on the list endpoint.

**Fix**

The list is now one SQL statement: `LEFT JOIN` users and notes, `GROUP BY leads.id`, and `COUNT(notes.id)`. Owner name and notes count still come back on each row.

**Test**

The test inserts 40 leads, counts `prepare()` calls during `GET /api/leads`, and asserts the list still returns `owner_name` and `notes_count` with only a handful of queries.

## 4. A sales manager could see Accounts team leads

**How I found it**

`server/lib/access.js` documents that a manager sees every lead **in their team**. The code did this instead:

```js
if (user.role === 'admin' || user.role === 'manager') return { where: '1 = 1', params: [] };
```

Managers were treated like admins. Signed in as Ravi Menon (sales manager), `GET /api/leads` returned both `sales` and `accounts` rows. `GET /api/leads/:id` also skipped the team check, so a sales user could open an accounts lead by id.

**Cause**

Managers were not scoped to their team, and the lead detail / note routes did not apply access control.

**Fix**

- Admin: every lead
- Manager: leads for `user.team` only
- Member: same team, and only assigned-to-them or unassigned leads

Lead detail and add-note now return 404 when the signed-in user is not allowed to see that lead.

**Test**

The test signs in as a sales manager, asserts the list contains only sales leads, and asserts opening an accounts lead returns 404. The accounts manager still sees accounts leads.

## 5. After the latest migration, notes on every lead were empty

**How I found it**

Migration `003_notes_content.sql` added `content` and then ran:

```sql
UPDATE notes SET content = body WHERE content IS NOT NULL;
```

`ALTER TABLE ... ADD COLUMN content` leaves existing rows as `NULL`, so that `WHERE` matched nothing. The API then selected `notes.content AS text`, so every old note rendered blank. Seed data had the same shape: `body` was filled and `content` was `NULL`. After seeding locally, all 399 notes had text in `body` and `NULL` in `content`.

Migrations `001`–`003` have already been applied in production, so `003` was left unchanged.

**Cause**

The backfill condition was inverted, and the read path used only the new empty column.

**Fix**

- New migration `004_notes_content_backfill.sql` copies `body` into `content` where `content` is null
- Lead detail reads `COALESCE(notes.content, notes.body)`
- Seed writes both `body` and `content`

**Test**

The test applies migrations through `003`, inserts a note with only `body`, runs the remaining migrations, and asserts the API returns the original note text.

## 6. Thank-you email twice, and the lead appeared twice

**How I found it**

The enquiry form already sent a `submission_id`, but the API ignored it. The Send button also stayed enabled, and the README says mobile users tap Send more than once on slow connections. The handler emailed first, waited on the mailer delay, then inserted. Two overlapping requests produced two emails and two rows. Posting the same payload twice locally created lead ids 56 and 57 and two outbox rows.

**Cause**

No idempotency on `submission_id`, no unique index, email sent before the insert, and the form allowed a second click while the first request was in flight.

**Fix**

- Migration `005_leads_submission_id.sql` adds a unique index on `submission_id` (nulls still allowed for old rows)
- The API returns the existing lead when that `submission_id` is seen again, including after a unique-constraint race
- The thank-you email is sent only after a new lead is inserted
- The form disables Send while the request is in flight and reuses the same `submission_id` until success

**Test**

The test fires two concurrent `POST /api/leads` calls with the same `submission_id` and asserts one lead, one thank-you email, and the same id in both responses.

## 7. Dashboard "Leads today" ignored team access

**How I found it**

After the leads list was scoped by team, the dashboard still called `GET /api/stats` with no user check. Signed in as Ravi Menon (sales manager), the leads list showed only sales rows, but the dashboard counter still showed every team's leads for the day.

**Cause**

`/api/stats` counted all rows in `leads`. It did not use `leadScope()`, so managers and members saw a company-wide total.

**Fix**

`GET /api/stats` now requires a signed-in user and counts only the leads that user can see. The dashboard also shows unassigned/assigned totals, a 7-day IST chart, team mix, and recent leads from the same scoped list.

**Test**

The test signs in as admin, sales manager, accounts manager, and a sales member, and asserts each `leadsToday` / `unassigned` value matches that user's visible leads.
