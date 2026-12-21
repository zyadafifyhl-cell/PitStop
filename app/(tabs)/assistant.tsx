import { router, useFocusEffect, type Href } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { CreatePostCard } from '@/components/community/CreatePostCard';
import { FeedFilterChips } from '@/components/community/FeedFilterChips';
import { PostCard } from '@/components/community/PostCard';
import { CustomerNotificationsBell } from '@/components/customer/CustomerNotificationsBell';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import { useDataChanges } from '@/lib/data/dataChanges';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { logAndGetSafeErrorMessage } from '@/lib/errors/userError';
import { listCommunityPosts, toggleCommunityPostLike } from '@/lib/community/postRepository';
import type { CommunityPost, FeedSortMode } from '@/lib/community/types';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function AssistantScreen() {
  const { t, isRTL } = useI18n();
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { customer, isGuest } = useCustomerAuth();
  const [sortMode, setSortMode] = useState<FeedSortMode>('latest');
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [likeBusy, setLikeBusy] = useState(false);

  const loadPosts = useCallback(async () => {
    const rows = await listCommunityPosts(sortMode, customer?.id);
    setPosts(rows);
  }, [sortMode, customer?.id]);

  const onPostCreated = useCallback(
    (created: CommunityPost) => {
      setPosts((prev) => {
        const merged = [created, ...prev.filter((row) => row.id !== created.id)];
        return sortMode === 'latest'
          ? merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          : merged.sort((a, b) => {
              if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
              if (b.commentCount !== a.commentCount) return b.commentCount - a.commentCount;
              return b.createdAt.localeCompare(a.createdAt);
            });
      });
      void loadPosts();
    },
    [loadPosts, sortMode],
  );

  useDataChanges(['community'], () => {
    void loadPosts();
  });

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        setLoading(true);
        await loadPosts();
        if (active) setLoading(false);
      })();
      return () => {
        active = false;
      };
    }, [loadPosts]),
  );

  async function onRefresh() {
    setRefreshing(true);
    await loadPosts();
    setRefreshing(false);
  }

  async function onLike(postId: string) {
    if (!customer || isGuest) {
      Alert.alert(t('guest_gate_header'), t('guest_settings_sign_in_hint'));
      return;
    }
    setLikeBusy(true);
    try {
      await toggleCommunityPostLike({ postId, userId: customer.id });
      await loadPosts();
    } catch (error) {
      Alert.alert(t('feed_like_fail_title'), logAndGetSafeErrorMessage(error, t, 'driverNetwork.likePost'));
    } finally {
      setLikeBusy(false);
    }
  }

  function onOpenComments(postId: string) {
    router.push(`/driver-network/${postId}` as Href);
  }

  const listHeader = useMemo(
    () => (
      <View style={styles.headerBlock}>
        <View style={[styles.headerWash, { backgroundColor: 'rgba(30, 90, 230, 0.08)' }]} />
        <View style={[styles.titleRow, isRTL && styles.titleRowRtl]}>
          <Text style={[styles.screenTitle, { color: theme.text, flex: 1 }, isRTL && styles.textRtl]}>
            {t('driver_network_title')}
          </Text>
          {customer && !isGuest ? <CustomerNotificationsBell embedded /> : null}
        </View>
        <Text style={[styles.screenLead, { color: theme.textMuted }, isRTL && styles.textRtl]}>{t('feed_subtitle')}</Text>
        <FeedFilterChips value={sortMode} onChange={setSortMode} />
        <CreatePostCard onCreated={onPostCreated} />
      </View>
    ),
    [customer, isGuest, isRTL, sortMode, theme, t, onPostCreated],
  );

  return (
    <KeyboardAvoidingView
      style={[styles.screen, { backgroundColor: theme.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {loading && posts.length === 0 ? (
        <View style={[styles.loadingWrap, { paddingTop: insets.top }]}>
          <ActivityIndicator color={theme.accent} />
        </View>
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[styles.listContent, { paddingTop: insets.top + 16 }]}
          ListHeaderComponent={listHeader}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />}
          ListEmptyComponent={
            <Text style={[styles.empty, { color: theme.textMuted }]}>{t('driver_network_empty')}</Text>
          }
          renderItem={({ item }) => (
            <PostCard
              post={item}
              viewerUserId={customer?.id}
              onLike={onLike}
              onOpenComments={onOpenComments}
              onDeleted={(postId) => setPosts((prev) => prev.filter((row) => row.id !== postId))}
              busy={likeBusy}
            />
          )}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  listContent: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
  headerBlock: {
    gap: 12,
    marginBottom: 4,
    marginHorizontal: -16,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    overflow: 'hidden',
    position: 'relative',
  },
  headerWash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titleRowRtl: { flexDirection: 'row-reverse' },
  screenTitle: { fontSize: 28, fontWeight: '900', letterSpacing: -0.4 },
  screenLead: { fontSize: 14, lineHeight: 21 },
  textRtl: { textAlign: 'right' },
  empty: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 12 },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
