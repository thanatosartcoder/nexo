/** MCP server name of the browser a step may drive (Fase 27). */
export const BROWSER_SERVER = 'browser';

/**
 * Browser tools an agent may call. Left out on purpose: running code in the page or in Node, uploads and drops,
 * closing the person's window, and `browser_network_request`, whose headers can carry the session token.
 */
export const BROWSER_TOOLS: readonly string[] = [
  'browser_navigate',
  'browser_navigate_back',
  'browser_snapshot',
  'browser_find',
  'browser_click',
  'browser_hover',
  'browser_type',
  'browser_fill_form',
  'browser_select_option',
  'browser_press_key',
  'browser_wait_for',
  'browser_handle_dialog',
  'browser_tabs',
  'browser_resize',
  'browser_console_messages',
  'browser_network_requests',
  'browser_take_screenshot',
];

export const isBrowserTool = (name: string): boolean => BROWSER_TOOLS.includes(name);
