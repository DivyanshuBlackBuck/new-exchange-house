import { Directory, File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { toCsv, type Cell } from '@/utils/csv';
import { newId } from '@/utils/ids';

/**
 * Local files only (Spark plan: no Cloud Storage). Exports are written to the app's private folder
 * and handed to Android's share sheet (save to Drive/Files, WhatsApp, email…). Photos are copied
 * into app storage so they survive the gallery item being deleted.
 */
const safeName = (s: string) => s.replace(/[^\w.-]+/g, '_').slice(0, 80);

function exportsDir(): Directory {
  const d = new Directory(Paths.document, 'exports');
  if (!d.exists) d.create({ intermediates: true });
  return d;
}

async function share(uri: string, mimeType: string, title: string) {
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: mimeType });
}

export async function writeText(name: string, text: string): Promise<string> {
  const f = new File(exportsDir(), safeName(name));
  if (f.exists) f.delete();
  f.create();
  await f.write(text);
  return f.uri;
}

export async function shareCsv(name: string, rows: Cell[][]) {
  const uri = await writeText(`${name}.csv`, toCsv(rows));
  await share(uri, 'text/csv', name);
  return uri;
}

export async function shareJson(name: string, text: string) {
  const uri = await writeText(`${name}.json`, text);
  await share(uri, 'application/json', name);
  return uri;
}

/** HTML → PDF file → share sheet. */
export async function sharePdf(name: string, html: string) {
  const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
  const dest = new File(exportsDir(), safeName(`${name}.pdf`));
  if (dest.exists) dest.delete();
  new File(uri).moveSync(dest);
  await share(dest.uri, 'application/pdf', name);
  return dest.uri;
}

/** Opens the Android print dialog (any printer or "Save as PDF"). */
export const printHtml = (html: string) => Print.printAsync({ html });

/** Picks a backup file with the Android document picker; returns its text. */
export async function pickTextFile(): Promise<{ name: string; text: string } | null> {
  const r = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
  if (r.canceled || !r.assets?.length) return null;
  const a = r.assets[0];
  if ((a.size ?? 0) > 50 * 1024 * 1024) throw new Error('too_large');
  return { name: a.name, text: await new File(a.uri).text() };
}

/** Picks (or takes) a photo and keeps a private copy. Returns the local URI. */
export async function pickPhoto(source: 'library' | 'camera'): Promise<string | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: true };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return null;
  }
  const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.length) return null;
  const dir = new Directory(Paths.document, 'photos');
  if (!dir.exists) dir.create({ intermediates: true });
  const src = new File(r.assets[0].uri);
  const dest = new File(dir, `${newId()}.${src.extension.replace('.', '') || 'jpg'}`);
  src.copySync(dest);
  return dest.uri;
}

export function deleteLocalFile(uri: string) {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

/** Reads a local image as a data: URI (for embedding the shop logo in printed PDFs). */
export async function fileAsDataUri(uri: string): Promise<string | null> {
  try {
    const f = new File(uri);
    if (!f.exists) return null;
    const ext = f.extension.replace('.', '').toLowerCase();
    return `data:image/${ext === 'png' ? 'png' : 'jpeg'};base64,${await f.base64()}`;
  } catch {
    return null;
  }
}
