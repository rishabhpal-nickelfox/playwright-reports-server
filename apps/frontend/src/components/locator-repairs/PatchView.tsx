import { cn } from '@/lib/utils';

function lineClass(line: string): string {
  if (line.startsWith('---') || line.startsWith('+++')) return 'text-muted-foreground';
  if (line.startsWith('@@')) return 'text-muted-foreground bg-muted';
  if (line.startsWith('+')) return 'bg-success-50 text-success-900';
  if (line.startsWith('-')) return 'bg-failure-50 text-failure-900';
  return '';
}

export function PatchView({ patch }: Readonly<{ patch: string }>) {
  const lines = patch.replace(/\n$/, '').split('\n');
  return (
    <pre className="overflow-x-auto rounded-md border py-2 text-xs leading-5" data-testid="patch">
      <code className="block w-max min-w-full">
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: patch lines are static and can repeat
          <span key={index} className={cn('block whitespace-pre px-3', lineClass(line))}>
            {line || ' '}
          </span>
        ))}
      </code>
    </pre>
  );
}
