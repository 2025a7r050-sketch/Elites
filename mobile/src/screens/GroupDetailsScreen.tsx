import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NavigationProp, RouteProp } from '@react-navigation/native';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../context/AuthContext';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { apiRequest } from '../services/apiClient';
import { socketService } from '../services/socketService';
import type { GroupDetails, GroupMemberDto, GroupRole, PublicUser } from '../types/api';

type GroupDetailsRoute = RouteProp<RootStackParamList, 'GroupDetails'>;

export function GroupDetailsScreen({
  navigation,
  route,
}: {
  navigation: NavigationProp<RootStackParamList>;
  route: GroupDetailsRoute;
}) {
  const { groupId } = route.params;
  const { user } = useAuth();
  const [group, setGroup] = useState<GroupDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);

  const loadDetails = useCallback(async () => {
    try {
      const data = await apiRequest<{ group: GroupDetails }>(
        `/api/v1/groups/${groupId}`,
      );
      setGroup(data.group);
    } catch (err) {
      Alert.alert(
        'Error',
        err instanceof Error ? err.message : 'Unable to load group details',
      );
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  useEffect(() => {
    const socket = socketService.getSocket();
    if (!socket) return;

    const handlePresence = (payload: {
      userId: string;
      isOnline: boolean;
      lastSeen: string | null;
    }) => {
      setGroup((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.map((m) =>
                m.userId === payload.userId
                  ? {
                      ...m,
                      user: {
                        ...m.user,
                        isOnline: payload.isOnline,
                        lastSeen: payload.lastSeen,
                      },
                    }
                  : m,
              ),
            }
          : prev,
      );
    };

    const reload = () => {
      void loadDetails();
    };

    socket.on('presence:update', handlePresence);
    socket.on('group:member_added', reload);
    socket.on('group:member_removed', reload);
    socket.on('group:member_role_updated', reload);

    return () => {
      socket.off('presence:update', handlePresence);
      socket.off('group:member_added', reload);
      socket.off('group:member_removed', reload);
      socket.off('group:member_role_updated', reload);
    };
  }, [loadDetails]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }

    const timer = setTimeout(() => {
      void apiRequest<{ users: PublicUser[] }>(
        `/api/v1/users/search?q=${encodeURIComponent(trimmed)}&limit=10`,
      )
        .then((res) => setSearchResults(res.users))
        .catch(() => setSearchResults([]));
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const myMembership = group?.members.find((m) => m.userId === user?.id);
  const myRole: GroupRole = myMembership?.role ?? route.params.myRole;
  const canManageMembers = myRole === 'OWNER' || myRole === 'ADMIN';

  const handleAddUser = useCallback(
    async (targetUserId: string) => {
      try {
        await apiRequest(`/api/v1/groups/${groupId}/members`, {
          method: 'POST',
          body: { userIds: [targetUserId] },
        });
        setSearchQuery('');
        setSearchResults([]);
        await loadDetails();
      } catch (err) {
        Alert.alert(
          'Add member failed',
          err instanceof Error ? err.message : 'Unable to add member',
        );
      }
    },
    [groupId, loadDetails],
  );

  const handleRoleChange = useCallback(
    (member: GroupMemberDto) => {
      if (myRole !== 'OWNER' || member.userId === user?.id) return;

      const options: GroupRole[] = ['OWNER', 'ADMIN', 'MEMBER'];
      Alert.alert(
        `Change role for ${member.user.displayName}`,
        `Current role: ${member.role}`,
        [
          ...options
            .filter((r) => r !== member.role)
            .map((role) => ({
              text: `Set ${role}`,
              onPress: () => {
                void (async () => {
                  try {
                    await apiRequest(
                      `/api/v1/groups/${groupId}/members/${member.userId}/role`,
                      { method: 'PATCH', body: { role } },
                    );
                    await loadDetails();
                  } catch (err) {
                    Alert.alert(
                      'Role update failed',
                      err instanceof Error ? err.message : 'Unable to update role',
                    );
                  }
                })();
              },
            })),
          { text: 'Cancel', style: 'cancel' },
        ],
      );
    },
    [groupId, loadDetails, myRole, user?.id],
  );

  const handleRemoveOrLeave = useCallback(
    (targetUserId: string, isSelf: boolean) => {
      Alert.alert(
        isSelf ? 'Leave Group' : 'Remove Member',
        isSelf
          ? 'Are you sure you want to leave this group?'
          : 'Remove this user from the group?',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: isSelf ? 'Leave' : 'Remove',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  await apiRequest(
                    `/api/v1/groups/${groupId}/members/${targetUserId}`,
                    { method: 'DELETE' },
                  );
                  if (isSelf) {
                    navigation.navigate('Groups');
                  } else {
                    await loadDetails();
                  }
                } catch (err) {
                  Alert.alert(
                    'Action failed',
                    err instanceof Error ? err.message : 'Operation could not complete',
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [groupId, loadDetails, navigation],
  );

  if (loading || !group) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#3B82F6" />
      </View>
    );
  }

  const existingMemberIds = new Set(group.members.map((m) => m.userId));

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.headerCard}>
        <Avatar name={group.name} imageUrl={group.avatarUrl} size={64} />
        <Text style={styles.groupName}>{group.name}</Text>
        {group.description ? (
          <Text style={styles.groupDesc}>{group.description}</Text>
        ) : null}
        <Text style={styles.memberCount}>{group.memberCount} members</Text>
      </View>

      {canManageMembers ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Add Members</Text>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            placeholder="Search username or display name..."
            placeholderTextColor="#64748B"
            style={styles.input}
          />
          {searchResults
            .filter((u) => !existingMemberIds.has(u.id))
            .map((u) => (
              <Pressable
                key={u.id}
                onPress={() => void handleAddUser(u.id)}
                style={({ pressed }) => [styles.memberRow, pressed ? styles.pressed : null]}
              >
                <Avatar
                  name={u.displayName}
                  imageUrl={u.avatarUrl}
                  size={36}
                  isOnline={u.isOnline}
                  showPresence
                />
                <View style={styles.memberMeta}>
                  <Text style={styles.memberName}>{u.displayName}</Text>
                  <Text style={styles.memberHandle}>@{u.username}</Text>
                </View>
                <Text style={styles.addAction}>Add</Text>
              </Pressable>
            ))}
        </View>
      ) : null}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Members</Text>
        {group.members.map((m) => {
          const isSelf = m.userId === user?.id;
          const canKick =
            !isSelf &&
            (myRole === 'OWNER' || (myRole === 'ADMIN' && m.role === 'MEMBER'));

          return (
            <View key={m.id} style={styles.memberRow}>
              <Avatar
                name={m.user.displayName}
                imageUrl={m.user.avatarUrl}
                size={40}
                isOnline={m.user.isOnline}
                showPresence
              />
              <View style={styles.memberMeta}>
                <Text style={styles.memberName}>
                  {m.user.displayName}
                  {isSelf ? ' (You)' : ''}
                </Text>
                <Text style={styles.memberHandle}>
                  @{m.user.username} · {m.user.isOnline ? 'Online' : 'Offline'}
                </Text>
              </View>

              <Pressable
                onPress={() => handleRoleChange(m)}
                disabled={myRole !== 'OWNER' || isSelf}
                style={styles.roleBadge}
              >
                <Text style={styles.roleText}>{m.role}</Text>
              </Pressable>

              {canKick ? (
                <Pressable
                  onPress={() => handleRemoveOrLeave(m.userId, false)}
                  style={({ pressed }) => [
                    styles.kickBtn,
                    pressed ? styles.pressed : null,
                  ]}
                >
                  <Text style={styles.kickText}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>

      {user ? (
        <Pressable
          onPress={() => handleRemoveOrLeave(user.id, true)}
          style={({ pressed }) => [styles.leaveBtn, pressed ? styles.pressed : null]}
        >
          <Text style={styles.leaveText}>Leave Group</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  content: {
    padding: 16,
    gap: 16,
  },
  center: {
    flex: 1,
    backgroundColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCard: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  groupName: {
    color: '#F8FAFC',
    fontSize: 20,
    fontWeight: '800',
  },
  groupDesc: {
    color: '#CBD5E1',
    fontSize: 14,
    textAlign: 'center',
  },
  memberCount: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: '#1E293B',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  sectionTitle: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#F8FAFC',
    fontSize: 14,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  memberMeta: {
    flex: 1,
  },
  memberName: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  memberHandle: {
    color: '#94A3B8',
    fontSize: 12,
  },
  roleBadge: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  roleText: {
    color: '#60A5FA',
    fontSize: 11,
    fontWeight: '700',
  },
  addAction: {
    color: '#60A5FA',
    fontSize: 13,
    fontWeight: '700',
  },
  kickBtn: {
    backgroundColor: '#450A0A',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 6,
  },
  kickText: {
    color: '#FCA5A5',
    fontSize: 11,
    fontWeight: '700',
  },
  leaveBtn: {
    backgroundColor: '#7F1D1D',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  leaveText: {
    color: '#FEE2E2',
    fontSize: 15,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.75,
  },
});
