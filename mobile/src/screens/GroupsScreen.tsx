import React, { memo, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useFocusEffect, type NavigationProp } from '@react-navigation/native';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { apiRequest } from '../services/apiClient';
import { socketService } from '../services/socketService';
import type { GroupSummary, MessageDto } from '../types/api';

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
});

function formatPreview(msg: MessageDto | null): string {
  if (!msg) return 'No messages yet';
  if (msg.type === 'IMAGE') return msg.content ? `Photo: ${msg.content}` : 'Sent an image';
  if (msg.type === 'VIDEO') return msg.content ? `Video: ${msg.content}` : 'Sent a video';
  return msg.content ?? '';
}

const GroupRow = memo(function GroupRow({
  group,
  onPress,
}: {
  group: GroupSummary;
  onPress: (group: GroupSummary) => void;
}) {
  const handlePress = useCallback(() => {
    onPress(group);
  }, [group, onPress]);

  const ts = group.lastMessage?.createdAt ?? group.createdAt;

  return (
    <Pressable
      onPress={handlePress}
      style={({ pressed }) => [styles.row, pressed ? styles.rowPressed : null]}
    >
      <Avatar name={group.name} imageUrl={group.avatarUrl} size={48} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.groupName} numberOfLines={1}>
            {group.name}
          </Text>
          <Text style={styles.timeText}>{dateFormatter.format(new Date(ts))}</Text>
        </View>
        <View style={styles.rowBottom}>
          <Text style={styles.previewText} numberOfLines={1}>
            {formatPreview(group.lastMessage)}
          </Text>
          <View style={styles.countBadge}>
            <Text style={styles.countText}>{group.memberCount}</Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

export function GroupsScreen({
  navigation,
}: {
  navigation: NavigationProp<RootStackParamList>;
}) {
  const { isSocketConnected, logout, reconnectSocket } = useAuth();
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const loadGroups = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setErrorText(null);
    try {
      const data = await apiRequest<{ groups: GroupSummary[] }>('/api/v1/groups');
      setGroups(data.groups);
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to load groups');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadGroups(false);
    }, [loadGroups]),
  );

  useEffect(() => {
    const socket = socketService.getSocket();
    if (!socket) return;

    const handleNewMessage = (msg: MessageDto) => {
      setGroups((prev) => {
        const exists = prev.some((g) => g.id === msg.groupId);
        if (!exists) {
          void loadGroups(false);
          return prev;
        }
        const updated = prev.map((g) =>
          g.id === msg.groupId ? { ...g, lastMessage: msg } : g,
        );
        updated.sort((a, b) => {
          const aTime = new Date(a.lastMessage?.createdAt ?? a.createdAt).getTime();
          const bTime = new Date(b.lastMessage?.createdAt ?? b.createdAt).getTime();
          return bTime - aTime;
        });
        return updated;
      });
    };

    const handleGroupMembershipChange = () => {
      void loadGroups(false);
    };

    socket.on('message:new', handleNewMessage);
    socket.on('message:deleted', handleGroupMembershipChange);
    socket.on('group:member_added', handleGroupMembershipChange);
    socket.on('group:member_removed', handleGroupMembershipChange);

    return () => {
      socket.off('message:new', handleNewMessage);
      socket.off('message:deleted', handleGroupMembershipChange);
      socket.off('group:member_added', handleGroupMembershipChange);
      socket.off('group:member_removed', handleGroupMembershipChange);
    };
  }, [isSocketConnected, loadGroups]);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => navigation.navigate('CreateGroup')}
            style={({ pressed }) => [styles.headerBtn, pressed ? styles.rowPressed : null]}
          >
            <Text style={styles.headerBtnText}>+ New</Text>
          </Pressable>
          <Pressable
            onPress={() => void logout()}
            style={({ pressed }) => [styles.logoutBtn, pressed ? styles.rowPressed : null]}
          >
            <Text style={styles.logoutText}>Sign Out</Text>
          </Pressable>
        </View>
      ),
    });
  }, [logout, navigation]);

  const handleOpenGroup = useCallback(
    (group: GroupSummary) => {
      navigation.navigate('Chat', {
        groupId: group.id,
        groupName: group.name,
        myRole: group.myRole,
      });
    },
    [navigation],
  );

  const renderItem = useCallback(
    ({ item }: { item: GroupSummary }) => (
      <GroupRow group={item} onPress={handleOpenGroup} />
    ),
    [handleOpenGroup],
  );

  const keyExtractor = useCallback((item: GroupSummary) => item.id, []);

  return (
    <View style={styles.container}>
      <Pressable onPress={() => void reconnectSocket()} style={styles.statusBanner}>
        <View
          style={[
            styles.statusDot,
            { backgroundColor: isSocketConnected ? '#22C55E' : '#F59E0B' },
          ]}
        />
        <Text style={styles.statusText}>
          {isSocketConnected ? 'Real-time connected' : 'Connecting real-time socket...'}
        </Text>
      </Pressable>

      {errorText ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#3B82F6" />
        </View>
      ) : (
        <FlashList
          data={groups}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadGroups(true)}
              tintColor="#3B82F6"
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No groups yet</Text>
              <Text style={styles.emptySubtitle}>
                Tap "+ New" above to create your first group chat.
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: '#1E293B',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#334155',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '600',
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerBtn: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  headerBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  logoutBtn: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  logoutText: {
    color: '#CBD5E1',
    fontWeight: '600',
    fontSize: 13,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#1E293B',
  },
  rowPressed: {
    opacity: 0.75,
  },
  rowBody: {
    flex: 1,
    gap: 4,
  },
  rowTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  groupName: {
    flex: 1,
    color: '#F8FAFC',
    fontSize: 16,
    fontWeight: '700',
  },
  timeText: {
    color: '#64748B',
    fontSize: 12,
  },
  rowBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewText: {
    flex: 1,
    color: '#94A3B8',
    fontSize: 14,
  },
  countBadge: {
    backgroundColor: '#1E293B',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  countText: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyState: {
    padding: 40,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '700',
  },
  emptySubtitle: {
    color: '#94A3B8',
    fontSize: 14,
    textAlign: 'center',
  },
  errorBanner: {
    margin: 12,
    padding: 10,
    backgroundColor: '#450A0A',
    borderRadius: 8,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
  },
});
