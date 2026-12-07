# Servant Attendance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record which servants attended each class session (expected servants listed ready to mark, unmarked ones become absent on Save & Finalize), so leaders and the priest can follow up with servants who miss.

**Architecture:** Two additive Prisma tables (`ServantAttendanceRecord`, `ServantContactLog`). A new `ServantAttendanceService` in the attendance module owns roster, save, auto-absent, notifications and insights; pure rules (expected-servant matching, rate/streak/needs-check-in) live in one dependency-free util file. `AttendanceService` calls it from `getSessionById`, `markAttendance` and `updateSession`. The Mark screen gets a servants strip; Insights gets a Servants tab.

**Tech Stack:** NestJS + Prisma (Postgres) + Jest (backend, `cd backend && npx jest <path>`); Next.js + Vitest + Testing Library (frontend, `cd frontend && npx vitest run <path>`).

**Spec:** `docs/superpowers/specs/2026-12-07-servant-attendance-design.md` (read it first; section numbers below refer to it).

**Execution note:** the working tree on `fix/assessment-delete-cascade` has many unrelated uncommitted files. Execute in a fresh worktree/branch off `main` (`feat/servant-attendance`), and `git add` only the files each task names.

## Global Constraints

- Statuses are exactly `present | late | absent | excused` (stored lower-case strings; `unmarked` exists only in API/UI, never stored for servants).
- `SERVANT_ABSENCE_THRESHOLD = 2` classes; `RATE_WINDOW_WEEKS = 12`; `STALE_ABSENCE_WEEKS = 6`; notification dedupe `7` days.
- Rates, streaks, needs-check-in and notifications count **only records on `completed`, non-deleted, `class`-type sessions** (current `main` also has liturgy/event session types and a legacy `recorded` status; they never count — reuse the existing `CLASS_SESSION_FILTER` in `attendance.service.ts`). `excused` neither breaks nor extends a streak. Plain Save never creates absences; only Save & Finalize does.
- Expected servants = active, non-deleted, same school, role in `['servant','group_leader','level_leader']`, matching the session on group (via the existing group-then-grade resolution), level (equal when both set), grade (equal when both set), gender (owner `teachingGender` of `male`/`female` requires servant `teachingGender` equal or `both`/unset).
- Visibility (spec §8): school-wide = `priest`, `principal`, `admin`, `super_admin`; `group_leader` = servants resolving to own group; `level_leader` = servants with `metadata.levelId` equal to own; plain `servant` = own record only. Follow-ups may be logged by leaders (in scope), `priest`, `admin`, `super_admin`; `principal` is view-only. Follow-up notes are never returned to the servant they concern.
- Every user-facing string is bilingual via the page's `lang === 'ar' ? … : …` pattern, RTL-safe (`start/end` utilities), touch targets `min-h-[44px]`, icon + text (never colour-only), `focus-visible:ring-2 ring-gold-500`.
- Additive migration only; frontend must hide the strip when the API response has no `servantRoster` (older backend). Deploy backend before frontend.
- Commit messages end with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

- A servant with no group/grade assignment (level leader, priest) is never listed as expected and never auto-absented, but a ticked "+ Add" substitute is recorded normally.
- Pressing Finalize twice, or Re-open then Finalize again, never duplicates records, never overwrites a manually marked servant, and keeps an auto-absent servant who was later marked present as present.
- A servant who became inactive/soft-deleted between start and Finalize is not auto-absented.
- `servantRecords` containing a user from another school, or a non-servant id, is rejected (400) and saves nothing (including the students in the same request).
- A viewer asking for `/attendance/servants/:id/history` for a servant outside their scope gets 403, and a servant never sees follow-up notes even about themselves.

Each line has its test in Task 3, 4, 5 or 6 below.

---

### Task 1: Prisma models and migration

**Files:**
- Modify: `backend/prisma/schema.prisma` (add models after `AttendanceRecord`, ~line 862; add back-relations on `User`, `School`, `AttendanceSession`)
- Create: `backend/prisma/migrations/20261207000000_servant_attendance/migration.sql`

