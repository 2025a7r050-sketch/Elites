import React, { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';

interface AvatarProps {
  name: string;
  imageUrl?: string | null;
  size?: number;
  isOnline?: boolean;
  showPresence?: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase();
}

export const Avatar = memo(function Avatar({
  name,
  imageUrl,
  size = 44,
  isOnline = false,
  showPresence = false,
}: AvatarProps) {
  const radius = size / 2;
  const dotSize = Math.max(10, Math.round(size * 0.27));

  return (
    <View style={[styles.wrapper, { width: size, height: size }]}>
      {imageUrl ? (
        <Image
          source={{ uri: imageUrl }}
          style={{ width: size, height: size, borderRadius: radius }}
          contentFit="cover"
          transition={150}
        />
      ) : (
        <View
          style={[
            styles.fallback,
            { width: size, height: size, borderRadius: radius },
          ]}
        >
          <Text style={[styles.initials, { fontSize: Math.round(size * 0.36) }]}>
            {getInitials(name)}
          </Text>
        </View>
      )}
      {showPresence ? (
        <View
          style={[
            styles.dot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: isOnline ? '#22C55E' : '#64748B',
            },
          ]}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
  },
  fallback: {
    backgroundColor: '#1D4ED8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: '#F8FAFC',
    fontWeight: '700',
  },
  dot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    borderWidth: 2,
    borderColor: '#0F172A',
  },
});
