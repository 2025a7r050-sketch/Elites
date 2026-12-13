import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, registerAuthCallbacks } from '../services/apiClient';
import { authStorage } from '../services/authStorage';
import { socketService } from '../services/socketService';
import type { AuthUser } from '../types/api';

interface AuthContextValue {
  user: AuthUser | null;
  accessToken: string | null;
  isRestoring: boolean;
  isSocketConnected: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  register: (input: {
    username: string;
    email: string;
    password: string;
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

  const login = useCallback(
    async (identifier: string, password: string) => {
      const data = await apiRequest<{ user: AuthUser; accessToken: string }>(
        '/api/v1/auth/login',
        {
          method: 'POST',
          auth: false,
          body: { identifier, password },
        },
      );
      await authStorage.setSession(data.accessToken, data.user);
      setAccessToken(data.accessToken);
      setUser(data.user);
      await bindSocket(data.accessToken);
    },
    [bindSocket],
  );

  const register = useCallback(
    async (input: {
      username: string;
      email: string;
      password: string;
      displayName: string;
    }) => {
      const data = await apiRequest<{ user: AuthUser; accessToken: string }>(
        '/api/v1/auth/register',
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
        login,
        register,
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
