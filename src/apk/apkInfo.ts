import { parseManifest, type ApkManifest } from './manifest';
import { readZipEntry, ZipFormatError } from './zip';

/** Reads the package name, version and launcher activity of an APK file. */
export async function readApkInfo(apkPath: string): Promise<ApkManifest> {
  const manifest = await readZipEntry(apkPath, 'AndroidManifest.xml');
  if (!manifest) {
    throw new ZipFormatError('The file has no AndroidManifest.xml, so it is not an APK.');
  }
  return parseManifest(manifest);
}
