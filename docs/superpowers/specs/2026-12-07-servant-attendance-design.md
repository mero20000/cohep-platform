# Servant Attendance — Design

Date: 2026-12-07
Status: Draft — awaiting user review
Scope: `backend/src/modules/attendance`, `backend/prisma`, `frontend/src/app/dashboard/attendance/{mark,insights}`, My Servants rate
Size: project

## 1. Intent and why

Today the attendance module records students only. Nobody records which **servants** were at a class. The My Servants page shows a hard-coded `attendanceRate: 80` ([servants.service.ts:184](../../../backend/src/modules/servants/servants.service.ts)).

The user's reason (their words): record **who was there in this session**, so a **leader or priest can follow up with the servant later on**. This is pastoral follow-up (care), not surveillance or ranking. Everything below is judged by whether it helps a leader notice that a servant has gone quiet and reach out.

## 2. Goals

1. On the Mark screen, whoever is taking the class records which servants were present (Present / Late / Absent / Excused, optional note), in the **same Save** as the students.
2. Leaders and the priest can see, per servant, how often they attend, when they last came, and how many weeks in a row they have missed.
3. Servants who have missed too many weeks in a row surface in a **Needs a check-in** list and trigger an in-app notification to their leaders and the priest.
4. A leader can log "I contacted them" with a note, which clears the servant from the list until their next absence.
5. Replace the hard-coded 80% on My Servants with the real rate.

## 3. Non-goals

- Servants checking themselves in (QR / button). Possible later shortcut on top of this.
- A school-wide servants roll call independent of class sessions (priest meetings, liturgy-only servants). A servant with no class session that day has no record; accepted.
- XP, badges or recognition points from attendance.
- Email or push notifications, mobile app, offline queue, export.
- Showing servant attendance to students or parents.

## 4. Anti-goals (a failure even if it technically works)

- Slowing the Sunday student rush. The common case (everyone present) must cost at most one extra tap; the servants strip must not push the first student below the fold on a 375px phone.
- A leaderboard or public ranking of servants. No ranking, no comparison between servants, nothing shown to peers beyond the current session's chips.
- Silent surprises. Auto-absent (section 7) must never be invisible: if a leader forgot the strip entirely, they must be warned before Finalize, and auto-marked absences must be distinguishable from deliberate ones, so the priest is not alerted about a whole team by accident.

## 5. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Servant records live on each class session; strip on the Mark screen; follow-up in Insights | Only servants tied to a class session that day get a record. Cheapest for the person already taking the roll. |
| B | Separate school-wide servants roll call, ticked by a leader or priest | Covers servants with no class, but an extra step on Sunday and detached from the class. |
| C | Servants self check-in only | Least work, but the servants who need follow-up are exactly the ones who leave no record. |

The user chose A. C's self check-in is a later add-on.

## 6. Data model (additive migration, no changes to existing tables)

**`ServantAttendanceRecord`** — one per (session, servant)
- `id`, `attendanceSessionId` → `AttendanceSession`, `servantId` → `User`, `status` (`present | late | absent | excused`), `note?`, `autoMarked` (bool, default false: true when set by Finalize because the servant was expected but not marked), `recordedBy` → `User`, `recordedAt`, timestamps.
- Unique `(attendanceSessionId, servantId)`. Index on `servantId`.

**`ServantContactLog`** — a log of leader contact, per servant (not per session)
- `id`, `schoolId`, `servantId` → `User`, `contactedBy` → `User`, `note?`, `contactedAt`, `createdAt`.
- Index `(servantId, contactedAt)`.

## 7. Behaviour

**Roster for a session ("expected servants").** Computed on read, not materialised. A servant is expected on a session when they are active, non-deleted, in the school, hold a role in the existing `SERVANT_ROLE_NAMES` (`servant`, `group_leader`, `level_leader`), and their assignment matches the session on **all** of: (1) **group**, via the existing `resolveServantSessionGroupIds` (`metadata.groupId`, falling back to `metadata.gradeId` via `SchoolGrade`); (2) **level**, when both the session and the servant have one they must be equal; (3) **grade**, same rule; (4) **gender**, mirroring how student lists are scoped: if the session owner's `teachingGender` is `male` or `female`, the servant's `teachingGender` must be the same or `both`/unset; if the owner is `both`/unset, any servant matches. The roster is the union of the expected servants, the session's owner, anyone already holding a record, and servants added ad hoc with "+ Add". Each entry is returned with its status or `unmarked`. Level leaders and priests with no group/grade assignment are never expected; they are tracked only when added with "+ Add". `assistant_servant` is not in `SERVANT_ROLE_NAMES` today and is out of scope.

