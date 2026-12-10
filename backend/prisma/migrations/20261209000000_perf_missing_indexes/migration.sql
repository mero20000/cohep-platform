-- Performance: add indexes for hot lookups that currently fall back to a
-- sequential scan. Query results do not change.
--
-- Index names follow Prisma's default naming so that `prisma migrate diff`
-- reports no drift. IF NOT EXISTS keeps the migration safe to apply where an
-- index of the same name was already built by hand (e.g. CONCURRENTLY ahead of
-- the deploy). CONCURRENTLY is not used here because Prisma runs each
-- migration inside a transaction.

-- Parent dashboards / child lists filter student_parents by parent_id alone;
-- the (student_id, parent_id) unique index cannot serve that.
-- CreateIndex
CREATE INDEX IF NOT EXISTS "student_parents_parent_id_idx" ON "student_parents"("parent_id");

-- Per-student submission lookups (parents, gamification, dashboards) filter by
-- student_id (+ status); both existing indexes lead with assessment_id.
-- CreateIndex
CREATE INDEX IF NOT EXISTS "assessment_submissions_student_id_status_idx" ON "assessment_submissions"("student_id", "status");

-- Group-scoped session lookups (often without school_id) with a date range or
-- ORDER BY scheduled_date.
-- CreateIndex
CREATE INDEX IF NOT EXISTS "attendance_sessions_group_id_scheduled_date_idx" ON "attendance_sessions"("group_id", "scheduled_date");

-- Servant scope resolution and group dashboards filter students by group_id.
-- CreateIndex
CREATE INDEX IF NOT EXISTS "students_group_id_idx" ON "students"("group_id");

-- Servant hot paths filter by servant_id without school_id. servant_id implies
-- a single school, so (servant_id, scheduled_date) also serves the queries that
-- pass school_id; school-only filters keep (school_id, type, scheduled_date).
-- CreateIndex
CREATE INDEX IF NOT EXISTS "attendance_sessions_servant_id_scheduled_date_idx" ON "attendance_sessions"("servant_id", "scheduled_date");

-- DropIndex
DROP INDEX IF EXISTS "attendance_sessions_school_id_servant_id_scheduled_date_idx";
