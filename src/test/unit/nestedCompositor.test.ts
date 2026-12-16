import * as assert from 'node:assert/strict';
import { NESTED_DISPLAY, parseWindowSize, westonArgs } from '../../waydroid/nestedCompositor';

describe('nested compositor', () => {
  it('parses a WIDTHxHEIGHT window size', () => {
    assert.deepEqual(parseWindowSize('1920x1080'), { width: 1920, height: 1080 });
    assert.deepEqual(parseWindowSize(' 800 X 600 '), { width: 800, height: 600 });
  });

  it('falls back to 1280x800 for a malformed size', () => {
    assert.deepEqual(parseWindowSize(''), { width: 1280, height: 800 });
    assert.deepEqual(parseWindowSize('big'), { width: 1280, height: 800 });
  });

  it('runs weston on the X11 backend with the given socket and size', () => {
    assert.deepEqual(westonArgs(NESTED_DISPLAY, { width: 1280, height: 800 }), [
      '--backend=x11-backend.so',
      '--socket=wayland-waydroid',
      '--width=1280',
      '--height=800',
    ]);
  });
});