**Which sessions count.** Rates, streaks, the Needs-a-check-in list and notifications count **only records on `completed` sessions**. Draft saves (`scheduled` / `in_progress`) are visible on the Mark screen but never trigger alerts, so a mis-tap on a draft cannot notify anyone. The notification check runs on **Finalize** (including a Re-open and Finalize again). If a later edit changes a finalized status, rates and the list simply recompute; an already-sent notification is not retracted.

**Unmarked servants become absent on Finalize.** Expected servants are listed ready to record. On **Save & Finalize**, every expected servant still `unmarked` is saved as `absent` with `autoMarked = true`, in the same transaction as the finalize. Expected is evaluated at Finalize time (so a servant whose assignment changed mid-day follows the current rule). Plain **Save** (draft) never creates absences. The existing finalize confirm shows a line "N servants not marked will be recorded absent: names…" (no extra step). **Safety net:** if *no* servant at all was marked, the confirm becomes explicit ("You haven't recorded any servants. All N will be recorded absent."), and Finalize proceeds only if the leader confirms it. Auto-marked records show an "auto" tag in history and in the strip after Re-open. On Re-open the auto-marked records stay editable; marking a servant present clears `autoMarked`. Re-finalizing applies the rule again to anyone still unmarked. `excused` is never automatic.

**Saving.** The existing `POST /attendance/sessions/:id/mark` gains an optional `servantRecords: [{servantId, status, note?}]`, saved in the same transaction as the student records so one Save is atomic. Finalize locks both. Completed sessions render read-only; Re-open unlocks both.

**Rate.** `(present + late) / (present + late + absent)` over recorded sessions in the last 12 weeks; excused and unrecorded excluded. Shown as "n of m" next to the percentage so small samples aren't misleading.

**Missed streak.** Consecutive most-recent recorded (completed-session) records with status `absent`; `excused` is skipped (neither breaks nor extends it); `present`/`late` break it. It is a **count of classes, not calendar weeks**, and the UI labels it honestly ("missed last 2 classes"), never "weeks". Gaps (holidays, cancelled classes, classes where nobody marked servants) are simply not counted.

**Needs a check-in.** Streak ≥ 2 (constant `SERVANT_ABSENCE_THRESHOLD = 2`), **and** the most recent absence is within the last 6 weeks (so an old streak with nothing recorded since does not linger), **and** no `ServantContactLog` after the date of that most recent absence.

**Notification.** On Finalize, if a servant recorded absent in this session has now reached the threshold, send an in-app notification (bilingual EN/AR, type `servant_absence`, same style as the existing student `absence_cascade`). Recipients are resolved from the **servant's own assignment** (their resolved group(s) and `metadata.levelId`), not the session's ids, so substitutes added with "+ Add" still reach their real leaders: group leaders of that group, level leaders of that level, and priests in the school. Auto-marked absences count towards the streak and alert like any other absence (the explicit confirm above is the guard). If nobody matches, nothing is sent and nothing errors. At most one per servant per 7 days. Fire-and-forget, never blocks the finalize.

**Insights coverage.** The Servants tab and My Servants enumerate **all in-scope servants** (from the user table, scoped per section 8), not only those who have records. A servant with no completed-session records shows "No records yet" instead of a number, so a servant who has gone fully quiet is still visible. My Servants shows "—" in place of the old 80%.

**Who can mark.** Anyone who can mark the session can set any servant's status on it, including their own and a peer's. Edits by someone else are allowed; `recordedBy` / `recordedAt` are updated and the change is written through the existing audit service. The Mark-screen prefill is the **logged-in user**, only if they are on that session's roster (so an admin or priest opening the screen is not marked present).

## 8. Who sees what (server-enforced)