**Interfaces:**
- Naming note: the spec calls the contact-log table `ServantFollowUp`, but a model of that name already exists (per-student follow-up checklist used by the dashboard). The new one is therefore named `ServantContactLog` everywhere in code; API routes and UI keep the word "follow-up".
- Produces: Prisma models `ServantAttendanceRecord { id, attendanceSessionId, servantId, status, note?, autoMarked Boolean @default(false), recordedBy, recordedAt, createdAt, updatedAt }` mapped to `servant_attendance_records`, `@@unique([attendanceSessionId, servantId])`, `@@index([servantId])`; `ServantContactLog { id, schoolId, servantId, contactedBy, note?, contactedAt @default(now()), createdAt }` mapped to `servant_contact_logs`, `@@index([servantId, contactedAt])`. Relations: record → `AttendanceSession` (`onDelete: Restrict`, mirroring `AttendanceRecord`), `servant` / `recorder` → `User`; follow-up → `School`, `servant` / `contactor` → `User`. Back-relation field names: `AttendanceSession.servantAttendanceRecords`, `User.servantAttendanceRecords` (as servant, relation name `ServantAttendanceServant`), `User.servantAttendanceRecorded` (`ServantAttendanceRecorder`), `User.servantContactLogs` (`ContactLogServant`), `User.servantContactLogsLogged` (`ContactLogContactor`), `School.servantContactLogs`.

- [ ] **Step 1:** Add the two models and back-relations following the style of `AttendanceRecord` (`@map` snake_case columns, `@@map` table names).
- [ ] **Step 2:** Hand-write `migration.sql` (CREATE TABLE, unique/index, FKs) in the style of `20260919000000_attendance_level_optional_add_grade/migration.sql`.
- [ ] **Step 3:** Run `cd backend && npx prisma validate && npx prisma generate`. Expected: "The schema … is valid" and a generated client exposing `prisma.servantAttendanceRecord` and `prisma.servantContactLog`. A local Postgres accepts connections on `/tmp:5432` and `backend/.env` does not exist: create a scratch database for the check (and drop it afterwards) rather than touching any existing one. Also run `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --exit-code` against a shadow DB; expected exit 0 (no drift).
- [ ] **Step 4: Commit** `feat(attendance): add servant attendance tables` (schema + migration only).

---

### Task 2: Pure rules (`servant-attendance.util.ts`)

**Files:**
- Create: `backend/src/modules/attendance/servant-attendance.util.ts`
- Test: `backend/src/modules/attendance/servant-attendance.util.spec.ts`

**Interfaces:**
- Produces (all exported):
  - constants `SERVANT_ROLE_NAMES = ['servant','group_leader','level_leader'] as const`, `RECORDABLE_ROLE_NAMES = [...SERVANT_ROLE_NAMES, 'priest'] as const` (roles that may hold a servant attendance record, e.g. via "+ Add"; expected-servant matching uses `SERVANT_ROLE_NAMES` only), `SERVANT_ABSENCE_THRESHOLD = 2`, `RATE_WINDOW_WEEKS = 12`, `STALE_ABSENCE_WEEKS = 6`, type `ServantStatus = 'present'|'late'|'absent'|'excused'`.
  - `interface ServantRecordLite { status: ServantStatus; sessionDate: Date }`
  - `interface ServantStats { rate: number | null; attended: number; counted: number; recordCount: number; lastAttendedAt: Date | null; lastAbsentAt: Date | null; missedStreak: number }`
  - `computeServantStats(records: ServantRecordLite[], now: Date): ServantStats` — `rate` = rounded `(present+late)/(present+late+absent)*100` over records within the last `RATE_WINDOW_WEEKS` (excused excluded; `null` when `counted === 0`); `recordCount` = all records passed (any age); `missedStreak` = from newest record backwards: skip `excused`, count `absent`, stop at `present`/`late`; `lastAbsentAt` = date of the newest `absent`; `lastAttendedAt` = newest `present`/`late`.
  - `needsCheckIn(stats: ServantStats, lastFollowUpAt: Date | null, now: Date): boolean` — `missedStreak >= SERVANT_ABSENCE_THRESHOLD` AND `lastAbsentAt` within `STALE_ABSENCE_WEEKS` of `now` AND (`lastFollowUpAt` null OR `lastFollowUpAt < lastAbsentAt`).
  - `interface ServantAssignment { groupIds: string[]; levelId?: string | null; gradeId?: string | null; teachingGender?: string | null }`, `interface SessionScope { groupId: string; levelId?: string | null; gradeId?: string | null; ownerTeachingGender?: string | null }`
  - `isExpectedServant(a: ServantAssignment, s: SessionScope): boolean`
  - `resolveAssignmentGroupIds(prisma: { schoolGrade: { findMany: Function } }, meta: any, schoolId: string): Promise<string[]>` — the exact logic of the private `AttendanceService.resolveServantSessionGroupIds` (attendance.service.ts:34-59), moved here.

