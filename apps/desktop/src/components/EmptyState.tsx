import { Lumi, useMascotEnabled } from './lumi/Lumi';
import type { LumiPose } from './lumi/Lumi';
import { Pill } from './primitives';

/** Lumi pose with a title, an optional hint and an optional action. Without the mascot it is plain text. */
export function EmptyState({
  pose,
  title,
  hint,
  action,
}: {
  pose: LumiPose;
  title: string;
  hint?: string;
  action?: { label: string; onClick: () => void };
}) {
  const mascot = useMascotEnabled();
  return (
    <div className="flex flex-col items-center gap-2 px-1 py-6 text-center">
      {mascot && <Lumi size="lg" mood="idle" pose={pose} label={title} />}
      <p className="text-sm text-text-muted">{title}</p>
      {hint && <p className="mt-2 text-xs text-text-muted">{hint}</p>}
      {action && (
        <Pill onClick={action.onClick} className="mt-2">
          {action.label}
        </Pill>
      )}
    </div>
  );
}
