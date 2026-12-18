import { describe, expect, it } from 'vitest';
import { HubError, MSG_EN, type MsgCode, errorEvent, msg, nestMsg, noticeEvent, toErrorMsg } from './messages';

describe('messages', () => {
  it('builds an English fallback from the catalog', () => {
    expect(msg('task.merged', { title: 'Login', target: 'main', files: 2 })).toEqual({
      code: 'task.merged',
      params: { title: 'Login', target: 'main', files: 2 },
      message: '“Login” merged into main (2 files).',
    });
  });
  it('omits params when none are given', () => {
    expect(msg('memory.noteSaved')).toEqual({ code: 'memory.noteSaved', message: 'Note saved to the Context Hub.' });
  });
  it('keeps HubError messages and wraps anything else as error.raw', () => {
    const known = new HubError(msg('pr.commentPosted'));
    expect(known.message).toBe('Comment posted on GitHub.');
    expect(toErrorMsg(known).code).toBe('pr.commentPosted');
    expect(toErrorMsg(new Error('fatal: not a git repository'))).toEqual({
      code: 'error.raw',
      params: { detail: 'fatal: not a git repository' },
      message: 'fatal: not a git repository',
    });
    expect(toErrorMsg('boom').params).toEqual({ detail: 'boom' });
  });
  it('builds notice and error events that carry both message and msg', () => {
    const m = msg('arena.ready');
    expect(noticeEvent('info', m)).toEqual({ t: 'notice', tone: 'info', message: m.message, msg: m });
    expect(errorEvent(new Error('x'))).toEqual({ t: 'error', message: 'x', msg: toErrorMsg(new Error('x')) });
  });
  it('nests a coded reason inside another message', () => {
    const reason = msg('quota.reason.autoBudget', { cap: 80 });
    const m = msg('flow.noQuota', nestMsg('reason', reason));
    expect(m.params).toEqual({ reason: reason.message, reasonCode: 'quota.reason.autoBudget', 'reason.cap': 80 });
    expect(m.message).toBe('No quota: reached its weekly budget for automatic work (80 %)');
  });
  it('namespaces inner params so they never collide with the outer ones', () => {
    const inner = msg('quota.switch.sessionAt', { model: 'Opus', pct: 96 });
    const p = { model: 'Neon', days: 0, time: '10:00', ...nestMsg('reason', inner) };
    expect(p).toMatchObject({ model: 'Neon', 'reason.model': 'Opus', 'reason.pct': 96 });
    const outerKeys = ['model', 'days', 'time'];
    for (const k of Object.keys(nestMsg('reason', inner))) expect(outerKeys).not.toContain(k);
  });
  it('has English-only templates', () => {
    for (const tpl of Object.values(MSG_EN)) expect(tpl).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ«»]/);
  });
  it('renders every catalog template with no placeholder left over', () => {
    for (const [code, tpl] of Object.entries(MSG_EN)) {
      const params: Record<string, string | number> = {};
      for (const m of tpl.matchAll(/\{(\w+),\s*plural/g)) params[m[1]!] = 2;
      for (const m of tpl.matchAll(/\{(\w+),\s*select/g)) params[m[1]!] = 'x';
      for (const m of tpl.matchAll(/\{(\w+)\}/g)) params[m[1]!] ??= 'x';
      const { message } = msg(code as MsgCode, params);
      expect(message, code).not.toMatch(/[{}]/);
    }
  });
});
