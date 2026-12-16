import { useMemo } from 'react';
import { useHub } from '../state/store';
import { matchesFilters, useFilters } from '../state/filters';
import { TaskCard } from './TaskCard';
import { Count } from './primitives';

/** Contextual list column (~340 px), selection synced with the city. */
export function TaskList({ title = 'Tareas activas' }: { title?: string }) {
  const tasks = useHub((s) => s.tasks);
  const selectedModule = useHub((s) => s.selectedModule);
  const selectModule = useHub((s) => s.selectModule);
  const openTask = useHub((s) => s.openTask);
  const filters = useFilters();

  const visible = useMemo(
    () => tasks.filter((t) => t.status !== 'done' && matchesFilters(t, filters)),
    [tasks, filters],
  );
  const firstOfSelected = visible.find((t) => t.module === selectedModule)?.id;

  return (
    <section aria-label={title} className="flex min-h-0 w-[340px] shrink-0 flex-col">
      <header className="flex items-center justify-between px-1 pb-3">
        <h2 className="text-[17px] font-light tracking-tight text-text">{title}</h2>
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
            ctaLabel="Ver detalle"
          />
        ))}
        {visible.length === 0 && (
          <p className="px-1 py-6 text-sm text-text-muted">Ninguna tarea coincide con los filtros.</p>
        )}
      </div>
    </section>
  );
}