- [ ] **Step 1: Write failing tests** (`servant-attendance.util.spec.ts`), with a fixed `now = new Date('2026-12-06')`:
  - `computeServantStats › rate ignores excused and unrecorded`: records `[present, late, absent, excused]` all in window → `rate === 67`, `counted === 3`, `attended === 2`.
  - `› rate is null with no countable records` (only excused) → `rate === null`.
  - `› records older than 12 weeks are excluded from rate but counted in recordCount`.
  - `› streak counts consecutive newest absences, skipping excused`: newest→oldest `[absent, excused, absent, present]` → `missedStreak === 2`.
  - `› a newer present resets the streak`: `[present, absent, absent]` → `0`.
  - `› lastAbsentAt and lastAttendedAt are the newest of each`.
  - `needsCheckIn › true at streak 2 with recent absence and no follow-up`; `› false at streak 1`; `› false when absence older than 6 weeks`; `› false when follow-up date >= lastAbsentAt`; `› true again when a new absence is after the follow-up`.
  - `isExpectedServant › group match required` (`groupIds: ['g1']` vs session `g2` → false); `› level must be equal only when both set` (servant level null → true; both set and different → false); `› same for grade`; `› owner male excludes female servant, allows both/unset`; `› owner both/unset allows any servant gender`; `› servant with empty groupIds is never expected`.
  - `resolveAssignmentGroupIds › uses groupId; falls back to grade's group; returns [] with neither` (mock `schoolGrade.findMany`).
- [ ] **Step 2:** Run `cd backend && npx jest src/modules/attendance/servant-attendance.util.spec.ts`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the file per the Interfaces block. Move the resolver body from `attendance.service.ts` and change the private method to `return resolveAssignmentGroupIds(this.prisma, meta, schoolId)` so there is one copy.
- [ ] **Step 4:** Run the new spec plus `npx jest src/modules/attendance/attendance.service.spec.ts`. Expected: PASS (existing behaviour unchanged).
- [ ] **Step 5: Commit** `feat(attendance): servant attendance rules util`.

---

### Task 3: Roster, save, and `servantRoster` in session detail

**Files:**
- Create: `backend/src/modules/attendance/servant-attendance.service.ts`
- Modify: `backend/src/modules/attendance/dto/mark-attendance.dto.ts`, `backend/src/modules/attendance/attendance.service.ts` (inject service; `getSessionById` ~143-174; `markAttendance` ~612-662), `backend/src/modules/attendance/attendance.module.ts` (provider), `backend/src/modules/attendance/attendance.service.spec.ts` (add provider mock)
- Test: `backend/src/modules/attendance/servant-attendance.service.spec.ts`

**Interfaces:**
- Consumes: Task 2 util; Task 1 models.
- Produces:
  - DTO `ServantRecordInputDto { @IsUUID servantId; @IsEnum(['present','late','absent','excused']) status; @IsString @IsOptional note? }` and `MarkAttendanceDto.servantRecords?: ServantRecordInputDto[]` (`@IsOptional @IsArray @ValidateNested({each:true}) @Type`).
  - `export interface RosterEntry { servantId: string; firstName: string; lastName: string; firstNameAr: string | null; lastNameAr: string | null; status: ServantStatus | 'unmarked'; note: string | null; autoMarked: boolean; expected: boolean }`
  - `ServantAttendanceService` (`@Injectable`, injects `PrismaService`, `AuditService`, `NotificationsService`):
    - `getRoster(session: { id: string; schoolId: string; groupId: string; levelId: string | null; gradeId: string | null; servantId: string }): Promise<RosterEntry[]>` — union of expected servants, the owner, anyone holding a record, all returned with status or `'unmarked'`; sorted by first name.
    - `buildUpserts(session: { id: string; schoolId: string }, records: ServantRecordInputDto[], recordedBy: string): Promise<Prisma.PrismaPromise<unknown>[]>` — validates every `servantId` is a user of `session.schoolId` with a role in `RECORDABLE_ROLE_NAMES` (else `BadRequestException`), returns upsert promises (on update sets `autoMarked: false`, `recordedBy`, `recordedAt`) for the caller to add to its `$transaction`. `markAttendance` then writes one audit entry (`action: 'UPDATE'`, `entityType: 'servant_attendance'`, `newValues` = servantId→status map, `userId: recordedBy`) after the transaction commits, so edits by someone other than the owner are traceable.
  - `AttendanceService.getSessionById` result gains `servantRoster: RosterEntry[]`; `markAttendance` appends `buildUpserts(...)` to the existing `$transaction(upserts)` array so students and servants save atomically.