| Role | Mark servants on a session | Insights › Servants + follow-ups |
|---|---|---|
| servant / assistant_servant | Yes, for sessions they can already mark; sees chips for that session only | Own record only |
| group_leader | Yes | Servants of own group; can log follow-ups |
| level_leader | Yes | Servants of own level; can log follow-ups |
| priest, principal, admin, super_admin | Yes | Whole school; priest/admin/super_admin can log follow-ups |

Follow-up notes are visible to leaders and the priest only, never to the servant concerned. (This visibility table is my proposal; the user was asked and replied only with "Option A", so confirm on review.) Note the existing role matrix has no row-level scoping for students; servant data is more sensitive, so scoping here must be enforced in the service, not just hidden in the UI.

## 9. UI

**Mark screen — servants strip** (above the student list, below the page header):
- One chip per servant on the roster, each 44px high, with an icon and text (never colour-only), `aria-pressed`, focus ring per the existing design.
- Tap a chip = Present. A small caret on the chip opens a sheet with Late / Absent / Excused and a note field.
- The person taking the class is prefilled as Present in the client (dirty state, saved on first Save).
- "All present" button in the strip header. "+ Add" opens a name search for substitutes.
- When every expected servant is marked, the strip collapses to one line ("Servants 3/3 ✓"); tap to expand.
- Bilingual, RTL-aware; read-only when the session is completed.

**Insights › Servants tab:**
- Top: **Needs a check-in** cards (name, group, "missed 3 weeks", last attended, [Contacted] button opening a note field).
- Below: filterable list (group / level) with rate, last attended, current streak.
- Tap a servant: history drawer with recent sessions and the contact log.

**My Servants page:** replace the placeholder with the real rate from the same calculation.

## 10. API (all in the attendance module)

- `GET /attendance/sessions/:id` — adds `servantRoster`.
- `POST /attendance/sessions/:id/mark` — optional `servantRecords`.
- `GET /attendance/servants/roster-search?q=` — id + name only, school-wide, used by "+ Add". Needed because the existing servants list scopes servants to their own group, which would hide substitutes from other groups.
- `GET /attendance/servants/summary?groupId&levelId` — rates, streaks, needs-check-in; scoped per section 8.
- `GET /attendance/servants/:id/history`
- `POST /attendance/servants/:id/follow-ups`

## 11. Constraints

- Additive migration only; deploy backend (Render) before frontend (Vercel), both off `main`. Frontend must tolerate a backend without `servantRoster` (hide the strip).
- Reuse `http-client` school auto-injection, the existing marking-state hook pattern and `MarkSummaryBar`; do not fork the Mark screen.
- 375px layout, WCAG AA targets, EN/AR strings via `t(en, ar)`.
- Soft-deleted sessions' servant records must be excluded from rates; builder to check how `deleteSession` treats student records and mirror it.

## 12. Calls I made (check these)

- Roster uses the existing group-then-grade resolver and `SERVANT_ROLE_NAMES`; level leaders and priests are not "expected" anywhere, only tracked when added with "+ Add"; `assistant_servant` out of scope.
- Only completed sessions count; notifications fire on Finalize, not on draft saves; sent notifications are never retracted.
- Threshold of 2 **classes** (not weeks); alert only if the latest absence is under 6 weeks old; 12-week rate window; 7-day notification dedupe.
- Notification recipients come from the servant's own assignment, not the session's.
- Excused neither breaks nor extends a streak.
- Unmarked expected servants become absent on Save & Finalize (user's explicit rule), tagged `autoMarked`; Save (draft) never does. I added a safety net the user did not ask for: an explicit confirm when nobody was marked at all. Servants with no records at all show "No records yet", not a number.
- Follow-up notes hidden from the servant concerned; follow-ups can be logged by group/level leaders (own scope), priest, admin and super_admin; principal is view-only.
- Anyone who can mark a session can mark any servant on it, audited.
- Prefill is the logged-in user, only if on the roster.
- Servants-strip tap = Present, caret for the other statuses (a refinement of the "tap cycles" sketch shown earlier).

## 13. Left to the builder

Exact table/column naming within Prisma conventions, migration file, DTO validation, test layout, sheet vs popover for the status picker, copy wording (EN/AR), handling of a servant who appears on two sessions on the same day when computing streaks, and whether the threshold becomes a `SystemConfig` key later.
