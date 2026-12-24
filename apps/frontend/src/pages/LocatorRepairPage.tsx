import {
  CAPABILITIES,
  type LocatorRepair,
  type LocatorRepairEvidence,
} from '@playwright-reports/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Download, Pencil } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import FormattedDate from '@/components/date-format';
import { DecisionDialog, type RepairDecision } from '@/components/locator-repairs/DecisionDialog';
import { PatchView } from '@/components/locator-repairs/PatchView';
import { LOCATOR_REPAIRS_KEY } from '@/components/locator-repairs/queries';
import {
  confidenceHint,
  RepairConfidenceBadge,
  RepairStatusBadge,
} from '@/components/locator-repairs/status';
import { title } from '@/components/primitives';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useHasCapability } from '@/hooks/useHasCapability';
import useMutation from '@/hooks/useMutation';
import useQuery from '@/hooks/useQuery';
import { servedTestHref, withBase } from '@/lib/url';

export default function LocatorRepairPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { data, isLoading } = useQuery<{ data: LocatorRepair }>(
    `/api/locator-repairs/${encodeURIComponent(id)}`,
    { queryKey: [...LOCATOR_REPAIRS_KEY, id], retry: false }
  );

  if (isLoading) {
    return (
      <div className="flex justify-center py-12">
        <Spinner size="lg" />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link to="/locator-repairs">
          <ArrowLeft />
          All suggested fixes
        </Link>
      </Button>
      {data ? <RepairReview repair={data.data} /> : <Alert>This fix could not be loaded.</Alert>}
    </div>
  );
}

function RepairReview({ repair }: Readonly<{ repair: LocatorRepair }>) {
  return (
    <>
      <header>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className={title({ className: 'min-w-0 break-words' })}>{repair.testTitle}</h1>
          <RepairStatusBadge status={repair.status} />
        </div>
        <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <span>{repair.project}</span>
          <span>
            Suggested <FormattedDate date={repair.createdAt} />
          </span>
          <ReportLink reportId={repair.reportId} testId={repair.testId}>
            View failed run
          </ReportLink>
          <ReportLink reportId={repair.baselineReportId} testId={repair.testId}>
            View passing run
          </ReportLink>
        </p>
      </header>

      <section className="grid gap-3 md:grid-cols-2" aria-label="Suggested change">
        <LocatorPanel label="The test looks for" locator={repair.originalLocator} tone="old" />
        <LocatorPanel label="It should look for" locator={repair.proposedLocator} tone="new" />
      </section>

      <ReviewPanel repair={repair} />

      <section>
        <h2 className="mb-1 text-lg font-semibold">Why this element?</h2>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <RepairConfidenceBadge confidence={repair.confidence} />
          {confidenceHint(repair.confidence)}
        </div>
        <EvidenceTable evidence={repair.evidence} />
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Code change</h2>
        {repair.patch ? (
          <PatchView patch={repair.patch} />
        ) : (
          <Alert>No code change could be prepared. Update the test by hand instead.</Alert>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-semibold">Before you use it</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          {repair.limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>
      </section>
    </>
  );
}

function ReportLink({
  reportId,
  testId,
  children,
}: Readonly<{ reportId: string; testId: string; children: React.ReactNode }>) {
  return (
    <a
      href={servedTestHref(reportId, testId)}
      target="_blank"
      rel="noreferrer"
      className="text-primary hover:underline"
    >
      {children}
    </a>
  );
}

function LocatorPanel({
  label,
  locator,
  tone,
}: Readonly<{ label: string; locator: string; tone: 'old' | 'new' }>) {
  const colors =
    tone === 'old'
      ? 'border-failure/30 bg-failure-50 text-failure-900'
      : 'border-success/30 bg-success-50 text-success-900';
  return (
    <div className={`rounded-lg border p-4 ${colors}`}>
      <div className="mb-2 text-sm font-medium">{label}</div>
      <code className="break-all text-sm">{locator}</code>
    </div>
  );
}

function ReviewPanel({ repair }: Readonly<{ repair: LocatorRepair }>) {
  const queryClient = useQueryClient();
  const hasCapability = useHasCapability();
  const [decision, setDecision] = useState<RepairDecision | null>(null);
  const { mutate, isPending } = useMutation<
    { data: LocatorRepair },
    { decision: RepairDecision; note?: string }
  >(`/api/locator-repairs/${repair.id}/decision`, {
    onSuccess: ({ data }) => {
      toast.success(data.status === 'approved' ? 'Fix approved' : 'Fix rejected');
    },
    // Also refresh on failure: someone else may have reviewed it first.
    onSettled: () => {
      setDecision(null);
      return queryClient.invalidateQueries({ queryKey: LOCATOR_REPAIRS_KEY });
    },
  });

  if (repair.status !== 'pending') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
        <div className="min-w-0 text-sm">
          <div>
            {repair.status === 'approved' ? 'Approved' : 'Rejected'}
            {repair.decidedByName && ` by ${repair.decidedByName}`}
            {repair.decidedAt && (
              <>
                {' · '}
                <FormattedDate date={repair.decidedAt} />
              </>
            )}
          </div>
          {repair.decisionNote && (
            <p className="mt-1 whitespace-pre-wrap break-words text-muted-foreground">
              {repair.decisionNote}
            </p>
          )}
        </div>
        {repair.status === 'approved' && repair.patch && (
          <Button asChild>
            <a href={withBase(`/api/locator-repairs/${repair.id}/patch`)} download>
              <Download />
              Download patch
            </a>
          </Button>
        )}
      </div>
    );
  }

  if (!hasCapability(CAPABILITIES.contentTests)) {
    return <Alert>Waiting for review. Your account can view fixes but not approve them.</Alert>;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
      <p className="text-sm">Is this the same element, and was the change intended?</p>
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setDecision('rejected')}>
          Reject
        </Button>
        <Button onClick={() => setDecision('approved')}>Approve</Button>
      </div>
      <DecisionDialog
        decision={decision}
        isPending={isPending}
        onCancel={() => setDecision(null)}
        onConfirm={(value, note) => mutate({ body: { decision: value, note } })}
      />
    </div>
  );
}

function EvidenceTable({ evidence }: Readonly<{ evidence: LocatorRepairEvidence[] }>) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <Table className="min-w-[36rem]">
        <TableHeader>
          <TableRow>
            <TableHead>What we compared</TableHead>
            <TableHead>When it passed</TableHead>
            <TableHead>When it failed</TableHead>
            <TableHead>Result</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {evidence.map((item) => (
            <TableRow key={item.signal}>
              <TableCell className="whitespace-nowrap first-letter:uppercase">
                {item.signal}
              </TableCell>
              <TableCell className="break-all font-mono text-xs">{item.before || '-'}</TableCell>
              <TableCell className="break-all font-mono text-xs">{item.after || '-'}</TableCell>
              <TableCell className="whitespace-nowrap">
                {item.matches ? (
                  <span className="inline-flex items-center gap-1 text-success-900">
                    <Check className="h-4 w-4" /> Same
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-warning-900">
                    <Pencil className="h-3.5 w-3.5" /> Changed
                  </span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
