import type { Msg } from '@hub/shared';

/** Arguments that would make an allowed tool write or delete. */
export const DANGEROUS_ARGS = /(^|\s)(-delete|-exec|-execdir|--output|--force|-f|--follow|--hard|--no-verify|--watch|--write|--fix|-u|--update)(\s|$)/;

/** The same long flags joined to a value (`--output=x`); `=false` turns the flag off, except for a file name. */
export const DANGEROUS_ASSIGN = /^--(output=|(force|hard|watch|write|fix|update)=(?!false$))/;

export function words(cmd: string): string[] {
  return cmd.trim().split(/\s+/).filter(Boolean);
}

/** A command decision: `reason` is English (agents read it), `reasonMsg` its code for the permission prompt. */
export interface CommandVerdict {
  allow: boolean;
  reason?: string;
  reasonMsg?: Msg;
  canAlwaysAllow?: boolean;
}

export function deny(m: Msg, canAlwaysAllow: boolean): CommandVerdict {
  return { allow: false, reason: m.message, reasonMsg: m, canAlwaysAllow };
}
