import AsyncStorage from '@react-native-async-storage/async-storage';

const SERVER_URL_KEY = 'elites_server_url_v2';
const LEGACY_SERVER_URL_KEY = 'elites_server_url';
const LEGACY_EMULATOR_URL = 'http://10.0.2.2:4000';
const PRODUCTION_SERVER_URL = 'https://elites-api-production.up.railway.app';
const GOOGLE_WEB_CLIENT_ID_KEY = 'elites_google_web_client_id';

const DEFAULT_SERVER_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/+$/, '') ||
  PRODUCTION_SERVER_URL;

const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID?.trim() || '';

let cachedServerUrl: string | null = null;
let pendingServerUrlPromise: Promise<string> | null = null;
let cacheVersion = 0;

let cachedGoogleWebClientId: string | null = null;
let pendingGoogleClientIdPromise: Promise<string> | null = null;
let googleCacheVersion = 0;

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(trimmed)) {
    throw new Error('Server URL must start with http:// or https://');
  }
  return trimmed;
}

function isLegacyEmulatorOverride(url: string): boolean {
  return (
    url === LEGACY_EMULATOR_URL &&
    DEFAULT_SERVER_URL.toLowerCase().startsWith('https://')
  );
}

async function resolveServerUrl(startVersion: number): Promise<string> {
  const storedV2 = await AsyncStorage.getItem(SERVER_URL_KEY);
  if (cacheVersion !== startVersion) {
    return cachedServerUrl ?? DEFAULT_SERVER_URL;
  }

  if (storedV2) {
    try {
      const normalized = normalizeServerUrl(storedV2);
      cachedServerUrl = normalized;
      return normalized;
    } catch {
      await AsyncStorage.removeItem(SERVER_URL_KEY);
      if (cacheVersion !== startVersion) {
        return cachedServerUrl ?? DEFAULT_SERVER_URL;
      }
    }
  }

  const legacyStored = await AsyncStorage.getItem(LEGACY_SERVER_URL_KEY);
  if (cacheVersion !== startVersion) {
    return cachedServerUrl ?? DEFAULT_SERVER_URL;
  }

  if (legacyStored) {
    let normalizedLegacy: string | null = null;
    try {
      normalizedLegacy = normalizeServerUrl(legacyStored);
    } catch {
      normalizedLegacy = null;
    }

    // Clear the legacy key so APK upgrades do not stay pinned to the old 10.0.2.2 default.
    await AsyncStorage.removeItem(LEGACY_SERVER_URL_KEY);
    if (cacheVersion !== startVersion) {
      return cachedServerUrl ?? DEFAULT_SERVER_URL;
    }

    if (normalizedLegacy && !isLegacyEmulatorOverride(normalizedLegacy)) {
      await AsyncStorage.setItem(SERVER_URL_KEY, normalizedLegacy);
      if (cacheVersion !== startVersion) {
        return cachedServerUrl ?? DEFAULT_SERVER_URL;
      }
      cachedServerUrl = normalizedLegacy;
      return normalizedLegacy;
    }
  }

  cachedServerUrl = DEFAULT_SERVER_URL;
  return DEFAULT_SERVER_URL;
}

export async function getServerUrl(): Promise<string> {
  if (cachedServerUrl) {
    return cachedServerUrl;
  }
  if (!pendingServerUrlPromise) {
    const startVersion = cacheVersion;
    pendingServerUrlPromise = resolveServerUrl(startVersion).finally(() => {
      if (cacheVersion === startVersion) {
        pendingServerUrlPromise = null;
      }
    });
  }
  return pendingServerUrlPromise;
}

export async function setServerUrl(raw: string): Promise<string> {
  const normalized = normalizeServerUrl(raw);
  cacheVersion += 1;
  pendingServerUrlPromise = null;
  cachedServerUrl = normalized;
  await Promise.all([
    AsyncStorage.setItem(SERVER_URL_KEY, normalized),
    AsyncStorage.removeItem(LEGACY_SERVER_URL_KEY),
  ]);
  return normalized;
}

export function normalizeGoogleWebClientId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed && /\s/.test(trimmed)) {
    throw new Error('Google Web Client ID cannot contain spaces');
  }
  return trimmed;
}

async function resolveGoogleWebClientId(startVersion: number): Promise<string> {
  const stored = await AsyncStorage.getItem(GOOGLE_WEB_CLIENT_ID_KEY);
  if (googleCacheVersion !== startVersion) {
    return cachedGoogleWebClientId ?? DEFAULT_GOOGLE_WEB_CLIENT_ID;
  }

  if (stored !== null) {
    const normalized = stored.trim();
    if (normalized && !/\s/.test(normalized)) {
      cachedGoogleWebClientId = normalized;
      return normalized;
    }
    await AsyncStorage.removeItem(GOOGLE_WEB_CLIENT_ID_KEY);
    if (googleCacheVersion !== startVersion) {
      return cachedGoogleWebClientId ?? DEFAULT_GOOGLE_WEB_CLIENT_ID;
    }
  }

  cachedGoogleWebClientId = DEFAULT_GOOGLE_WEB_CLIENT_ID;
  return DEFAULT_GOOGLE_WEB_CLIENT_ID;
}

export async function getGoogleWebClientId(): Promise<string> {
  if (cachedGoogleWebClientId !== null) {
    return cachedGoogleWebClientId;
  }
  if (!pendingGoogleClientIdPromise) {
    const startVersion = googleCacheVersion;
    pendingGoogleClientIdPromise = resolveGoogleWebClientId(startVersion).finally(() => {
      if (googleCacheVersion === startVersion) {
        pendingGoogleClientIdPromise = null;
      }
    });
  }
  return pendingGoogleClientIdPromise;
}

export async function setGoogleWebClientId(raw: string): Promise<string> {
  const normalized = normalizeGoogleWebClientId(raw);
  googleCacheVersion += 1;
  pendingGoogleClientIdPromise = null;

  if (!normalized) {
    cachedGoogleWebClientId = DEFAULT_GOOGLE_WEB_CLIENT_ID;
    await AsyncStorage.removeItem(GOOGLE_WEB_CLIENT_ID_KEY);
    return DEFAULT_GOOGLE_WEB_CLIENT_ID;
  }

  cachedGoogleWebClientId = normalized;
  await AsyncStorage.setItem(GOOGLE_WEB_CLIENT_ID_KEY, normalized);
  return normalized;
}
