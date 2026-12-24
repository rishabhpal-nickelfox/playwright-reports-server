import type { Kysely } from 'kysely';
import { getDatabase } from '../db.js';

export async function up(_db: Kysely<unknown>): Promise<void> {
  getDatabase().exec(`
    CREATE TABLE locator_repairs (
      id               TEXT PRIMARY KEY,
      testId           TEXT NOT NULL,
      fileId           TEXT NOT NULL,
      project          TEXT NOT NULL,
      reportId         TEXT NOT NULL,
      baselineReportId TEXT NOT NULL,
      status           TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'approved', 'rejected')),
      originalLocator  TEXT NOT NULL,
      proposedLocator  TEXT NOT NULL,
      confidence       TEXT NOT NULL,
      evidence         TEXT NOT NULL,
      limitations      TEXT NOT NULL,
      patch            TEXT,
      createdAt        TEXT NOT NULL,
      decidedBy        TEXT,
      decidedAt        TEXT,
      decisionNote     TEXT,
      UNIQUE (testId, fileId, project, reportId),
      FOREIGN KEY (testId, fileId, project)
        REFERENCES tests(testId, fileId, project) ON DELETE CASCADE,
      FOREIGN KEY (reportId) REFERENCES reports(reportID) ON DELETE CASCADE
    );
    CREATE INDEX idx_locator_repairs_reportId ON locator_repairs (reportId);
    CREATE INDEX idx_locator_repairs_status_createdAt ON locator_repairs (status, createdAt);
  `);
}

export async function down(_db: Kysely<unknown>): Promise<void> {
  getDatabase().exec('DROP TABLE IF EXISTS locator_repairs;');
}
