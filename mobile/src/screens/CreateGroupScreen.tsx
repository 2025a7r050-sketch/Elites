import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { NavigationProp } from '@react-navigation/native';
import { Avatar } from '../components/Avatar';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { apiRequest } from '../services/apiClient';
import type { GroupSummary, PublicUser } from '../types/api';

export function CreateGroupScreen({
  navigation,
}: {
  navigation: NavigationProp<RootStackParamList>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [selectedUsers, setSelectedUsers] = useState<PublicUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }

    const timer = setTimeout(() => {
      setSearching(true);
      void apiRequest<{ users: PublicUser[] }>(
        `/api/v1/users/search?q=${encodeURIComponent(trimmed)}&limit=15`,
      )
        .then((res) => setSearchResults(res.users))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false));
    }, 300);

    return () => clearTimeout(timer);
  }, [searchQuery]);

  const toggleUser = useCallback((user: PublicUser) => {
    setSelectedUsers((prev) => {
      const exists = prev.some((u) => u.id === user.id);
      return exists ? prev.filter((u) => u.id !== user.id) : [...prev, user];
    });
  }, []);

  const handleCreate = useCallback(async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorText('Group name is required');
      return;
    }

    setErrorText(null);
    setCreating(true);
    try {
      const data = await apiRequest<{ group: GroupSummary }>('/api/v1/groups', {
        method: 'POST',
        body: {
          name: trimmedName,
          ...(description.trim() ? { description: description.trim() } : {}),
          memberIds: selectedUsers.map((u) => u.id),
        },
      });

      navigation.navigate('Chat', {
        groupId: data.group.id,
        groupName: data.group.name,
        myRole: 'OWNER',
      });
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : 'Unable to create group');
    } finally {
      setCreating(false);
    }
  }, [description, name, navigation, selectedUsers]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.section}>
        <Text style={styles.label}>Group Name</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Product Engineering"
          placeholderTextColor="#64748B"
          style={styles.input}
        />

        <Text style={styles.label}>Description (optional)</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder="What is this group about?"
          placeholderTextColor="#64748B"
          style={styles.input}
        />
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Add Members</Text>
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCapitalize="none"
          placeholder="Search by username or display name..."
          placeholderTextColor="#64748B"
          style={styles.input}
        />

        {selectedUsers.length > 0 ? (
          <View style={styles.chipsWrap}>
            {selectedUsers.map((u) => (
              <Pressable
                key={u.id}
                onPress={() => toggleUser(u)}
                style={styles.chip}
              >
                <Text style={styles.chipText}>{u.displayName} ×</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {searching ? <ActivityIndicator color="#3B82F6" /> : null}

        {searchResults.map((u) => {
          const isSelected = selectedUsers.some((s) => s.id === u.id);
          return (
            <Pressable
              key={u.id}
              onPress={() => toggleUser(u)}
              style={({ pressed }) => [
                styles.userRow,
                isSelected ? styles.userRowSelected : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Avatar
                name={u.displayName}
                imageUrl={u.avatarUrl}
                size={38}
                isOnline={u.isOnline}
                showPresence
              />
              <View style={styles.userInfo}>
                <Text style={styles.userName}>{u.displayName}</Text>
                <Text style={styles.userHandle}>@{u.username}</Text>
              </View>
              <Text style={styles.pickLabel}>{isSelected ? 'Added' : 'Add'}</Text>
            </Pressable>
          );
        })}
      </View>

      {errorText ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{errorText}</Text>
        </View>
      ) : null}

      <Pressable
        onPress={handleCreate}
        disabled={creating}
        style={({ pressed }) => [
          styles.createBtn,
          creating ? styles.disabled : null,
          pressed ? styles.pressed : null,
        ]}
      >
        {creating ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Text style={styles.createBtnText}>Create Group</Text>
        )}
      </Pressable>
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
    gap: 18,
  },
  section: {
    backgroundColor: '#1E293B',
    borderRadius: 14,
    padding: 14,
    gap: 10,
  },
  label: {
    color: '#CBD5E1',
    fontSize: 13,
    fontWeight: '700',
  },
  input: {
    backgroundColor: '#0F172A',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#F8FAFC',
    fontSize: 15,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  chipText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#0F172A',
  },
  userRowSelected: {
    borderWidth: 1,
    borderColor: '#3B82F6',
  },
  userInfo: {
    flex: 1,
  },
  userName: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  userHandle: {
    color: '#94A3B8',
    fontSize: 12,
  },
  pickLabel: {
    color: '#60A5FA',
    fontWeight: '700',
    fontSize: 13,
  },
  errorBox: {
    backgroundColor: '#450A0A',
    borderRadius: 10,
    padding: 10,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
  },
  createBtn: {
    backgroundColor: '#2563EB',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.6,
  },
  pressed: {
    opacity: 0.8,
  },
});
