import * as assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { readApkInfo } from '../../apk/apkInfo';
import { ManifestFormatError, parseManifest } from '../../apk/manifest';
import { readZipEntry, ZipFormatError } from '../../apk/zip';
import { buildAxml, buildZip, type TestElement } from './apkBuilders';

const NAME = 0x01010003;

const sampleManifest: TestElement = {
  name: 'manifest',
  attributes: [
    { name: 'versionCode', value: 42, resourceId: 0x0101021b },
    { name: 'versionName', value: '2.1.0', resourceId: 0x0101021c },
    { name: 'package', value: 'com.example.app' },
  ],
  children: [
    {
      name: 'uses-sdk',
      attributes: [
        { name: 'minSdkVersion', value: 26, resourceId: 0x0101020c },
        { name: 'targetSdkVersion', value: 34, resourceId: 0x01010270 },
      ],
    },
    {
      name: 'application',
      attributes: [{ name: 'label', value: 'Example', resourceId: 0x01010001 }],
      children: [
        {
          name: 'activity',
          attributes: [{ name: 'name', value: '.SettingsActivity', resourceId: NAME }],
          children: [
            {
              name: 'intent-filter',
              children: [
                {
                  name: 'action',
                  attributes: [{ name: 'name', value: 'android.intent.action.VIEW', resourceId: NAME }],
                },
              ],
            },
          ],
        },
        {
          name: 'activity',
          attributes: [{ name: 'name', value: '.MainActivity', resourceId: NAME }],
          children: [
            {
              name: 'intent-filter',
              children: [
                {
                  name: 'action',
                  attributes: [{ name: 'name', value: 'android.intent.action.MAIN', resourceId: NAME }],
                },
                {
                  name: 'category',
                  attributes: [{ name: 'name', value: 'android.intent.category.LAUNCHER', resourceId: NAME }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const expected = {
  packageName: 'com.example.app',
  versionName: '2.1.0',
  versionCode: 42,
  minSdk: 26,
  targetSdk: 34,
  label: 'Example',
  launchActivity: 'com.example.app.MainActivity',
};

describe('parseManifest', () => {
  it('reads a UTF-16 manifest', () => {
    assert.deepEqual(parseManifest(buildAxml(sampleManifest)), expected);
  });

  it('reads a UTF-8 manifest', () => {
    assert.deepEqual(parseManifest(buildAxml(sampleManifest, { utf8: true })), expected);
  });

  it('identifies attributes by resource id when names are stripped', () => {
    assert.deepEqual(parseManifest(buildAxml(sampleManifest, { stripNames: true })), expected);
  });

  it('has no launch activity without a MAIN + LAUNCHER filter', () => {
    const manifest = parseManifest(
      buildAxml({ name: 'manifest', attributes: [{ name: 'package', value: 'com.example.service' }] }),
    );
    assert.equal(manifest.launchActivity, undefined);
  });

  it('rejects text XML', () => {
    assert.throws(() => parseManifest(Buffer.from('<manifest package="x.y"/>')), ManifestFormatError);
  });

  it('rejects a manifest without a package', () => {
    assert.throws(() => parseManifest(buildAxml({ name: 'manifest' })), /no package name/);
  });
});

describe('readZipEntry and readApkInfo', () => {
  let directory: string;

  before(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'waydroid-tools-test-'));
  });

  after(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const write = (name: string, data: Buffer): string => {
    const file = path.join(directory, name);
    writeFileSync(file, data);
    return file;
  };

  it('reads stored and deflated entries', async () => {
    const file = write(
      'mixed.zip',
      buildZip([
        { name: 'a.txt', data: Buffer.from('stored') },
        { name: 'b.txt', data: Buffer.from('deflated '.repeat(50)), deflate: true },
      ]),
    );
    assert.equal((await readZipEntry(file, 'a.txt'))?.toString(), 'stored');
    assert.equal((await readZipEntry(file, 'b.txt'))?.toString(), 'deflated '.repeat(50));
    assert.equal(await readZipEntry(file, 'missing'), undefined);
  });

  it('reads the manifest of an APK', async () => {
    const file = write(
      'app.apk',
      buildZip([
        { name: 'classes.dex', data: Buffer.alloc(1000) },
        { name: 'AndroidManifest.xml', data: buildAxml(sampleManifest), deflate: true },
      ]),
    );
    assert.deepEqual(await readApkInfo(file), expected);
  });

  it('rejects a file that is not a ZIP', async () => {
    const file = write('text.apk', Buffer.from('not a zip file at all, just some text that is long enough'));
    await assert.rejects(readApkInfo(file), ZipFormatError);
  });

  it('rejects a ZIP without a manifest', async () => {
    const file = write('empty.apk', buildZip([{ name: 'readme.txt', data: Buffer.from('hi') }]));
    await assert.rejects(readApkInfo(file), /no AndroidManifest\.xml/);
  });
});
