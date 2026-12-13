import * as SecureStore from 'expo-secure-store';
import type { AuthUser } from '../types/api';

const ACCESS_TOKEN_KEY = 'elites_access_token';
const USER_PROFILE_KEY = 'elites_user_profile';

export const authStorage = {
  async getAccessToken(): Promise<string | null> {
    return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
  },

  async setAccessToken(token: string): Promise<void> {
    await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token);
  },

  async getUser(): Promise<AuthUser | null> {
    const raw = await SecureStore.getItemAsync(USER_PROFILE_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as AuthUser;
    } catch {
      return null;
    }
  },

  async setSession(token: string, user: AuthUser): Promise<void> {
    await Promise.all([
      SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token),
      SecureStore.setItemAsync(USER_PROFILE_KEY, JSON.stringify(user)),
    ]);
  },

  async clearSession(): Promise<void> {
    await Promise.all([
      SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
      SecureStore.deleteItemAsync(USER_PROFILE_KEY),
    ]);
  },
};
