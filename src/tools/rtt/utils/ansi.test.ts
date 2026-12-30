import { describe, expect, it } from 'vitest';
import { detectLogPrefixColor, hasAnsiCodes, parseAnsi, stripAnsi } from './ansi';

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

  it('detects ANSI CSI/SGR codes via hasAnsiCodes', () => {
    expect(hasAnsiCodes('')).toBe(false);
    expect(hasAnsiCodes('I/main: plain log')).toBe(false);
    expect(hasAnsiCodes('\x1b[31mI/main: colored\x1b[0m')).toBe(true);
    expect(hasAnsiCodes('\x9b32mCSI\x9b0m')).toBe(true);
  });

  it('detects 5-color embedded firmware log prefixes', () => {
    // Error (RT-Thread, ESP-IDF, brackets, colon)
    expect(detectLogPrefixColor('E/drv: bus fault')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('E (1234) main: crash')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('[E] oops')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('[ERR] crc fail')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('[ERROR] fatal')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('ERR: timeout')).toBe('var(--log-error)');

    // Warn
    expect(detectLogPrefixColor('W/net: retry')).toBe('var(--log-warn)');
    expect(detectLogPrefixColor('W (42) wifi: weak')).toBe('var(--log-warn)');
    expect(detectLogPrefixColor('[W] low vbat')).toBe('var(--log-warn)');
    expect(detectLogPrefixColor('[WARN] drift')).toBe('var(--log-warn)');
    expect(detectLogPrefixColor('[WARNING] temp')).toBe('var(--log-warn)');
    expect(detectLogPrefixColor('WARN: queue full')).toBe('var(--log-warn)');

    // Info
    expect(detectLogPrefixColor('I/sys: boot ok')).toBe('var(--log-info)');
    expect(detectLogPrefixColor('I (10) app: started')).toBe('var(--log-info)');
    expect(detectLogPrefixColor('[I] ready')).toBe('var(--log-info)');
    expect(detectLogPrefixColor('[INFO] connected')).toBe('var(--log-info)');
    expect(detectLogPrefixColor('INFO: fw v1.0')).toBe('var(--log-info)');

    // Debug
    expect(detectLogPrefixColor('D/spi: tx 4B')).toBe('var(--log-debug)');
    expect(detectLogPrefixColor('D (99) i2c: ack')).toBe('var(--log-debug)');
    expect(detectLogPrefixColor('[D] tick')).toBe('var(--log-debug)');
    expect(detectLogPrefixColor('[DBG] val=7')).toBe('var(--log-debug)');
    expect(detectLogPrefixColor('[DEBUG] dump')).toBe('var(--log-debug)');
    expect(detectLogPrefixColor('DBG: step 1')).toBe('var(--log-debug)');

    // Trace / Verbose (5th distinct verified theme var)
    expect(detectLogPrefixColor('V/hal: enter')).toBe('var(--accent-cyan)');
    expect(detectLogPrefixColor('T/sched: switch')).toBe('var(--accent-cyan)');
    expect(detectLogPrefixColor('[TRACE] irq')).toBe('var(--accent-cyan)');
    expect(detectLogPrefixColor('[VERBOSE] detail')).toBe('var(--accent-cyan)');

    // Leading timestamp still detected, plain words do not false-match
    expect(detectLogPrefixColor('[00:01:02.345] E/sensor: fail')).toBe('var(--log-error)');
    expect(detectLogPrefixColor('Enable motor driver')).toBeNull();
    expect(detectLogPrefixColor('hello world')).toBeNull();
    expect(detectLogPrefixColor('')).toBeNull();
  });

  it('gives explicit ANSI sequences precedence over prefix fallback', () => {
    const coloredErrorPrefix = '\x1b[32mE/main: actually green\x1b[0m';
    expect(hasAnsiCodes(coloredErrorPrefix)).toBe(true);
    const spans = parseAnsi(coloredErrorPrefix);
    expect(spans[0].fg).toContain('--ansi-green');
    // Caller checks !hasAnsiCodes(line.text) before applying detectLogPrefixColor
    const fallbackTint = hasAnsiCodes(coloredErrorPrefix)
      ? null
      : detectLogPrefixColor(coloredErrorPrefix);
    expect(fallbackTint).toBeNull();
  });
});
