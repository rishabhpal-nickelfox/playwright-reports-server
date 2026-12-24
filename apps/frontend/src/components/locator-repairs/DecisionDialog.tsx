import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const NOTE_MAX = 2000;

export type RepairDecision = 'approved' | 'rejected';

interface Props {
  decision: RepairDecision | null;
  isPending: boolean;
  onCancel: () => void;
  onConfirm: (decision: RepairDecision, note?: string) => void;
}

const COPY: Record<RepairDecision, { title: string; description: string; confirm: string }> = {
  approved: {
    title: 'Approve this fix?',
    description:
      'The patch becomes available to download. Nothing is changed in your code. This decision cannot be undone.',
    confirm: 'Approve fix',
  },
  rejected: {
    title: 'Reject this fix?',
    description: 'The patch will not be available to download. This decision cannot be undone.',
    confirm: 'Reject fix',
  },
};

export function DecisionDialog({ decision, ...props }: Readonly<Props>) {
  return (
    <Dialog open={decision !== null} onOpenChange={(open) => !open && props.onCancel()}>
      {decision && <DecisionForm decision={decision} {...props} />}
    </Dialog>
  );
}

function DecisionForm({
  decision,
  isPending,
  onCancel,
  onConfirm,
}: Readonly<Props & { decision: RepairDecision }>) {
  const [note, setNote] = useState('');
  const copy = COPY[decision];

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{copy.title}</DialogTitle>
        <DialogDescription>{copy.description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-2 py-2">
        <Label htmlFor="repair-decision-note">
          Note <span className="text-muted-foreground">(optional)</span>
        </Label>
        <Textarea
          id="repair-decision-note"
          placeholder={
            decision === 'approved' ? 'How did you check it?' : 'Why is this fix not right?'
          }
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={NOTE_MAX}
        />
      </div>
      <DialogFooter>
        <Button variant="ghost" onClick={onCancel} disabled={isPending}>
          Cancel
        </Button>
        <Button
          variant={decision === 'approved' ? 'default' : 'destructive'}
          onClick={() => onConfirm(decision, note.trim() || undefined)}
          disabled={isPending}
        >
          {copy.confirm}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
