import type { LocatorRepairConfidence, LocatorRepairStatus } from '@playwright-reports/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';

const STATUS: Record<LocatorRepairStatus, { label: string; variant: BadgeProps['variant'] }> = {
  pending: { label: 'Needs review', variant: 'warning' },
  approved: { label: 'Approved', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'failure' },
};

const CONFIDENCE: Record<
  LocatorRepairConfidence,
  { label: string; variant: BadgeProps['variant']; hint: string }
> = {
  high: {
    label: 'High confidence',
    variant: 'success',
    hint: 'Most of what identified the original element is unchanged.',
  },
  medium: {
    label: 'Medium confidence',
    variant: 'info',
    hint: 'Some of what identified the original element has changed.',
  },
  low: {
    label: 'Low confidence',
    variant: 'warning',
    hint: 'Much of what identified the original element has changed. Check this one closely.',
  },
};

export function RepairStatusBadge({ status }: Readonly<{ status: LocatorRepairStatus }>) {
  const { label, variant } = STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

export function RepairConfidenceBadge({
  confidence,
}: Readonly<{ confidence: LocatorRepairConfidence }>) {
  const { label, variant, hint } = CONFIDENCE[confidence];
  return (
    <Badge variant={variant} title={hint}>
      {label}
    </Badge>
  );
}

export const confidenceHint = (confidence: LocatorRepairConfidence): string =>
  CONFIDENCE[confidence].hint;
