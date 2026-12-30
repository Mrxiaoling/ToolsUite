import { describe, expect, it } from 'vitest';
import { parseAnsi, stripAnsi } from './ansi';

describe('ansi utils', () => {
  it('returns plain text untouched when no escapes exist', () => {
    expect(stripAnsi('hello RTT 中文')).toBe('hello RTT 中文');
    expect(parseAnsi('hello RTT 中文')).toEqual([{ text: 'hello RTT 中文' }]);
  });

  it('strips SGR, SEGGER RTT_CTRL_*, CSI cursor, and OSC sequences', () => {
    const input =
      '\x1b[1;31mERROR\x1b[0m \x1b[2;32mOK\x1b[0m \x1b[2J\x1b]0;title\x07done\x1b[4;34mlink\x1b[0m';
    expect(stripAnsi(input)).toBe('ERROR OK donelink');
  });

  it('parses standard, bright, bold/dim/italic/underline, and reset SGR codes', () => {
    const spans = parseAnsi('\x1b[1;31mERR\x1b[0m plain \x1b[2;3;4;92mOK\x1b[0m');
    expect(spans).toHaveLength(3);
    expect(spans[0].text).toBe('ERR');
    expect(spans[0].bold).toBe(true);
    expect(spans[0].fg).toContain('--ansi-red');

    expect(spans[1]).toEqual({ text: ' plain ' });

    expect(spans[2].text).toBe('OK');
    expect(spans[2].dim).toBe(true);
    expect(spans[2].italic).toBe(true);
    expect(spans[2].underline).toBe(true);
    expect(spans[2].fg).toContain('--ansi-bright-green');
  });

  it('supports background colors and 256-color / truecolor codes', () => {
    const spans = parseAnsi('\x1b[44;37mBG\x1b[38;5;196mR\x1b[48;2;10;20;30mT\x1b[0m');
    expect(spans[0].bg).toContain('--ansi-blue');
    expect(spans[0].fg).toContain('--ansi-white');
    expect(spans[1].fg).toBe('rgb(255, 0, 0)');
    expect(spans[2].bg).toBe('rgb(10, 20, 30)');
  });

  it('handles SEGGER RTT_CTRL_* codes cleanly without leaking escape chars', () => {
    const segger = '\x1b[24;41m\x1b[1;37mFAULT\x1b[0m normal';
    const spans = parseAnsi(segger);
    expect(spans[0].text).toBe('FAULT');
    expect(spans[0].bg).toContain('--ansi-red');
    expect(spans[0].fg).toContain('--ansi-white');
    expect(spans[0].bold).toBe(true);
    expect(spans[1]).toEqual({ text: ' normal' });
  });

  it('handles partial/empty input safely', () => {
    expect(parseAnsi('')).toEqual([]);
    expect(stripAnsi('')).toBe('');
  });
});
