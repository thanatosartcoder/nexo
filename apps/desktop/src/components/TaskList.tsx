import { useMemo } from 'react';
import { useHub } from '../state/store';
import { matchesFilters, useFilters } from '../state/filters';
import { TaskCard } from './TaskCard';
import { Count } from './primitives';
import { EmptyState } from './EmptyState';
import { useT } from '../i18n';

/** Contextual list column (~340 px), selection synced with the city. */
export function TaskList({ title }: { title?: string }) {
  const t = useT();
  const heading = title ?? t('tasks.list.active');
  const tasks = useHub((s) => s.tasks);
  const selectedModule = useHub((s) => s.selectedModule);
  const selectModule = useHub((s) => s.selectModule);
  const openTask = useHub((s) => s.openTask);
  const filters = useFilters();

  const visible = useMemo(
    () => tasks.filter((x) => x.status !== 'done' && matchesFilters(x, filters)),
    [tasks, filters],
  );
  const firstOfSelected = visible.find((x) => x.module === selectedModule)?.id;

  return (
    <section aria-label={heading} className="flex min-h-0 w-[340px] shrink-0 flex-col">
      <header className="flex items-center justify-between px-1 pb-3">
        <h2 className="text-[17px] font-light tracking-tight text-text">{heading}</h2>
        <Count>{visible.length}</Count>
      </header>
      <div className="-mr-2 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pb-4 pr-2">
        {visible.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            selected={task.module === selectedModule}
            expanded={task.id === firstOfSelected}
            onSelect={() => selectModule(task.module === selectedModule ? undefined : task.module)}
            onOpen={() => openTask(task.id)}
            ctaLabel={t('tasks.list.openDetail')}
          />
        ))}
        {visible.length === 0 &&
          (tasks.length === 0 ? (
            <EmptyState pose="notebook" title={t('empty.tasks')} />
          ) : (
            <p className="px-1 py-6 text-sm text-text-muted">{t('tasks.list.empty')}</p>
          ))}
      </div>
    </section>
  );
}
