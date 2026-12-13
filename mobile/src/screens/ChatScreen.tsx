import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NavigationProp, RouteProp } from '@react-navigation/native';
import { MessageBubble } from '../components/MessageBubble';
import { VideoPreviewModal } from '../components/VideoPreviewModal';
import { useAuth } from '../context/AuthContext';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { apiRequest } from '../services/apiClient';
import { uploadMediaAssetToGroup } from '../services/mediaUpload';
import { socketService } from '../services/socketService';
import type { MessageDto } from '../types/api';

type ChatRoute = RouteProp<RootStackParamList, 'Chat'>;

export function ChatScreen({
  navigation,
  route,
}: {
  navigation: NavigationProp<RootStackParamList>;
  route: ChatRoute;
}) {
  const { groupId, myRole } = route.params;
  const { user, isSocketConnected } = useAuth();
  const [messages, setMessages] = useState<MessageDto[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);

  const typingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingRef = useRef(false);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <Pressable
          onPress={() => navigation.navigate('GroupDetails', { groupId, myRole })}
          style={({ pressed }) => [styles.infoBtn, pressed ? styles.pressed : null]}
        >
          <Text style={styles.infoBtnText}>Info</Text>
        </Pressable>
      ),
    });
  }, [groupId, myRole, navigation]);

  const loadInitialMessages = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest<{
        messages: MessageDto[];
        nextCursor: string | null;
        hasMore: boolean;
      }>(`/api/v1/groups/${groupId}/messages?limit=50`);

      // Backend returns newest-first; reverse to render chronological chat.
      setMessages([...data.messages].reverse());
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'Unable to load messages',
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  const loadOlderMessages = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingOlder || loading) return;
    setLoadingOlder(true);
    try {
      const data = await apiRequest<{
        messages: MessageDto[];
        nextCursor: string | null;
        hasMore: boolean;
      }>(`/api/v1/groups/${groupId}/messages?cursor=${nextCursor}&limit=50`);

      const olderChronological = [...data.messages].reverse();
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const uniqueOlder = olderChronological.filter((m) => !seen.has(m.id));
        return [...uniqueOlder, ...prev];
      });
      setNextCursor(data.nextCursor);
      setHasMore(data.hasMore);
    } catch {
      // Silently ignore transient scroll pagination failures
    } finally {
      setLoadingOlder(false);
    }
  }, [groupId, hasMore, loading, loadingOlder, nextCursor]);

  useEffect(() => {
    void loadInitialMessages();
  }, [loadInitialMessages]);

  useEffect(() => {
    const socket = socketService.getSocket();
    if (!socket) return;

    const handleNewMessage = (incoming: MessageDto) => {
      if (incoming.groupId !== groupId) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) return prev;
        return [...prev, incoming];
      });
    };

    const handleDeletedMessage = (payload: { groupId: string; messageId: string }) => {
      if (payload.groupId !== groupId) return;
      setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
    };

    const handleTypingStart = (payload: {
      groupId: string;
      userId: string;
      username: string;
    }) => {
      if (payload.groupId !== groupId || payload.userId === user?.id) return;
      setTypingUsers((prev) => ({ ...prev, [payload.userId]: payload.username }));
    };

    const handleTypingStop = (payload: { groupId: string; userId: string }) => {
      if (payload.groupId !== groupId) return;
      setTypingUsers((prev) => {
        if (!(payload.userId in prev)) return prev;
        const copy = { ...prev };
        delete copy[payload.userId];
        return copy;
      });
    };

    const handleMemberRemoved = (payload: { groupId: string; userId: string }) => {
      if (payload.groupId === groupId && payload.userId === user?.id) {
        Alert.alert('Removed from group', 'You are no longer a member of this group.');
        navigation.goBack();
      }
    };

    socket.on('message:new', handleNewMessage);
    socket.on('message:deleted', handleDeletedMessage);
    socket.on('typing:start', handleTypingStart);
    socket.on('typing:stop', handleTypingStop);
    socket.on('group:member_removed', handleMemberRemoved);

    return () => {
      socket.off('message:new', handleNewMessage);
      socket.off('message:deleted', handleDeletedMessage);
      socket.off('typing:start', handleTypingStart);
      socket.off('typing:stop', handleTypingStop);
      socket.off('group:member_removed', handleMemberRemoved);
    };
  }, [groupId, isSocketConnected, navigation, user?.id]);

  useEffect(() => {
    return () => {
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current);
      }
      if (isTypingRef.current) {
        socketService.emitTypingStop(groupId);
      }
    };
  }, [groupId]);

  const handleDraftChange = useCallback(
    (text: string) => {
      setDraft(text);
      if (text.trim().length > 0) {
        if (!isTypingRef.current) {
          isTypingRef.current = true;
          socketService.emitTypingStart(groupId);
        }
        if (typingStopTimerRef.current) {
          clearTimeout(typingStopTimerRef.current);
        }
        typingStopTimerRef.current = setTimeout(() => {
          isTypingRef.current = false;
          socketService.emitTypingStop(groupId);
        }, 2500);
      } else if (isTypingRef.current) {
        isTypingRef.current = false;
        socketService.emitTypingStop(groupId);
      }
    },
    [groupId],
  );

  const dispatchMessage = useCallback(
    async (payload: {
      type: 'TEXT' | 'IMAGE' | 'VIDEO';
      content?: string;
      mediaKey?: string;
    }) => {
      if (socketService.getSocket()?.connected) {
        const res = await socketService.sendMessage({
          groupId,
          ...payload,
          clientNonce: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
        );
        return;
      }

      const res = await apiRequest<{ message: MessageDto }>(
        `/api/v1/groups/${groupId}/messages`,
        {
          method: 'POST',
          body: payload,
        },
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
      );
    },
    [groupId],
  );

  const handleSendText = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setDraft('');
    if (isTypingRef.current) {
      isTypingRef.current = false;
      socketService.emitTypingStop(groupId);
    }

    try {
      await dispatchMessage({ type: 'TEXT', content: trimmed });
    } catch (err) {
      setDraft(trimmed);
      Alert.alert(
        'Send failed',
        err instanceof Error ? err.message : 'Unable to send message',
      );
    } finally {
      setSending(false);
    }
  }, [dispatchMessage, draft, groupId, sending]);

  const handlePickMedia = useCallback(async () => {
    if (uploadProgress !== null) return;

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        'Permission required',
        'Allow media library access to send photos and videos.',
      );
      return;
    }

    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      quality: 0.9,
      allowsMultipleSelection: false,
    });

    if (picked.canceled || !picked.assets[0]) {
      return;
    }

    const asset = picked.assets[0];
    setUploadProgress(0);
    try {
      const uploaded = await uploadMediaAssetToGroup(groupId, asset, (fraction) => {
        setUploadProgress(fraction);
      });
      await dispatchMessage({
        type: uploaded.mediaType,
        mediaKey: uploaded.mediaKey,
        ...(draft.trim() ? { content: draft.trim() } : {}),
      });
      if (draft.trim()) {
        setDraft('');
      }
    } catch (err) {
      Alert.alert(
        'Media upload failed',
        err instanceof Error ? err.message : 'Unable to upload media',
      );
    } finally {
      setUploadProgress(null);
    }
  }, [dispatchMessage, draft, groupId, uploadProgress]);

  const handleRequestDelete = useCallback(
    (message: MessageDto) => {
      Alert.alert('Delete message', 'Delete this message for everyone in the group?', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                if (socketService.getSocket()?.connected) {
                  await socketService.deleteMessage(groupId, message.id);
                } else {
                  await apiRequest(
                    `/api/v1/groups/${groupId}/messages/${message.id}`,
                    { method: 'DELETE' },
                  );
                }
                setMessages((prev) => prev.filter((m) => m.id !== message.id));
              } catch (err) {
                Alert.alert(
                  'Delete failed',
                  err instanceof Error ? err.message : 'Unable to delete message',
                );
              }
            })();
          },
        },
      ]);
    },
    [groupId],
  );

  const renderMessage = useCallback(
    ({ item }: { item: MessageDto }) => (
      <MessageBubble
        message={item}
        currentUserId={user?.id ?? ''}
        myRole={myRole}
        onOpenImage={setImagePreviewUrl}
        onOpenVideo={setVideoPreviewUrl}
        onRequestDelete={handleRequestDelete}
      />
    ),
    [handleRequestDelete, myRole, user?.id],
  );

  const keyExtractor = useCallback((item: MessageDto) => item.id, []);
  const typingNames = Object.values(typingUsers);

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={90}
      >
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color="#3B82F6" />
          </View>
        ) : (
          <FlashList
            data={messages}
            renderItem={renderMessage}
            keyExtractor={keyExtractor}
            onStartReached={loadOlderMessages}
            onStartReachedThreshold={0.2}
            maintainVisibleContentPosition={{
              startRenderingFromBottom: true,
              autoscrollToBottomThreshold: 120,
            }}
            ListHeaderComponent={
              loadingOlder ? (
                <View style={styles.loadingOlder}>
                  <ActivityIndicator size="small" color="#3B82F6" />
                </View>
              ) : null
            }
            ListEmptyComponent={
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>No messages yet. Say hello!</Text>
              </View>
            }
          />
        )}

        {typingNames.length > 0 ? (
          <View style={styles.typingBar}>
            <Text style={styles.typingText}>
              {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing...
            </Text>
          </View>
        ) : null}

        {uploadProgress !== null ? (
          <View style={styles.uploadBar}>
            <Text style={styles.uploadText}>
              Uploading media... {Math.round(uploadProgress * 100)}%
            </Text>
          </View>
        ) : null}

        <View style={styles.composer}>
          <Pressable
            onPress={() => void handlePickMedia()}
            disabled={uploadProgress !== null}
            style={({ pressed }) => [
              styles.attachBtn,
              uploadProgress !== null ? styles.disabled : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={styles.attachBtnText}>+</Text>
          </Pressable>

          <TextInput
            value={draft}
            onChangeText={handleDraftChange}
            placeholder="Message group..."
            placeholderTextColor="#64748B"
            multiline
            maxLength={4000}
            style={styles.input}
          />

          <Pressable
            onPress={() => void handleSendText()}
            disabled={sending || draft.trim().length === 0}
            style={({ pressed }) => [
              styles.sendBtn,
              sending || draft.trim().length === 0 ? styles.disabled : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text style={styles.sendBtnText}>Send</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      <Modal
        visible={Boolean(imagePreviewUrl)}
        animationType="fade"
        transparent={false}
        onRequestClose={() => setImagePreviewUrl(null)}
      >
        <SafeAreaView style={styles.lightbox}>
          <Pressable
            onPress={() => setImagePreviewUrl(null)}
            style={styles.lightboxClose}
          >
            <Text style={styles.lightboxCloseText}>Close</Text>
          </Pressable>
          {imagePreviewUrl ? (
            <Image
              source={{ uri: imagePreviewUrl }}
              style={styles.lightboxImage}
              contentFit="contain"
            />
          ) : null}
        </SafeAreaView>
      </Modal>

      <VideoPreviewModal
        videoUrl={videoPreviewUrl}
        onClose={() => setVideoPreviewUrl(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  flex: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  infoBtnText: {
    color: '#60A5FA',
    fontWeight: '700',
    fontSize: 13,
  },
  pressed: {
    opacity: 0.75,
  },
  disabled: {
    opacity: 0.5,
  },
  loadingOlder: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  emptyWrap: {
    padding: 32,
    alignItems: 'center',
  },
  emptyText: {
    color: '#94A3B8',
    fontSize: 14,
  },
  typingBar: {
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  typingText: {
    color: '#93C5FD',
    fontSize: 12,
    fontStyle: 'italic',
  },
  uploadBar: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    backgroundColor: '#1E293B',
  },
  uploadText: {
    color: '#60A5FA',
    fontSize: 12,
    fontWeight: '600',
  },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#1E293B',
    backgroundColor: '#0F172A',
  },
  attachBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1E293B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachBtnText: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '600',
    lineHeight: 24,
  },
  input: {
    flex: 1,
    maxHeight: 110,
    minHeight: 40,
    backgroundColor: '#1E293B',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 15,
  },
  sendBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    backgroundColor: '#2563EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  lightbox: {
    flex: 1,
    backgroundColor: '#020617',
    padding: 16,
  },
  lightboxClose: {
    alignSelf: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  lightboxCloseText: {
    color: '#F8FAFC',
    fontWeight: '700',
  },
  lightboxImage: {
    flex: 1,
    width: '100%',
  },
});
