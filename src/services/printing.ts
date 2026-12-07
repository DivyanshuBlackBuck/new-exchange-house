import AsyncStorage from '@react-native-async-storage/async-storage';
import type { TFunction } from 'i18next';
import type { Business } from '@/types/models';
import type { BusinessDocument } from '@/features/documents/types';
import { documentHtml } from '@/features/print/templates';
import { fileAsDataUri } from './files';

/** Document HTML with the shop logo (stored on this phone) embedded as a data URI. */
export async function documentHtmlWithLogo(b: Business, doc: BusinessDocument, t: TFunction, lang: string): Promise<string> {
  const uri = await AsyncStorage.getItem(`logo:${b.id}`);
  return documentHtml(b, doc, t, lang, uri ? await fileAsDataUri(uri) : null);
}
