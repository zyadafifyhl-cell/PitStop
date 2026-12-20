import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';

function goBackOrHome() {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace('/shop');
}

export function ShopAdminHeaderTitle() {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();

  return (
    <View style={[styles.row, isRTL && styles.rowRtl]}>
      <Pressable
        onPress={goBackOrHome}
        accessibilityRole="button"
        accessibilityLabel={t('owner_header_back')}
        hitSlop={6}
        style={({ pressed, hovered }) => [
          styles.backBtn,
          {
            backgroundColor: pressed || hovered ? theme.bgElevated : theme.card,
            borderColor: theme.border,
          },
        ]}>
        <FontAwesome name={isRTL ? 'chevron-right' : 'chevron-left'} size={14} color={theme.text} />
      </Pressable>
      <Text style={[styles.title, { color: theme.text }]} numberOfLines={1}>
        {t('tab_shop')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
  },
  rowRtl: { flexDirection: 'row-reverse' },
  backBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 17, fontWeight: '700' },
});
