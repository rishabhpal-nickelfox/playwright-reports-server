import type {
  LocatorRepair,
  LocatorRepairEvidence,
  LocatorRepairStatus,
} from '@playwright-reports/shared';
import { getDatabase } from './db.js';
import { getKysely, type LocatorRepairsRow } from './kysely.js';
import { singletonOf } from './singleton.js';

export type NewLocatorRepair = Omit<
  LocatorRepair,
  'status' | 'testTitle' | 'decidedBy' | 'decidedByName' | 'decidedAt' | 'decisionNote'
>;

interface RepairWithNames extends LocatorRepairsRow {
  testTitle: string;
  decidedByName: string | null;
}

function toRepair(row: RepairWithNames): LocatorRepair {
  return {
    ...row,
    evidence: JSON.parse(row.evidence) as LocatorRepairEvidence[],
    limitations: JSON.parse(row.limitations) as string[],
  };
}

export class LocatorRepairsDatabase {
  private readonly k = getKysely();
  private readonly db = getDatabase();

  private selectWithNames() {
    return this.k
      .selectFrom('locator_repairs as r')
      .innerJoin('tests as t', (join) =>
        join
          .onRef('t.testId', '=', 'r.testId')
          .onRef('t.fileId', '=', 'r.fileId')
          .onRef('t.project', '=', 'r.project')
      )
      .leftJoin('users as u', 'u.id', 'r.decidedBy')
      .selectAll('r')
      .select(['t.title as testTitle', 'u.username as decidedByName']);
  }

  /** Stores a pending repair, or keeps the existing one so a review is never overwritten. */
  public insertIfAbsent(repair: NewLocatorRepair): { repair: LocatorRepair; created: boolean } {
    const compiled = this.k
      .insertInto('locator_repairs')
      .values({
        ...repair,
        evidence: JSON.stringify(repair.evidence),
        limitations: JSON.stringify(repair.limitations),
        status: 'pending',
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
      })
      .onConflict((oc) => oc.columns(['testId', 'fileId', 'project', 'reportId']).doNothing())
      .compile();
    const { changes } = this.db.prepare(compiled.sql).run(...compiled.parameters);
    const stored = this.getForRun(repair);
    if (!stored) throw new Error('Locator repair was not stored');
    return { repair: stored, created: changes === 1 };
  }

  public getById(id: string): LocatorRepair | null {
    const compiled = this.selectWithNames().where('r.id', '=', id).compile();
    const row = this.db.prepare(compiled.sql).get(...compiled.parameters) as
      | RepairWithNames
      | undefined;
    return row ? toRepair(row) : null;
  }

  public getForRun(run: {
    testId: string;
    fileId: string;
    project: string;
    reportId: string;
  }): LocatorRepair | null {
    const compiled = this.selectWithNames()
      .where('r.testId', '=', run.testId)
      .where('r.fileId', '=', run.fileId)
      .where('r.project', '=', run.project)
      .where('r.reportId', '=', run.reportId)
      .compile();
    const row = this.db.prepare(compiled.sql).get(...compiled.parameters) as
      | RepairWithNames
      | undefined;
    return row ? toRepair(row) : null;
  }

  public list(filter: {
    project?: string;
    status?: LocatorRepairStatus;
    limit: number;
    offset: number;
  }): { repairs: LocatorRepair[]; total: number } {
    let query = this.selectWithNames();
    if (filter.project) query = query.where('r.project', '=', filter.project);
    if (filter.status) query = query.where('r.status', '=', filter.status);
    const page = query
      .orderBy('r.createdAt', 'desc')
      .orderBy('r.id')
      .limit(filter.limit)
      .offset(filter.offset)
      .compile();
    const count = query
      .clearSelect()
      .select((eb) => eb.fn.countAll<number>().as('total'))
      .compile();
    const rows = this.db.prepare(page.sql).all(...page.parameters) as RepairWithNames[];
    const { total } = this.db.prepare(count.sql).get(...count.parameters) as { total: number };
    return { repairs: rows.map(toRepair), total };
  }

  /** Records a review; returns false when the repair is no longer pending. */
  public decide(
    id: string,
    review: { decision: 'approved' | 'rejected'; decidedBy: string | null; note?: string }
  ): boolean {
    const compiled = this.k
      .updateTable('locator_repairs')
      .set({
        status: review.decision,
        decidedBy: review.decidedBy,
        decidedAt: new Date().toISOString(),
        decisionNote: review.note || null,
      })
      .where('id', '=', id)
      .where('status', '=', 'pending')
      .compile();
    return this.db.prepare(compiled.sql).run(...compiled.parameters).changes === 1;
  }
}

export const locatorRepairsDb = singletonOf('locatorRepairs', () => new LocatorRepairsDatabase());