- [ ] **Step 1: Write failing tests** (`servant-attendance.service.spec.ts`, Prisma mocked like `attendance.service.spec.ts`):
  - `getRoster › lists expected servants as unmarked, with existing records overlaid`: two matching users + one record `present` → entries show `present` and `unmarked`.
  - `› excludes inactive and soft-deleted users` (assert the `where` passed to `user.findMany` contains `isActive: true, deletedAt: null`).
  - `› includes the session owner and an ad-hoc recorded servant even if not expected` (`expected: false` for the latter).
  - `› a level leader with no group assignment is not expected`.
  - `buildUpserts › rejects a servantId from another school` (user lookup returns `schoolId: 'other'`) → rejects `BadRequestException`.
  - `› rejects a user without a servant or priest role`; `› accepts a priest added ad hoc`.
  - `› upsert update branch sets autoMarked false`.
  - In `attendance.service.spec.ts`: `markAttendance › audits servant record changes with the recording user` (`audit.log` called with `entityType:'servant_attendance'`, `userId` = `recordedBy`).
  - In `attendance.service.spec.ts`: `markAttendance › puts student and servant upserts in one $transaction call` (assert `$transaction` called once with both kinds) and `› saves nothing when a servant id is invalid` (students not upserted either).
- [ ] **Step 2:** Run `npx jest src/modules/attendance`. Expected: FAIL.
- [ ] **Step 3:** Implement the service, DTO, module provider; wire `getSessionById` (include owner `teachingGender` lookup via the session owner's `metadata`) and `markAttendance` (validate before any write). Add `{ provide: ServantAttendanceService, useValue: {...} }` to the existing spec's providers.
- [ ] **Step 4:** Run `npx jest src/modules/attendance`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(attendance): servant roster and save with student marks`.

---

### Task 4: Auto-absent on Finalize

**Files:**
- Modify: `backend/src/modules/attendance/servant-attendance.service.ts`, `backend/src/modules/attendance/attendance.service.ts` (`updateSession` ~1270-1319), `backend/src/modules/attendance/attendance.controller.ts` (`updateSession` passes `req.user.id`)
- Test: `servant-attendance.service.spec.ts`, `attendance.service.spec.ts`

**Interfaces:**
- Consumes: Task 3 `getRoster`.
- Produces: `ServantAttendanceService.finalizeServants(sessionId: string, actorId: string): Promise<{ autoAbsentIds: string[] }>` — loads the session, computes roster, takes `expected && status === 'unmarked'`, `createMany({ skipDuplicates: true })` with `status: 'absent', autoMarked: true, recordedBy: actorId`, writes an audit log (`action: 'AUTO_ABSENT'`, `entityType: 'servant_attendance'`), returns the ids actually created. `AttendanceService.updateSession(id, dto, actorId?: string)` calls it when `statusChanged && dto.status === 'completed'`, after the session update (so the session is already `completed`). It does not send notifications; Task 5 adds that call.

- [ ] **Step 1: Write failing tests:**
  - `finalizeServants › marks expected unmarked servants absent with autoMarked`: roster `[s1 present, s2 unmarked expected, s3 unmarked not expected]` → `createMany` called with only `s2`, `status:'absent'`, `autoMarked:true`, `skipDuplicates:true`, returns `['s2']`.
  - `› is idempotent` (second call, roster now all marked → no `createMany`, returns `[]`).
  - `› re-finalize after Re-open keeps a servant who was edited from auto-absent to present` (no create, no update for them).
  - `› never overwrites a manually marked servant` (asserts no `update`/`upsert` call, only `createMany`).
  - `› skips an inactive servant` (roster excludes them, so not created).
  - `› writes an audit entry`.
  - `updateSession › auto-absents on transition to completed and not on other updates` (`status:'in_progress'` or `notes` change → `finalizeServants` not called; `completed` → called with `(id, actorId)`).
  - `updateSession › Save (markAttendance) never calls finalizeServants`.
- [ ] **Step 2:** Run `npx jest src/modules/attendance`. Expected: FAIL.
- [ ] **Step 3:** Implement per Interfaces. Controller: `updateSession(@Param id, @Body dto, @Req() req)` → `this.attendanceService.updateSession(id, dto, req.user?.id)`; `actorId` falls back to the session owner.
- [ ] **Step 4:** Run `npx jest src/modules/attendance`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(attendance): auto-mark unmarked expected servants absent on finalize`.

---

### Task 5: Absence notifications

**Files:**
- Modify: `backend/src/modules/notifications/notifications.service.ts` (`createNotification` ~52: accept optional `linkPath?`, `referenceType?`, `referenceId?` and pass them to `notification.create`), `backend/src/modules/attendance/servant-attendance.service.ts`, `backend/src/modules/attendance/attendance.service.ts` (call after finalize)
- Test: `servant-attendance.service.spec.ts`, `backend/src/modules/notifications` existing spec if one covers `createNotification`

**Interfaces:**
- Consumes: Task 2 `computeServantStats`, `SERVANT_ABSENCE_THRESHOLD`; Task 4 finalize.
- Produces: `ServantAttendanceService.notifyAbsences(sessionId: string): Promise<void>` — for each servant with an `absent` record in the session: load their completed-session records, compute stats; if `missedStreak >= SERVANT_ABSENCE_THRESHOLD`, resolve recipients **from the servant's own assignment** (users with role `group_leader` whose resolved groups include any of the servant's groups; `level_leader` with equal `metadata.levelId`; all `priest` users in the school; never the servant themselves), skip a recipient that already has a `servant_absence` notification with `referenceType: 'servant'` and `referenceId` starting with the servant id created within 7 days, else `createNotification({ type: 'servant_absence', referenceType: 'servant', referenceId: \`${servantId}:${sessionId}\`, title/titleAr/body/bodyAr … })`. Wrap in try/catch per recipient; never throws. English body e.g. "{name} has missed the last {n} classes." with matching Arabic.

