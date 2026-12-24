import {
  LOCATOR_REPAIR_STATUSES,
  type LocatorRepair,
  type LocatorRepairStatus,
} from '@playwright-reports/shared';
import { Wrench } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import FormattedDate from '@/components/date-format';
import { LOCATOR_REPAIRS_KEY } from '@/components/locator-repairs/queries';
import { RepairConfidenceBadge, RepairStatusBadge } from '@/components/locator-repairs/status';
import { subtitle, title } from '@/components/primitives';
import ProjectSelect from '@/components/project-select';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import useQuery from '@/hooks/useQuery';
import { defaultProjectName } from '@/lib/constants';
import { buildUrl } from '@/lib/url';

const PAGE_SIZE = 20;

const TABS: Array<{ value: LocatorRepairStatus | 'all'; label: string }> = [
  { value: 'pending', label: 'Needs review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
];

const isStatus = (value: string | null): value is LocatorRepairStatus =>
  LOCATOR_REPAIR_STATUSES.some((status) => status === value);

export default function LocatorRepairsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get('status');
  const status = statusParam === 'all' ? 'all' : isStatus(statusParam) ? statusParam : 'pending';
  const project = searchParams.get('project') ?? defaultProjectName;
  const page = Math.max(0, Math.trunc(Number(searchParams.get('page'))) || 0);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(searchParams);
    next.delete('page');
    for (const [key, value] of Object.entries(changes)) next.set(key, value);
    setSearchParams(next, { replace: true });
  };

  const url = buildUrl('/api/locator-repairs', {
    status: status === 'all' ? '' : status,
    project: project === defaultProjectName ? '' : project,
    limit: String(PAGE_SIZE),
    offset: String(page * PAGE_SIZE),
  });
  const { data, isLoading, error } = useQuery<{ data: LocatorRepair[]; total: number }>(url, {
    queryKey: [...LOCATOR_REPAIRS_KEY, url],
  });
  const repairs = data?.data ?? [];
  const total = data?.total ?? 0;

  return (
    <div className="w-full">
      <h1 className={title({ className: 'mb-2' })}>Suggested fixes</h1>
      <p className={subtitle({ className: 'mb-4' })}>
        Updates for tests that broke because something on the page was renamed.
      </p>

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <Tabs value={status} onValueChange={(value) => update({ status: value })}>
          <TabsList aria-label="Filter by review status">
            {TABS.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <ProjectSelect
          entity="report"
          selectedProject={project}
          // Also fires on mount, where resetting the page would lose the reader's place.
          onSelect={(value) => value !== project && update({ project: value })}
          className="w-56"
        />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <Message heading="Could not load suggested fixes">{error.message}</Message>
      ) : repairs.length === 0 ? (
        <Message heading={status === 'pending' ? 'Nothing to review' : 'No fixes here'}>
          Open a failing test and choose “Suggest a fix” to look for one.
        </Message>
      ) : (
        <ul className="space-y-3">
          {repairs.map((repair) => (
            <li key={repair.id}>
              <RepairRow repair={repair} />
            </li>
          ))}
        </ul>
      )}

      {total > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Page {page + 1} of {Math.ceil(total / PAGE_SIZE)}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => update({ page: String(page - 1) })}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={(page + 1) * PAGE_SIZE >= total}
              onClick={() => update({ page: String(page + 1) })}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function RepairRow({ repair }: Readonly<{ repair: LocatorRepair }>) {
  return (
    <Link
      to={`/locator-repairs/${repair.id}`}
      className="block rounded-lg border bg-card p-4 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="break-words font-medium">{repair.testTitle}</div>
          <div className="text-xs text-muted-foreground">
            {repair.project} · <FormattedDate date={repair.createdAt} />
          </div>
        </div>
        <div className="flex gap-2">
          <RepairConfidenceBadge confidence={repair.confidence} />
          <RepairStatusBadge status={repair.status} />
        </div>
      </div>
      <div className="mt-3 space-y-1 break-all font-mono text-xs">
        <div className="text-muted-foreground line-through">{repair.originalLocator}</div>
        <div>{repair.proposedLocator}</div>
      </div>
    </Link>
  );
}

function Message({ heading, children }: Readonly<{ heading: string; children: React.ReactNode }>) {
  return (
    <Card>
      <CardContent className="py-12 text-center text-muted-foreground">
        <Wrench className="mx-auto mb-3 h-10 w-10 opacity-50" />
        <div className="text-lg">{heading}</div>
        <div className="mt-2 text-sm">{children}</div>
      </CardContent>
    </Card>
  );
}
