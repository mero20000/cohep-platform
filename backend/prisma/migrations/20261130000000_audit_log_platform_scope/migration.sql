-- Platform-level (super admin) actions are not tied to a single school.
ALTER TABLE "audit_logs" ALTER COLUMN "school_id" DROP NOT NULL;