- [ ] **Step 1: Write failing tests:**
  - `notifyAbsences › notifies group leader, level leader and priest when streak reaches 2` (3 `createNotification` calls, types `servant_absence`).
  - `› no notification at streak 1`.
  - `› counts autoMarked absences like manual ones`.
  - `› recipients come from the servant's assignment, not the session` (substitute added to a different group's session: leader of the substitute's own group notified).
  - `› skips a recipient notified for this servant within 7 days`.
  - `› sends nothing and does not throw when no leaders or priests exist`.
  - `› a failing createNotification does not stop other recipients`.
- [ ] **Step 2:** Run `npx jest src/modules/attendance src/modules/notifications`. Expected: FAIL.
- [ ] **Step 3:** Implement; call `void this.servantAttendance.notifyAbsences(id).catch(() => {})` after BOTH finalize paths have committed: in `AttendanceService.finalizeSession` (the path the Mark screen uses) and in `updateSession` after `finalizeServants` resolves. Add a test for each path.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(attendance): notify leaders and priests of servant absence streaks`.

---

### Task 6: Insights API (summary, history, follow-ups, roster search)

**Files:**
- Modify: `backend/src/modules/attendance/servant-attendance.service.ts`, `backend/src/modules/attendance/attendance.controller.ts`
- Test: `servant-attendance.service.spec.ts`, new `attendance.controller.servants.spec.ts` only if the repo already unit-tests controllers; otherwise cover through the service

**Interfaces:**
- Consumes: Tasks 2-3.
- Produces:
  - `type AuthUser = { id: string; roles: string[]; schoolId?: string }` and `type ViewerScope = { kind: 'school' } | { kind: 'group'; groupIds: string[] } | { kind: 'level'; levelId: string } | { kind: 'self' }`; `resolveViewerScope(user: AuthUser): Promise<ViewerScope>` (highest scope across roles wins; `curriculum_manager` and others → `self`).
  - `interface ServantSummaryRow { servantId: string; name: string; nameAr: string | null; groupId: string | null; groupName: string | null; levelId: string | null; levelName: string | null; stats: ServantStats; needsCheckIn: boolean; lastFollowUpAt: string | null }`
  - `getSummary(user: AuthUser, query: { groupId?: string; levelId?: string }): Promise<ServantSummaryRow[]>` — enumerates **all in-scope servants** (not only those with records); sorted with `needsCheckIn` first, then `missedStreak` desc, then name. For `kind:'self'` returns only the viewer's own row with `lastFollowUpAt: null` (never exposes follow-ups).
  - `getHistory(user: AuthUser, servantId: string): Promise<{ servant: {id,name,nameAr}; stats: ServantStats; records: Array<{ sessionId: string; date: string; groupName: string | null; status: ServantStatus; autoMarked: boolean; note: string | null }>; followUps: Array<{ id: string; contactedAt: string; contactedByName: string; note: string | null }> }>` — 403 `ForbiddenException` outside scope; `followUps` is `[]` when the viewer is the servant themselves.
  - `addFollowUp(user: AuthUser, servantId: string, note?: string): Promise<{ id: string; contactedAt: string }>` — 403 unless viewer may log (leaders in scope, `priest`, `admin`, `super_admin`); `principal` → 403.
  - `searchRoster(user: AuthUser, q: string): Promise<Array<{ id: string; name: string }>>` — school-wide, users with a role in `RECORDABLE_ROLE_NAMES` only, min 2 chars, max 20 results, name only (no scoping by viewer group).
  - Routes (all under `@Controller('attendance')`; the `servants/` prefix cannot collide with `sessions/:id`): `GET servants/summary?groupId&levelId`, `GET servants/roster-search?q`, `GET servants/:id/history`, `POST servants/:id/follow-ups` body `{ note?: string }`; each passes `req.user`.

- [ ] **Step 1: Write failing tests:**
  - `resolveViewerScope › priest/principal/admin/super_admin → school; group_leader → group of own metadata; level_leader → own level; servant → self`.
  - `getSummary › school scope lists servants with no records as recordCount 0 and rate null`.
  - `› group leader sees only servants resolving to own group`; `› level leader sees only servants in own level`; `› servant sees only self and lastFollowUpAt null`.
  - `› needsCheckIn first`.
  - `getHistory › 403 for a servant outside scope`; `› returns [] followUps when viewer is the servant`.
  - `addFollowUp › principal gets 403`; `› group leader logs for in-scope servant; 403 for out-of-scope`; `› a new follow-up clears needsCheckIn in the next summary` (follow-up date ≥ lastAbsentAt).
  - `searchRoster › returns id and name only, ignores viewer's group, min 2 chars`.
