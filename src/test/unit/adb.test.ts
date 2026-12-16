import * as assert from 'node:assert/strict';
import { isAtLeast, parseLogcatLine, parsePidList } from '../../adb/logcatParser';
import { buildShellCommand, encodeInputText, isValidPackageName, quoteShellArgument } from '../../adb/shell';

describe('quoteShellArgument', () => {
  it('leaves safe arguments alone', () => {
    assert.equal(quoteShellArgument('com.example.app/.MainActivity'), 'com.example.app/.MainActivity');
  });

  it('quotes spaces and shell characters', () => {
    assert.equal(quoteShellArgument('a b;rm -rf /'), "'a b;rm -rf /'");
  });

  it('escapes single quotes', () => {
    assert.equal(quoteShellArgument("it's"), `'it'\\''s'`);
  });

  it('quotes the empty string', () => {
    assert.equal(quoteShellArgument(''), "''");
  });

  it('keeps a deep link with query parameters as one argument', () => {
    assert.equal(
      buildShellCommand(['am', 'start', '-d', 'myapp://x?a=1&b=2']),
      "am start -d 'myapp://x?a=1&b=2'",
    );
  });
});

describe('encodeInputText', () => {
  it('encodes spaces as %s', () => {
    assert.equal(encodeInputText('hello world'), 'hello%sworld');
  });

  it('rejects text input cannot type', () => {
    assert.throws(() => encodeInputText('héllo'), /printable ASCII/);
  });
});

describe('isValidPackageName', () => {
  it('accepts package names', () => {
    assert.ok(isValidPackageName('org.zipbook.housekeeping'));
  });

  it('rejects other strings', () => {
    for (const name of ['app', 'com.example;reboot', '1com.example', 'com..example', '']) {
      assert.ok(!isValidPackageName(name), name);
    }
  });
});

describe('parseLogcatLine', () => {
  it('parses a threadtime line', () => {
    assert.deepEqual(
      parseLogcatLine('12-16 10:42:01.123  1234  1250 I ActivityManager: Start proc 4321:com.x/u0a12'),
      {
        date: '12-16',
        time: '10:42:01.123',
        pid: 1234,
        tid: 1250,
        level: 'I',
        tag: 'ActivityManager',
        message: 'Start proc 4321:com.x/u0a12',
      },
    );
  });

  it('keeps colons inside the message', () => {
    assert.equal(
      parseLogcatLine('12-16 10:42:01.123  1  2 E App: error: bad: thing')?.message,
      'error: bad: thing',
    );
  });

  it('returns undefined for separators', () => {
    assert.equal(parseLogcatLine('--------- beginning of main'), undefined);
  });
});

describe('isAtLeast', () => {
  it('orders levels', () => {
    assert.ok(isAtLeast('E', 'W'));
    assert.ok(isAtLeast('W', 'W'));
    assert.ok(!isAtLeast('D', 'I'));
  });
});

describe('parsePidList', () => {
  it('parses pidof output', () => {
    assert.deepEqual(parsePidList('1234 5678\n'), [1234, 5678]);
    assert.deepEqual(parsePidList(''), []);
  });
});
