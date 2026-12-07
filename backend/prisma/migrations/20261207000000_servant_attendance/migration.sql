-- CreateTable
CREATE TABLE "servant_attendance_records" (
    "id" TEXT NOT NULL,
    "attendance_session_id" TEXT NOT NULL,
    "servant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "auto_marked" BOOLEAN NOT NULL DEFAULT false,
    "recorded_by" TEXT NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "servant_attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "servant_contact_logs" (
    "id" TEXT NOT NULL,
    "school_id" TEXT NOT NULL,
    "servant_id" TEXT NOT NULL,
    "contacted_by" TEXT NOT NULL,
    "note" TEXT,
    "contacted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "servant_contact_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "servant_attendance_records_servant_id_idx" ON "servant_attendance_records"("servant_id");

-- CreateIndex
CREATE UNIQUE INDEX "servant_attendance_records_attendance_session_id_servant_id_key" ON "servant_attendance_records"("attendance_session_id", "servant_id");

-- CreateIndex
CREATE INDEX "servant_contact_logs_servant_id_contacted_at_idx" ON "servant_contact_logs"("servant_id", "contacted_at");

-- AddForeignKey
ALTER TABLE "servant_attendance_records" ADD CONSTRAINT "servant_attendance_records_attendance_session_id_fkey" FOREIGN KEY ("attendance_session_id") REFERENCES "attendance_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servant_attendance_records" ADD CONSTRAINT "servant_attendance_records_servant_id_fkey" FOREIGN KEY ("servant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servant_attendance_records" ADD CONSTRAINT "servant_attendance_records_recorded_by_fkey" FOREIGN KEY ("recorded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servant_contact_logs" ADD CONSTRAINT "servant_contact_logs_school_id_fkey" FOREIGN KEY ("school_id") REFERENCES "schools"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servant_contact_logs" ADD CONSTRAINT "servant_contact_logs_servant_id_fkey" FOREIGN KEY ("servant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "servant_contact_logs" ADD CONSTRAINT "servant_contact_logs_contacted_by_fkey" FOREIGN KEY ("contacted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