- [ ] **Step 2:** Run `npx jest src/modules/attendance`. Expected: FAIL.
- [ ] **Step 3:** Implement service methods and the four routes.
- [ ] **Step 4:** Run `npx jest src/modules/attendance`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(attendance): servant attendance insights API`.

---

### Task 7: Real rate on My Servants

**Files:**
- Modify: `backend/src/modules/servants/servants.service.ts` (list method, line ~184 placeholder), `frontend/src/app/dashboard/my-servants/page.tsx` (lines ~27, 212-217)
- Test: existing `backend/src/modules/servants/*.spec.ts`; add a frontend assertion if a my-servants test exists

**Interfaces:**
- Consumes: Task 2 `computeServantStats`.
- Produces: each listed servant's `attendanceRate: number | null` (null = no completed-session records). The servants service reads `ServantAttendanceRecord` directly (one query for all listed servants, grouped by `servantId`); it must **not** import `AttendanceModule` (avoid a module cycle).

- [ ] **Step 1: Write failing tests:** `servants list › attendanceRate is computed from completed-session servant records` (two servants: one with `[present, absent]` → `50`, one without records → `null`); frontend: card shows `—` and no progress bar width when `attendanceRate === null`.
- [ ] **Step 2:** Run `npx jest src/modules/servants` and `cd frontend && npx vitest run src/app/dashboard/my-servants`. Expected: FAIL.
- [ ] **Step 3:** Replace the placeholder; make the page type `attendanceRate: number | null` and render `—` for null.
- [ ] **Step 4:** Run both. Expected: PASS.
- [ ] **Step 5: Commit** `feat(servants): show real servant attendance rate`.

---

### Task 8: Frontend marking hook and servants strip

**Files:**
- Create: `frontend/src/app/dashboard/attendance/lib/use-servant-marking.ts`, `frontend/src/app/dashboard/attendance/components/servants-strip.tsx`
- Test: `frontend/src/app/dashboard/attendance/lib/__tests__/use-servant-marking.test.ts`, `frontend/src/app/dashboard/attendance/components/__tests__/servants-strip.test.tsx`

**Interfaces:**
- Produces:
  - `type ServantMark = 'present'|'late'|'absent'|'excused'|'unmarked'`; `interface RosterEntry { servantId: string; firstName: string; lastName: string; firstNameAr?: string|null; lastNameAr?: string|null; status: ServantMark; note?: string|null; autoMarked?: boolean; expected: boolean }`.
  - `useServantMarking(initial?: RosterEntry[])` returning `{ entries: RosterEntry[]; marks: Record<string, ServantMark>; notes: Record<string,string>; autoMarked: Record<string,boolean>; dirty: boolean; setDirty(v: boolean): void; initFromRoster(entries: RosterEntry[], prefillUserId?: string | null): void; setStatus(id: string, s: ServantMark): void; setNote(id: string, n: string): void; markAllPresent(): void; addEntry(e: RosterEntry): void; unmarkedExpected(): RosterEntry[]; markedCount(): number; buildPayload(): Array<{ servantId: string; status: Exclude<ServantMark,'unmarked'>; note?: string }> }`. `setStatus` toggles: setting the current status again returns it to `'unmarked'`. Setting any status clears `autoMarked[id]`. `initFromRoster` prefills `prefillUserId` to `present` only when that entry is `unmarked` (and marks `dirty`).
  - `<ServantsStrip entries marks notes autoMarked readOnly lang onSet onNote onAllPresent onAdd />` — props typed from the hook's outputs. Renders a heading "Servants (n)" and one chip per entry (≥44px, icon + status text, `aria-pressed`, `autoMarked` shows an "auto" tag); tapping a chip calls `onSet(id,'present')` (toggle semantics live in the hook); a caret button per chip opens a small dialog with Late / Absent / Excused and a note field; "All present" button; "+ Add" opens a name search calling `http.get('/attendance/servants/roster-search?q=…')` (debounced 300 ms) and `onAdd(entry)` with `expected:false`. Collapses to one line "Servants 3/3 ✓" when every expected entry is marked (tap to expand). `readOnly` hides all controls and shows static status text.

- [ ] **Step 1: Write failing tests:**
  - hook: `initFromRoster prefills only the given user and only when unmarked`; `setStatus toggles back to unmarked`; `manual status clears autoMarked`; `buildPayload skips unmarked and includes note`; `unmarkedExpected excludes added (non-expected) entries`; `markAllPresent marks every entry`.
  - strip: `renders one 44px chip per servant with text status`; `tap calls onSet(id,'present')`; `caret opens Late/Absent/Excused and picking Absent calls onSet(id,'absent')`; `collapses when all expected are marked and expands on tap`; `readOnly renders no buttons`; `Arabic labels render when lang is ar`; `+ Add searches and calls onAdd with expected false`.
- [ ] **Step 2:** Run `cd frontend && npx vitest run src/app/dashboard/attendance/lib src/app/dashboard/attendance/components`. Expected: FAIL.
- [ ] **Step 3:** Implement hook (same style as `use-marking-state.ts`) and component (reuse the `ITEMS` icon/colour set used by `status-segment.tsx`).
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(attendance): servants strip and marking hook`.

---

### Task 9: Mark screen integration

**Files:**
- Modify: `frontend/src/app/dashboard/attendance/mark/mark-client.tsx` (line numbers in this task are from an older checkout: locate by symbol — `load`, `save(finalize, confirmedUnmarked)`, the `finalizeUnmarked` state and its confirm dialog, the footer Save / Save & Finalize buttons)
- Test: `frontend/src/app/dashboard/attendance/mark/__tests__/mark-client.test.tsx`

**Interfaces:**
- Consumes: Task 8 hook/component; Task 3 API (`detail.servantRoster`, `servantRecords` on `/mark`).
- Produces: behaviour only.
  - Load: `servantMarking.initFromRoster(detail.servantRoster ?? [], userId)` — prefill only on non-quiet loads and not for completed sessions (same rule as the existing `prefill=present` comment).
  - The strip renders below the page header, above the sticky student summary, only when `detail.servantRoster` is defined; `readOnly` when completed.
  - Current `main` already finalizes through `POST /attendance/sessions/:id/finalize` (Save & Finalize) and plain Save through `POST /attendance/sessions/:id/mark`. Both calls send `{ records, recordedBy, servantRecords: servantMarking.buildPayload() }` (omit `servantRecords` when `servantRoster` undefined); the dirty indicator is `marking.dirty || servantMarking.dirty`; both reset after a successful save.
  - Save & Finalize: the screen already has a confirm for unmarked **students** (`finalizeUnmarked` state and its dialog). Extend that same dialog (do not add a second one): if `unmarkedExpected().length > 0` it also lists the servants: "N servants not marked will be recorded absent: …"; if `markedCount() === 0` the dialog instead says "You haven't recorded any servants. All N will be recorded absent." Confirm → `save(true)`. If none unmarked, finalize proceeds as today.

- [ ] **Step 1: Write failing tests** (extend the existing mocks so `GET /attendance/sessions/sess-1` can return `servantRoster`):
  - `strip is hidden when the response has no servantRoster`.
  - `logged-in user is prefilled present and Save posts servantRecords including them` (stub `localStorage.user`).
  - `tapping a servant chip then Save posts that servant's status`.
  - `Save & Finalize with unmarked expected servants shows the confirm listing names and does not post until confirmed`.
  - `confirm text switches to "haven't recorded any servants" when none are marked`.
  - `Cancel in the confirm posts nothing`.
  - `finalize with all servants marked skips the confirm`.
  - `completed session renders the strip read-only`.
- [ ] **Step 2:** Run `cd frontend && npx vitest run src/app/dashboard/attendance/mark`. Expected: FAIL.
- [ ] **Step 3:** Implement the integration.
- [ ] **Step 4:** Run the same command plus `npx vitest run src/app/dashboard/attendance`. Expected: PASS (existing tests unchanged).
- [ ] **Step 5: Commit** `feat(attendance): record servants on the Mark screen`.

---

### Task 10: Insights › Servants tab

**Files:**
- Create: `frontend/src/app/dashboard/attendance/insights/servants-insights.tsx`
- Modify: `frontend/src/app/dashboard/attendance/insights/insights-client.tsx` (tab switch above the stat cards ~line 119)
- Test: `frontend/src/app/dashboard/attendance/insights/__tests__/servants-insights.test.tsx`

**Interfaces:**
- Consumes: Task 6 API.
- Produces: `<ServantsInsights lang />`. Fetches `GET /attendance/servants/summary` (lazy, only when the tab is opened); sections: **Needs a check-in** cards (name, group, "Missed last N classes", last attended date or "—", **Contacted** button opening an inline note field → `POST /attendance/servants/:id/follow-ups`, then refetch); a list of all in-scope servants (name, group/level, rate as "n of m" style `67%` with `—` for null, streak, last attended) with group/level filter selects; clicking a row opens a history drawer from `GET /attendance/servants/:id/history` (recent sessions with an "auto" tag where `autoMarked`, and the contact log). Hide the Contacted button on a 403 follow-up response and show the existing error toast. Loading, error + Retry and empty states follow `insights-client.tsx`. `insights-client` shows two tab buttons "Students" (existing content, default) and "Servants".

- [ ] **Step 1: Write failing tests:**
  - `Servants tab fetches summary only after it is opened`.
  - `renders Needs a check-in cards before the full list`.
  - `a servant with recordCount 0 shows "No records yet" and "—" rate`.
  - `Contacted posts the note then refetches and the card disappears`.
  - `row click opens history with an auto tag for autoMarked records`.
  - `error state offers Retry`; `Arabic copy renders when lang is ar`.
  - existing `insights-client.test.tsx` still passes (students tab is default).
- [ ] **Step 2:** Run `cd frontend && npx vitest run src/app/dashboard/attendance/insights`. Expected: FAIL.
- [ ] **Step 3:** Implement the component and tab switch.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(attendance): servants tab in attendance insights`.

---

### Task 11: Whole-feature verification

**Files:** none new.

- [ ] **Step 1:** `cd backend && npx tsc --noEmit -p tsconfig.json && npx jest`. Expected: no type errors; all suites pass (baseline before this work: 711 tests).
- [ ] **Step 2:** `cd frontend && npx tsc --noEmit && npx vitest run`. Expected: no type errors; all suites pass.
- [ ] **Step 3:** Apply the migration to a local dev database, `npx prisma db seed` if a seed exists for attendance (`backend/prisma/seed-attendance.ts`), start backend and frontend, and in the browser at 375px: start a class with 3 assigned servants, confirm the strip lists them, mark one present and one late, leave one unmarked, Save & Finalize, confirm the dialog names the unmarked one, then reload and confirm that servant is shown as absent with the "auto" tag; repeat with no servants marked and confirm the stronger dialog text; open Insights › Servants and confirm the list, a "Needs a check-in" card after a second finalized absence, and that **Contacted** clears it. Check Arabic/RTL once.
- [ ] **Step 4:** Report anything not exercised. Do not merge; deploy order when merged: backend (Render, runs the migration) then frontend (Vercel).
