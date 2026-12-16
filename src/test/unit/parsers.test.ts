import * as assert from 'node:assert/strict';
import {
  findApplicationId,
  parseAppList,
  parseBusctlSession,
  parseLeaseFile,
  parseStatusText,
  resolveWaylandSocket,
} from '../../waydroid/parsers';
import { findReportedError } from '../../waydroid/waydroidClient';

describe('parseBusctlSession', () => {
  it('returns undefined for an empty dictionary (no session)', () => {
    assert.equal(parseBusctlSession('{"type":"a{ss}","data":[{}]}'), undefined);
  });

  it('reads the session fields', () => {
    const json = JSON.stringify({
      type: 'a{ss}',
      data: [{ state: 'RUNNING', user_name: 'alice', user_id: '1000', wayland_display: 'wayland-0' }],
    });
    assert.deepEqual(parseBusctlSession(json), {
      containerState: 'RUNNING',
      userName: 'alice',
      userId: '1000',
      waylandDisplay: 'wayland-0',
    });
  });

  it('treats Python "None" values as missing', () => {
    const json = '{"type":"a{ss}","data":[{"state":"FROZEN","wayland_display":"None"}]}';
    assert.equal(parseBusctlSession(json)?.waylandDisplay, undefined);
  });

  it('rejects replies of another type', () => {
    assert.throws(() => parseBusctlSession('{"type":"s","data":["x"]}'), /Unexpected GetSession reply/);
  });
});

describe('parseStatusText', () => {
  it('returns undefined when the session is stopped', () => {
    assert.equal(parseStatusText('Session:\tSTOPPED\nVendor type:\tMAINLINE\n'), undefined);
  });

  it('reads a running session', () => {
    const text = [
      'Session:\tRUNNING',
      'Container:\tFROZEN',
      'Vendor type:\tMAINLINE',
      'IP address:\t192.168.240.112',
      'Session user:\talice(1000)',
      'Wayland display:\twayland-0',
    ].join('\n');
    assert.deepEqual(parseStatusText(text), {
      containerState: 'FROZEN',
      ipAddress: '192.168.240.112',
      userName: 'alice',
      userId: '1000',
      waylandDisplay: 'wayland-0',
    });
  });

  it('ignores an UNKNOWN IP address', () => {
    assert.equal(parseStatusText('Session:\tRUNNING\nIP address:\tUNKNOWN')?.ipAddress, undefined);
  });
});

describe('parseAppList', () => {
  it('parses blocks, sorted by name', () => {
    const text = [
      'Name: Settings',
      'packageName: com.android.settings',
      'categories:',
      '\tandroid.intent.category.LAUNCHER',
      'Name: Calculator',
      'packageName: org.lineageos.calc',
      'categories:',
      '\tandroid.intent.category.LAUNCHER',
      '\tandroid.intent.category.APP_CALCULATOR',
      '',
    ].join('\n');
    assert.deepEqual(parseAppList(text), [
      {
        name: 'Calculator',
        packageName: 'org.lineageos.calc',
        categories: ['android.intent.category.LAUNCHER', 'android.intent.category.APP_CALCULATOR'],
      },
      {
        name: 'Settings',
        packageName: 'com.android.settings',
        categories: ['android.intent.category.LAUNCHER'],
      },
    ]);
  });

  it('skips blocks without a package name', () => {
    assert.deepEqual(parseAppList('Name: Broken\ncategories:\n'), []);
  });
});

describe('parseLeaseFile', () => {
  it('finds the IP address', () => {
    const lease = '1765900000 00:16:3e:f9:d3:03 192.168.240.112 waydroid 01:00:16:3e:f9:d3:03\n';
    assert.equal(parseLeaseFile(lease), '192.168.240.112');
  });

  it('returns undefined for an empty file', () => {
    assert.equal(parseLeaseFile(''), undefined);
  });
});

describe('resolveWaylandSocket', () => {
  it('joins a relative display with XDG_RUNTIME_DIR', () => {
    assert.deepEqual(resolveWaylandSocket('wayland-1', '/run/user/1000/'), {
      display: 'wayland-1',
      socketPath: '/run/user/1000/wayland-1',
    });
  });

  it('uses an absolute display as the socket', () => {
    assert.equal(resolveWaylandSocket('/tmp/nested', '/run/user/1000').socketPath, '/tmp/nested');
  });

  it('falls back to wayland-0 like Waydroid does', () => {
    assert.equal(resolveWaylandSocket(undefined, '/run/user/1000').display, 'wayland-0');
  });

  it('has no socket path without a runtime directory', () => {
    assert.equal(resolveWaylandSocket('wayland-0', undefined).socketPath, undefined);
  });
});

describe('findApplicationId', () => {
  it('reads Groovy syntax', () => {
    assert.equal(
      findApplicationId('android {\n  defaultConfig {\n    applicationId "com.example.app"\n  }\n}'),
      'com.example.app',
    );
  });

  it('reads Kotlin DSL syntax', () => {
    assert.equal(findApplicationId('defaultConfig {\n    applicationId = "org.zip.book"\n}'), 'org.zip.book');
  });

  it('ignores applicationIdSuffix and comments', () => {
    assert.equal(findApplicationId('applicationIdSuffix = ".debug"\n// applicationId "x.y"'), undefined);
  });
});

describe('findReportedError', () => {
  it('detects errors that waydroid logs with exit code 0', () => {
    assert.equal(
      findReportedError('[10:00:00] WayDroid session is stopped\n'),
      'WayDroid session is stopped',
    );
  });

  it('strips the ERROR prefix', () => {
    assert.equal(
      findReportedError('ERROR: Action "shell" needs root access'),
      'Action "shell" needs root access',
    );
  });

  it('returns undefined for normal output', () => {
    assert.equal(findReportedError('Name: Settings\npackageName: com.android.settings'), undefined);
  });
});
