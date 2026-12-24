import {
  CAPABILITIES,
  type LocatorRepair,
  type NoLocatorRepairReason,
  type TestRun,
} from '@playwright-reports/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { useHasCapability } from '@/hooks/useHasCapability';
import useMutation from '@/hooks/useMutation';
import { LOCATOR_REPAIRS_KEY } from './queries';

type SuggestResponse =
  | { data: LocatorRepair }
  | { data: null; reason: NoLocatorRepairReason; detail: string };

const EXPLANATIONS: Record<NoLocatorRepairReason, string> = {
  no_failing_locator: 'This test did not fail because an element was missing.',
  no_failure_snapshot: 'The failed run has no trace recording to look at.',
  unsupported_locator: 'This kind of locator is not supported yet.',
  locator_still_matches: 'The element is still on the page, so something else caused the failure.',
  no_passing_baseline: 'There is no earlier passing run with a trace to compare with.',
  element_not_identified: 'The original element could not be found in earlier passing runs.',
  no_similar_element: 'Nothing on the page looks like the original element. It may be gone.',
  ambiguous_candidates: 'Several elements look equally likely, so none was picked.',
  no_unique_locator: 'The matching element cannot be targeted uniquely.',
};

const FAILED_OUTCOMES = new Set(['unexpected', 'failed']);

/** Offers a repair for the test's latest run, when that run failed. */
export function SuggestRepairButton({
  testId,
  runs,
}: Readonly<{ testId: string; runs: TestRun[] }>) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hasCapability = useHasCapability();
  const { mutate, isPending } = useMutation<SuggestResponse, { reportId: string }>(
    `/api/test/${encodeURIComponent(testId)}/locator-repairs`,
    {
      onSuccess: (result) => {
        if (result.data) {
          queryClient.invalidateQueries({ queryKey: LOCATOR_REPAIRS_KEY });
          navigate(`/locator-repairs/${result.data.id}`);
          return;
        }
        toast.info('No fix to suggest', { description: EXPLANATIONS[result.reason] });
      },
    }
  );

  const latest = runs
    .filter((run) => run.outcome !== 'skipped')
    .reduce<TestRun | undefined>((a, b) => (a && a.createdAt >= b.createdAt ? a : b), undefined);
  if (!latest || !FAILED_OUTCOMES.has(latest.outcome)) return null;
  if (!hasCapability(CAPABILITIES.contentTests)) return null;

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={isPending}
      onClick={() => mutate({ body: { reportId: latest.reportId } })}
    >
      {isPending ? <Spinner size="sm" /> : <Wrench />}
      Suggest a fix
    </Button>
  );
}
