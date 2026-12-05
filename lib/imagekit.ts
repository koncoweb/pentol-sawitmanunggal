import Constants from 'expo-constants';
import i18n from './i18n';

const DEFAULT_URL_ENDPOINT = 'https://ik.imagekit.io/darlingapp/pentolsawitmanunggal';

type ImageKitExtra = {
  imageKitUrlEndpoint?: string;
  imageKitPublicKey?: string;
};

type SqlClient = {
  query: (text: string, params?: unknown[]) => Promise<any>;
};

const extra = (Constants.expoConfig?.extra || {}) as ImageKitExtra;

const trimSlash = (value: string) => value.replace(/\/+$/, '');

export const imageKitUrlEndpoint = trimSlash(
  process.env.EXPO_PUBLIC_IMAGEKIT_URL_ENDPOINT || extra.imageKitUrlEndpoint || DEFAULT_URL_ENDPOINT
);

const publicKey = process.env.EXPO_PUBLIC_IMAGEKIT_PUBLIC_KEY || extra.imageKitPublicKey || '';

export const isImageKitConfigured = () => Boolean(publicKey);

const extensionForMime = (mimeType: string) => {
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('heic')) return 'heic';
  if (mimeType.includes('heif')) return 'heif';
  return 'jpg';
};

export const isImageKitUrl = (url: string | null | undefined) =>
  typeof url === 'string' && (url.startsWith(imageKitUrlEndpoint) || url.includes('ik.imagekit.io/'));

export const withImageKitTransform = (url: string, transform: string) => {
  if (!isImageKitUrl(url) || !transform) return url;
  const hashIndex = url.indexOf('#');
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : '';
  const withoutHash = hashIndex >= 0 ? url.slice(0, hashIndex) : url;
  const queryIndex = withoutHash.indexOf('?');
  const base = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const query = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : '';
  const parts = query.split('&').filter((part) => part && !part.startsWith('tr='));
  parts.unshift(`tr=${transform}`);
  return `${base}?${parts.join('&')}${hash}`;
};

type ImageKitUploadResponse = {
  fileId?: string;
  url?: string;
  filePath?: string;
  message?: string;
};

const signatureFor = async (db: SqlClient, token: string, expire: number) => {
  const result = await db.query(
    'SELECT imagekit_upload_signature($1, $2) AS signature',
    [token, String(expire)]
  );
  const signature = result?.rows?.[0]?.signature;
  return typeof signature === 'string' ? signature : '';
};

export const uploadHarvestPhoto = async (input: {
  db: SqlClient;
  uri?: string | null;
  base64?: string | null;
  mimeType?: string | null;
}) => {
  if (!publicKey) {
    throw new Error(i18n.t('input.error.imageKitNotConfigured'));
  }

  const mimeType = input.mimeType || 'image/jpeg';
  const fileName = `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${extensionForMime(mimeType)}`;
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  const expire = Math.floor(Date.now() / 1000) + 10 * 60;
  const signature = await signatureFor(input.db, token, expire);
  if (!signature) {
    throw new Error(i18n.t('input.error.imageKitNotConfigured'));
  }

  const form = new FormData();
  if (input.uri) {
    form.append('file', {
      uri: input.uri,
      name: fileName,
      type: mimeType,
    } as unknown as Blob);
  } else if (input.base64) {
    const payload = input.base64.startsWith('data:')
      ? input.base64
      : `data:${mimeType};base64,${input.base64}`;
    form.append('file', payload);
  } else {
    throw new Error('Photo data is not available');
  }

  form.append('fileName', fileName);
  form.append('folder', 'harvest');
  form.append('useUniqueFileName', 'true');
  form.append('publicKey', publicKey);
  form.append('signature', signature);
  form.append('expire', String(expire));
  form.append('token', token);

  const response = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST',
    body: form,
  });
  const body = (await response.json().catch(() => ({}))) as ImageKitUploadResponse;
  const filePath = body.filePath?.replace(/^\/+/, '');
  const url = filePath ? `${imageKitUrlEndpoint}/${filePath}` : body.url;
  if (!response.ok || !url || !body.fileId) {
    throw new Error(body.message || `ImageKit upload failed (${response.status})`);
  }

  return { fileId: body.fileId, url };
};
