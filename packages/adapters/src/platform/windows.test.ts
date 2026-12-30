import { describe, expect, it } from 'vitest';
import { resolveWindows, windowsDirs, type WinFs } from './windows';

const NODE = 'C:\\node\\node.exe';
const ENV = { Path: 'C:\\tools;"C:\\con espacio"', APPDATA: 'C:\\Users\\Ana Peña\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\Ana Peña' };
const NPM = `${ENV.APPDATA}\\npm`;
const files = (f: Record<string, string>): WinFs => ({ exists: (p) => p in f, read: (p) => f[p]! });

/** What npm's cmd-shim writes for a script run by node. */
const NPM_NODE = (target: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
const NPM_EXE = (target: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\${target}"   %*\r\n`;

describe('programs on Windows', () => {
  it('reads Path whatever its case and adds the usual folders', () => {
    const dirs = windowsDirs(ENV);
    expect(dirs.slice(0, 2)).toEqual(['C:\\tools', 'C:\\con espacio']);
    expect(dirs).toContain(NPM);
    expect(dirs).toContain('C:\\Users\\Ana Peña\\.local\\bin');
    // Relative entries would look inside the user's repository.
    expect(windowsDirs({ PATH: '.;bin;C:\\a' })).toEqual(['C:\\a']);
  });

  it('prefers the .exe and returns an absolute path', () => {
    const fs = files({ 'C:\\tools\\claude.exe': '', 'C:\\tools\\claude.cmd': '' });
    expect(resolveWindows('claude', ENV, fs, NODE)).toEqual({ file: 'C:\\tools\\claude.exe', args: [] });
  });

  it('runs what an npm shim points to, never the shim', () => {
    const js = files({ [`${NPM}\\claude.cmd`]: NPM_NODE('node_modules\\pkg\\cli.js') });
    expect(resolveWindows('claude', ENV, js, NODE)).toEqual({ file: NODE, args: [`${NPM}\\node_modules\\pkg\\cli.js`] });
    // OpenCode's script has no extension.
    const bare = files({ [`${NPM}\\opencode.cmd`]: NPM_NODE('node_modules\\opencode-ai\\bin\\opencode') });
    expect(resolveWindows('opencode', ENV, bare, NODE).args).toEqual([`${NPM}\\node_modules\\opencode-ai\\bin\\opencode`]);
    const exe = files({ [`${NPM}\\agy.cmd`]: NPM_EXE('node_modules\\agy\\agy.exe') });
    expect(resolveWindows('agy', ENV, exe, NODE)).toEqual({ file: `${NPM}\\node_modules\\agy\\agy.exe`, args: [] });
  });

  it('understands the shims pnpm writes', () => {
    const shim = '@SETLOCAL\r\n@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\pkg\\cli.js" %*\r\n) ELSE (\r\n  @SET PATHEXT=%PATHEXT:;.JS;=;%\r\n  node  "%~dp0\\..\\pkg\\cli.js" %*\r\n)\r\n';
    expect(resolveWindows('claude', ENV, files({ 'C:\\tools\\claude.cmd': shim }), NODE)).toEqual({ file: NODE, args: ['C:\\pkg\\cli.js'] });
  });

  it('refuses an unknown .cmd and says which one', () => {
    const fs = files({ 'C:\\tools\\claude.cmd': '@echo off\r\ncall other.bat %*\r\n' });
    const p = resolveWindows('claude', ENV, fs, NODE);
    expect(p.error).toContain('C:\\tools\\claude.cmd');
  });

  it('says when a program is missing', () => {
    expect(resolveWindows('claude', ENV, files({}), NODE).error).toBe('claude was not found on this computer');
  });

  it('runs scripts given by path with node (the fake CLIs of the tests)', () => {
    const fs = files({ 'D:\\repo\\bin\\fake-cli.mjs': '' });
    expect(resolveWindows('D:\\repo\\bin\\fake-cli.mjs', ENV, fs, NODE)).toEqual({ file: NODE, args: ['D:\\repo\\bin\\fake-cli.mjs'] });
  });
});
