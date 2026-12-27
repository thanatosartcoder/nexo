import type { HubCommand } from '@hub/shared';
import type { Section } from '../../state/store';

export interface StarterDeps {
  send: (c: HubCommand) => void;
  /** Focuses the TopBar new-task input (it also imports pasted ticket links). */
  focusNewTask: () => void;
  dismiss: () => void;
  isGenerating: () => boolean;
  setGenerating: (on: boolean) => void;
  setSection: (s: Section) => void;
}

/** The three starter-card actions: each closes the card first. */
export function starterActions(d: StarterDeps) {
  return {
    firstTask: () => {
      d.dismiss();
      d.focusNewTask();
    },
    flow: () => {
      d.dismiss();
      // Same guard as WorkflowsScreen: one generation at a time.
      if (d.isGenerating()) return;
      d.setGenerating(true);
      d.send({ c: 'flow.generateFromRepo' });
      d.setSection('workflows');
    },
    ticket: () => {
      d.dismiss();
      d.focusNewTask();
    },
  };
}
