import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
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
  requestOtp: (phoneNumber: string) => Promise<RequestOtpResult>;
  verifyOtp: (phoneNumber: string, code: string) => Promise<VerifyOtpResult>;
  completeProfile: (input: {
    onboardingToken: string;
    username: string;
    displayName: string;
  }) => Promise<void>;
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

  const requestOtp = useCallback(async (phoneNumber: string) => {
    return apiRequest<RequestOtpResult>('/api/v1/auth/otp/request', {
      method: 'POST',
      auth: false,
      body: { phoneNumber },
    });
  }, []);

  const verifyOtp = useCallback(
    async (phoneNumber: string, code: string): Promise<VerifyOtpResult> => {
      const data = await apiRequest<
        | { needsOnboarding: true; onboardingToken: string }
        | { needsOnboarding: false; user: AuthUser; accessToken: string }
      >('/api/v1/auth/otp/verify', {
        method: 'POST',
        auth: false,
        body: { phoneNumber, code },
      });

      if (data.needsOnboarding) {
        return {
          needsOnboarding: true,
          onboardingToken: data.onboardingToken,
        };
      }

      await authStorage.setSession(data.accessToken, data.user);
      setAccessToken(data.accessToken);
      setUser(data.user);
      await bindSocket(data.accessToken);

      return { needsOnboarding: false };
    },
    [bindSocket],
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

      await authStorage.setSession(data.accessToken, data.user);
      setAccessToken(data.accessToken);
      setUser(data.user);
      await bindSocket(data.accessToken);
    },
    [bindSocket],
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
