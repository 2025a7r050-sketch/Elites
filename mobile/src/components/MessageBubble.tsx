import React, { memo, useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import type { GroupRole, MessageDto } from '../types/api';

interface MessageBubbleProps {
  message: MessageDto;
  currentUserId: string;
  myRole: GroupRole;
  onOpenImage: (url: string) => void;
  onOpenVideo: (url: string) => void;
  onRequestDelete: (message: MessageDto) => void;
}

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

export const MessageBubble = memo(function MessageBubble({
  message,
  currentUserId,
  myRole,
  onOpenImage,
  onOpenVideo,
  onRequestDelete,
}: MessageBubbleProps) {
  const isOwn = message.senderId === currentUserId;
  const canDelete = isOwn || myRole === 'OWNER' || myRole === 'ADMIN';

  const handleLongPress = useCallback(() => {
    if (canDelete && message.type !== 'SYSTEM') {
      onRequestDelete(message);
    }
  }, [canDelete, message, onRequestDelete]);

  const handlePressImage = useCallback(() => {
    if (message.mediaUrl) {
      onOpenImage(message.mediaUrl);
    }
  }, [message.mediaUrl, onOpenImage]);

  const handlePressVideo = useCallback(() => {
    if (message.mediaUrl) {
      onOpenVideo(message.mediaUrl);
    }
  }, [message.mediaUrl, onOpenVideo]);

  if (message.type === 'SYSTEM') {
    return (
      <View style={styles.systemWrap}>
        <View style={styles.systemPill}>
          <Text style={styles.systemText}>{message.content ?? 'System update'}</Text>
        </View>
      </View>
    );
  }

  const formattedTime = timeFormatter.format(new Date(message.createdAt));

  return (
    <View style={[styles.row, isOwn ? styles.rowOwn : styles.rowOther]}>
      <Pressable
        onLongPress={handleLongPress}
        delayLongPress={350}
        style={({ pressed }) => [
          styles.bubble,
          isOwn ? styles.bubbleOwn : styles.bubbleOther,
          pressed && canDelete ? styles.bubblePressed : null,
        ]}
      >
        {!isOwn ? (
          <Text style={styles.senderName}>{message.sender.displayName}</Text>
        ) : null}

        {message.type === 'IMAGE' && message.mediaUrl ? (
          <Pressable onPress={handlePressImage} onLongPress={handleLongPress}>
            <Image
              source={{ uri: message.mediaUrl }}
              style={styles.mediaImage}
              contentFit="cover"
              transition={150}
            />
          </Pressable>
        ) : null}

        {message.type === 'VIDEO' && message.mediaUrl ? (
          <Pressable
            onPress={handlePressVideo}
            onLongPress={handleLongPress}
            style={({ pressed }) => [
              styles.videoCard,
              pressed ? styles.bubblePressed : null,
            ]}
          >
            <View style={styles.playCircle}>
              <Text style={styles.playTriangle}>▶</Text>
            </View>
            <View style={styles.videoMeta}>
              <Text style={styles.videoTitle}>Video attachment</Text>
              <Text style={styles.videoSub}>Tap to play</Text>
            </View>
          </Pressable>
        ) : null}

        {message.content ? (
          <Text style={styles.messageText}>{message.content}</Text>
        ) : null}

        <Text style={[styles.timestamp, isOwn ? styles.timestampOwn : styles.timestampOther]}>
          {formattedTime}
        </Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  systemWrap: {
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  systemPill: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  systemText: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
  },
  row: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    flexDirection: 'row',
  },
  rowOwn: {
    justifyContent: 'flex-end',
  },
  rowOther: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '80%',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  bubbleOwn: {
    backgroundColor: '#2563EB',
    borderBottomRightRadius: 4,
  },
  bubbleOther: {
    backgroundColor: '#1E293B',
    borderBottomLeftRadius: 4,
  },
  bubblePressed: {
    opacity: 0.8,
  },
  senderName: {
    color: '#60A5FA',
    fontSize: 12,
    fontWeight: '700',
  },
  mediaImage: {
    width: 220,
    height: 180,
    borderRadius: 12,
    backgroundColor: '#0F172A',
  },
  videoCard: {
    width: 220,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#0F172A',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  playCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#3B82F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playTriangle: {
    color: '#FFFFFF',
    fontSize: 15,
    marginLeft: 2,
  },
  videoMeta: {
    flex: 1,
  },
  videoTitle: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '600',
  },
  videoSub: {
    color: '#94A3B8',
    fontSize: 12,
  },
  messageText: {
    color: '#F8FAFC',
    fontSize: 15,
    lineHeight: 20,
  },
  timestamp: {
    fontSize: 10,
    alignSelf: 'flex-end',
  },
  timestampOwn: {
    color: '#DBEAFE',
  },
  timestampOther: {
    color: '#94A3B8',
  },
});
