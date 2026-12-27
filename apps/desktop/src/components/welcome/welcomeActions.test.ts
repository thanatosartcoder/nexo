import { describe, expect, it, vi } from 'vitest';
import { fillNewTask, generateFlow, pickIdea, pickLanguage, pickTheme, toggleNotification } from './welcomeActions';

describe('step 5 actions', () => {
  it('a swatch applies the theme with the store action', () => {
    const setTheme = vi.fn();
    pickTheme({ setTheme }, 'forest');
    expect(setTheme).toHaveBeenCalledWith('forest');
  });

  it('a notice pill sends the same patch as Settings → General', () => {
    const send = vi.fn();
    toggleNotification({ send }, { sounds: false }, 'quotaExhausted');
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { notifications: { sounds: false, quotaExhausted: false } } });
    toggleNotification({ send }, { quotaExhausted: false }, 'quotaExhausted');
    expect(send).toHaveBeenLastCalledWith({ c: 'settings.update', patch: { notifications: { quotaExhausted: true } } });
    toggleNotification({ send }, undefined, 'prOrCi');
    expect(send).toHaveBeenLastCalledWith({ c: 'settings.update', patch: { notifications: { prOrCi: false } } });
  });

  it('a language pill switches with setLocale, and toasts when it fails', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    const showToast = vi.fn();
    await pickLanguage({ setLocale, showToast }, 'en');
    expect(setLocale).toHaveBeenCalledWith('en');
    expect(showToast).not.toHaveBeenCalled();
    await pickLanguage({ setLocale: () => Promise.reject(new Error('x')), showToast }, 'es');
    expect(showToast).toHaveBeenCalledWith({ kind: 'error', text: { key: 'settings.language.loadFailed' } });
  });
});

/** Stands in for an <input>: `value` is a prototype accessor, like HTMLInputElement's (React tracks the own one). */
class FakeInput {
  stored = '';
  events: string[] = [];
  focused = false;
  caret?: number;
  get value() {
    return this.stored;
  }
  set value(v: string) {
    this.stored = v;
  }
  dispatchEvent(e: Event) {
    this.events.push(`${e.type}:${e.bubbles}`);
    return true;
  }
  focus() {
    this.focused = true;
  }
  setSelectionRange(a: number) {
    this.caret = a;
  }
}

describe('step 6 actions', () => {
  it('fillNewTask writes the prompt through the native setter, fires a bubbling input event and focuses', () => {
    const el = new FakeInput();
    expect(fillNewTask(el as unknown as HTMLInputElement, 'Explain it')).toBe(true);
    expect(el.stored).toBe('Explain it');
    expect(el.events).toEqual(['input:true']);
    expect(el.focused).toBe(true);
    expect(el.caret).toBe(10);
  });

  it('fillNewTask does nothing without the field', () => expect(fillNewTask(null, 'x')).toBe(false));

  it('an idea closes the welcome without flying, then fills #new-task; it never creates a task', () => {
    const calls: string[] = [];
    const send = vi.fn();
    pickIdea(
      {
        finish: (o) => calls.push(`finish:${o?.fly}`),
        dismissStarter: () => calls.push('dismissStarter'),
        later: (fn) => {
          calls.push('later');
          fn();
        },
        fill: (p) => {
          calls.push(`fill:${p}`);
          return true;
        },
      },
      'Add tests',
    );
    expect(calls).toEqual(['dismissStarter', 'finish:false', 'later', 'fill:Add tests']);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('custom flow pill', () => {
  const deps = (generating: boolean) => {
    const log: string[] = [];
    return {
      log,
      d: {
        dismissStarter: () => log.push('dismissStarter'),
        dismiss: () => log.push('dismiss'),
        isGenerating: () => generating,
        setGenerating: (on: boolean) => log.push(`generating:${on}`),
        send: (c: { c: string }) => log.push(c.c),
        setSection: (s: string) => log.push(`section:${s}`),
      },
    };
  };
  it('does what starterActions.flow does', () => {
    const { log, d } = deps(false);
    generateFlow(d);
    expect(log).toEqual(['dismissStarter', 'dismiss', 'generating:true', 'flow.generateFromRepo', 'section:workflows']);
  });
  it('only closes while another generation runs', () => {
    const { log, d } = deps(true);
    generateFlow(d);
    expect(log).toEqual(['dismissStarter', 'dismiss']);
  });
});
