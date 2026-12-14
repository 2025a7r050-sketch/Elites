import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { getGoogleWebClientId } from '../config/serverConfig';
import { apiRequest, registerAuthCallbacks } from '../services/apiClient';
import { authStorage } from '../services/authStorage';
import { socketService } from '../services/socketService';
import type { AuthUser } from '../types/api';

interface RequestOtpResult {
  expiresInSeconds: number;
  retryAfterSeconds: number;
  devOtp?: string;
}

interface VerifyOtpResult {
  needsOnboarding: boolean;
  onboardingToken?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isRestoring: boolean;
  isSocketConnected: boolean;
  requestOtp: (email: string) => Promise<RequestOtpResult>;
  verifyOtp: (email: string, code: string) => Promise<VerifyOtpResult>;
  completeProfile: (input: {
    onboardingToken: string;
    username: string;
    displayName: string;
  }) => Promise<void>;
  signInWithGoogle: (idToken: string) => Promise<void>;
  logout: () => Promise<void>;
  reconnectSocket: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(true);
  const [isSocketConnected, setIsSocketConnected] = useState(false);

  const bindSocket = useCallback(async (token: string) => {
    const socket = await socketService.connect(token);
    setIsSocketConnected(socket.connected);
    socket.on('connect', () => setIsSocketConnected(true));
    socket.on('disconnect', () => setIsSocketConnected(false));
  }, []);

  const establishSession = useCallback(
    async (token: string, nextUser: AuthUser) => {
      await authStorage.setSession(token, nextUser);
      setAccessToken(token);
      setUser(nextUser);
      await bindSocket(token);
    },
    [bindSocket],
  );

  useEffect(() => {
    registerAuthCallbacks({
      onSessionExpired: () => {
        socketService.disconnect();
        setIsSocketConnected(false);
        setAccessToken(null);
        setUser(null);
      },
      onTokenRefreshed: (newToken, refreshedUser) => {
        setAccessToken(newToken);
        setUser(refreshedUser);
        void bindSocket(newToken);
      },
    });
  }, [bindSocket]);

  useEffect(() => {
    let active = true;

    async function restoreSession() {
      try {
        const [storedToken, storedUser] = await Promise.all([
          authStorage.getAccessToken(),
          authStorage.getUser(),
        ]);

        if (!active) return;

        if (storedToken && storedUser) {
          setAccessToken(storedToken);
          setUser(storedUser);
          await bindSocket(storedToken);
        }
      } finally {
        if (active) {
          setIsRestoring(false);
        }
      }
    }

    void restoreSession();

    return () => {
      active = false;
      socketService.disconnect();
    };
  }, [bindSocket]);

  const requestOtp = useCallback(async (email: string) => {
    return apiRequest<RequestOtpResult>('/api/v1/auth/otp/request', {
      method: 'POST',
      auth: false,
      body: { email },
    });
  }, []);

  const verifyOtp = useCallback(
    async (email: string, code: string): Promise<VerifyOtpResult> => {
      const data = await apiRequest<
        | { needsOnboarding: true; onboardingToken: string }
        | { needsOnboarding: false; user: AuthUser; accessToken: string }
      >('/api/v1/auth/otp/verify', {
        method: 'POST',
        auth: false,
        body: { email, code },
      });

      if (data.needsOnboarding) {
        return {
          needsOnboarding: true,
          onboardingToken: data.onboardingToken,
        };
      }

      await establishSession(data.accessToken, data.user);

      return { needsOnboarding: false };
    },
    [establishSession],
  );

  const completeProfile = useCallback(
    async (input: {
      onboardingToken: string;
      username: string;
      displayName: string;
    }) => {
      const data = await apiRequest<{ user: AuthUser; accessToken: string }>(
        '/api/v1/auth/otp/complete-profile',
        {
          method: 'POST',
          auth: false,
          body: input,
        },
      );

      await establishSession(data.accessToken, data.user);
    },
    [establishSession],
  );

  const signInWithGoogle = useCallback(
    async (idToken: string) => {
      const data = await apiRequest<{ user: AuthUser; accessToken: string }>(
        '/api/v1/auth/google',
        {
          method: 'POST',
          auth: false,
          body: { idToken },
        },
      );

      await establishSession(data.accessToken, data.user);
    },
    [establishSession],
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/v1/auth/logout', {
        method: 'POST',
        auth: false,
        retryOnUnauthorized: false,
      });
    } catch {
      // Clear local session regardless of network availability.
    } finally {
      try {
        if (GoogleSignin.hasPreviousSignIn()) {
          const webClientId = await getGoogleWebClientId();
          GoogleSignin.configure(webClientId ? { webClientId } : {});
          await GoogleSignin.signOut();
        }
      } catch {
        // Ignore if Google Sign-In wasn't configured or available.
      }
      socketService.disconnect();
      setIsSocketConnected(false);
      await authStorage.clearSession();
      setAccessToken(null);
      setUser(null);
    }
  }, []);

  const reconnectSocket = useCallback(async () => {
    if (accessToken) {
      await bindSocket(accessToken);
    }
  }, [accessToken, bindSocket]);

  return (
    <AuthContext.Provider
      value={{
        user,
        accessToken,
        isRestoring,
        isSocketConnected,
        requestOtp,
        verifyOtp,
        completeProfile,
        signInWithGoogle,
        logout,
        reconnectSocket,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
