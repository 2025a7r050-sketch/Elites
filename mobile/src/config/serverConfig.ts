import AsyncStorage from '@react-native-async-storage/async-storage';

const SERVER_URL_KEY = 'elites_server_url';
const DEFAULT_SERVER_URL =
  process.env.EXPO_PUBLIC_API_URL?.trim() || 'http://10.0.2.2:4000';

let cachedServerUrl: string | null = null;

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(trimmed)) {
    throw new Error('Server URL must start with http:// or https://');
  }
  return trimmed;
}

export async function getServerUrl(): Promise<string> {
  if (cachedServerUrl) {
    return cachedServerUrl;
  }
  const stored = await AsyncStorage.getItem(SERVER_URL_KEY);
  const resolved = stored ? stored : DEFAULT_SERVER_URL;
  cachedServerUrl = resolved;
  return resolved;
}

export async function setServerUrl(raw: string): Promise<string> {
  const normalized = normalizeServerUrl(raw);
  await AsyncStorage.setItem(SERVER_URL_KEY, normalized);
  cachedServerUrl = normalized;
  return normalized;
}
