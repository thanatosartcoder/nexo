const NAMES: Record<string, string> = { '⌘': 'Ctrl', '⇧': 'Shift', '⌥': 'Alt', '⌃': 'Ctrl' };

/** Tests run in Node, without a system in the user agent: they keep the Mac texts. */
const isMac = !/windows|linux/i.test(globalThis.navigator?.userAgent ?? '');

/** `⌘⇧N` on a Mac, `Ctrl+Shift+N` elsewhere. */
export function shortcutText(s: string, mac = isMac): string {
  return mac ? s : s.replace(/[⌘⇧⌥⌃]/g, (k) => `${NAMES[k]}+`);
}
