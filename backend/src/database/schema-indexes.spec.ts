import { readFileSync } from "fs";
import { join } from "path";

/**
 * Pins the hot-path indexes added in 20261209000000_perf_missing_indexes. Each index must be
 * declared in schema.prisma (so `prisma migrate diff` shows no drift) and created by the
 * migration under Prisma's default name. There is no database under Jest, so this checks the
 * files rather than the live catalogue.
 */
describe("performance indexes (schema.prisma + migration)", () => {
  const prismaDir = join(__dirname, "..", "..", "prisma");
  const schema = readFileSync(join(prismaDir, "schema.prisma"), "utf8");
  const migration = readFileSync(
    join(
      prismaDir,
      "migrations",
      "20261209000000_perf_missing_indexes",
      "migration.sql",
    ),
    "utf8",
  );

  /** Returns the body of `model <name> { ... }` from the schema. */
  function modelBody(name: string): string {
    const match = new RegExp(`\\nmodel ${name} \\{([\\s\\S]*?)\\n\\}`).exec(
      schema,
    );
    if (!match) throw new Error(`model ${name} not found in schema.prisma`);
    return match[1];
  }

  const cases: Array<{
    model: string;
    directive: string;
    index: string;
    table: string;
    cols: string;
  }> = [
    {
      model: "StudentParent",
      directive: "@@index([parentId])",
      index: "student_parents_parent_id_idx",
      table: "student_parents",
      cols: '"parent_id"',
    },
    {
      model: "AssessmentSubmission",
      directive: "@@index([studentId, status])",
      index: "assessment_submissions_student_id_status_idx",
      table: "assessment_submissions",
      cols: '"student_id", "status"',
    },
    {
      model: "AttendanceSession",
      directive: "@@index([groupId, scheduledDate])",
      index: "attendance_sessions_group_id_scheduled_date_idx",
      table: "attendance_sessions",
      cols: '"group_id", "scheduled_date"',
    },
    {
      model: "AttendanceSession",
      directive: "@@index([servantId, scheduledDate])",
      index: "attendance_sessions_servant_id_scheduled_date_idx",
      table: "attendance_sessions",
      cols: '"servant_id", "scheduled_date"',
    },
    {
      model: "Student",
      directive: "@@index([groupId])",
      index: "students_group_id_idx",
      table: "students",
      cols: '"group_id"',
    },
  ];

  it.each(cases)("$model declares $directive", ({ model, directive }) => {
    expect(modelBody(model)).toContain(directive);
  });

  it.each(cases)("migration creates $index", ({ index, table, cols }) => {
    expect(migration).toContain(
      `CREATE INDEX IF NOT EXISTS "${index}" ON "${table}"(${cols});`,
    );
  });

  it("replaces the school-led servant index on attendance_sessions", () => {
    expect(modelBody("AttendanceSession")).not.toContain(
      "@@index([schoolId, servantId, scheduledDate])",
    );
    expect(migration).toContain(
      'DROP INDEX IF EXISTS "attendance_sessions_school_id_servant_id_scheduled_date_idx";',
    );
    // School-only filters still have a school-led index.
    expect(modelBody("AttendanceSession")).toContain(
      "@@index([schoolId, type, scheduledDate])",
    );
  });

  it("does not use CONCURRENTLY (Prisma runs migrations in a transaction)", () => {
    const statements = migration
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(statements).not.toMatch(/CONCURRENTLY/i);
  });
});
