import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import React from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { OWNER_SIDEBAR_WIDTH, useOwnerNavLayout } from '@/lib/owner/ownerNavLayout';
import type { OwnerNavIconId } from '@/lib/owner/dashboardConfig';

export type OwnerDashboardTab<T extends string = string> = {
  id: T;
  label: string;
  icon: OwnerNavIconId | React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  badge?: number;
};

type Props<T extends string> = {
  tabs: readonly OwnerDashboardTab<T>[];
  activeTab: T | 'home';
  onChange: (tab: T) => void;
  homeActive?: boolean;
  onHomePress?: () => void;
};

const NAV_ICONS: Record<OwnerNavIconId, React.ComponentProps<typeof MaterialCommunityIcons>['name']> = {
  home: 'home-outline',
  overview: 'view-dashboard-outline',
  management: 'calendar-clock',
  'management-store': 'clipboard-list-outline',
  'catalog-service': 'wrench-outline',
  'catalog-store': 'layers-outline',
  products: 'shopping-outline',
  profile: 'account-outline',
  settings: 'cog-outline',
};

function navIconName(
  icon: OwnerDashboardTab['icon'],
): React.ComponentProps<typeof MaterialCommunityIcons>['name'] {
  if (icon in NAV_ICONS) return NAV_ICONS[icon as OwnerNavIconId];
  return icon;
}

function LucideHomeIcon({ color, size }: { color: string; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path
        d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function OwnerDashboardNav<T extends string>({
  tabs,
  activeTab,
  onChange,
  homeActive,
  onHomePress,
}: Props<T>) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { t, isRTL } = useI18n();
  const { desktop } = useOwnerNavLayout();
  const compact = tabs.length >= 5;
  const homeSelected = homeActive ?? activeTab === 'home';

  const renderIcon = (tab: OwnerDashboardTab<string>, color: string, size: number) => {
    if (tab.id === 'home' || tab.icon === 'home') {
      return <LucideHomeIcon color={color} size={size} />;
    }
    return <MaterialCommunityIcons name={navIconName(tab.icon)} size={size} color={color} />;
  };

  const homeTab: OwnerDashboardTab<'home'> = {
    id: 'home',
    label: t('owner_group_home'),
    icon: 'home',
  };

  if (desktop) {
    return (
      <View
        pointerEvents="box-none"
        style={[
          styles.sidebarDock,
          isRTL ? styles.sidebarDockRtl : styles.sidebarDockLtr,
          { paddingTop: Math.max(insets.top, 12), paddingBottom: Math.max(insets.bottom, 12) },
        ]}>
        <View
          pointerEvents="auto"
          style={[
            styles.sidebar,
            {
              backgroundColor: theme.card,
              borderColor: theme.border,
              shadowColor: theme.shadowColor,
            },
          ]}>
          <Pressable
            onPress={onHomePress}
            accessibilityRole="tab"
            accessibilityState={{ selected: homeSelected }}
            accessibilityLabel={homeTab.label}
            style={({ pressed }) => [styles.sidebarItem, pressed && styles.itemPressed]}>
            <View
              style={[
                styles.sidebarIcon,
                {
                  backgroundColor: homeSelected ? theme.accentSoft : 'transparent',
                  borderColor: homeSelected ? theme.chipBorder : 'transparent',
                },
              ]}>
              <LucideHomeIcon color={homeSelected ? theme.accent : theme.textMuted} size={22} />
            </View>
            <Text numberOfLines={1} style={[styles.sidebarLabel, { color: homeSelected ? theme.accent : theme.textMuted }]}>
              {homeTab.label}
            </Text>
          </Pressable>
          {tabs.map((tab) => {
            const active = !homeSelected && activeTab === tab.id;
            const color = active ? theme.accent : theme.textMuted;
            return (
              <Pressable
                key={tab.id}
                onPress={() => onChange(tab.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={tab.label}
                style={({ pressed }) => [styles.sidebarItem, pressed && styles.itemPressed]}>
                <View
                  style={[
                    styles.sidebarIcon,
                    {
                      backgroundColor: active ? theme.accentSoft : 'transparent',
                      borderColor: active ? theme.chipBorder : 'transparent',
                    },
                  ]}>
                  {renderIcon(tab, color, 22)}
                  {tab.badge ? (
                    <View style={[styles.badge, { backgroundColor: theme.danger, borderColor: theme.card }]}>
                      <Text style={styles.badgeText}>{tab.badge > 9 ? '9+' : tab.badge}</Text>
                    </View>
                  ) : null}
                </View>
                <Text numberOfLines={1} style={[styles.sidebarLabel, { color }]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  return (
    <View pointerEvents="box-none" style={[styles.dock, { paddingBottom: Math.max(insets.bottom, 12) }]}>
      <View
        pointerEvents="auto"
        style={[
          styles.pill,
          compact && styles.pillCompact,
          {
            backgroundColor: theme.card,
            borderColor: theme.border,
            shadowColor: theme.shadowColor,
          },
        ]}>
        <Pressable
          onPress={onHomePress}
          accessibilityRole="tab"
          accessibilityState={{ selected: homeSelected }}
          accessibilityLabel={homeTab.label}
          style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}>
          <View style={[styles.iconWrap, compact && styles.iconWrapCompact, homeSelected && { backgroundColor: theme.accentSoft }]}>
            <LucideHomeIcon color={homeSelected ? theme.accent : theme.textMuted} size={compact ? 18 : 20} />
          </View>
          <Text numberOfLines={1} style={[styles.label, compact && styles.labelCompact, { color: homeSelected ? theme.accent : theme.textMuted }]}>
            {homeTab.label}
          </Text>
        </Pressable>
        {tabs.map((tab) => {
          const active = !homeSelected && activeTab === tab.id;
          const color = active ? theme.accent : theme.textMuted;
          return (
            <Pressable
              key={tab.id}
              onPress={() => onChange(tab.id)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}>
              <View style={[styles.iconWrap, compact && styles.iconWrapCompact, active && { backgroundColor: theme.accentSoft }]}>
                {renderIcon(tab, color, compact ? 18 : 20)}
                {tab.badge ? (
                  <View style={[styles.badge, { backgroundColor: theme.danger, borderColor: theme.card }]}>
                    <Text style={styles.badgeText}>{tab.badge > 9 ? '9+' : tab.badge}</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={1} style={[styles.label, compact && styles.labelCompact, { color }]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    left: 0,
    paddingHorizontal: 10,
    paddingTop: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 720,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 6,
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 8px 24px rgba(15, 23, 42, 0.08)' } as object)
      : null),
  },
  pillCompact: {
    paddingHorizontal: 4,
    maxWidth: '100%',
  },
  item: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 1,
  },
  itemPressed: { opacity: 0.72 },
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapCompact: {
    width: 30,
    height: 30,
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.1,
    textAlign: 'center',
  },
  labelCompact: {
    fontSize: 9,
  },
  sidebarDock: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: OWNER_SIDEBAR_WIDTH,
    paddingHorizontal: 8,
    zIndex: 20,
  },
  sidebarDockLtr: { left: 0 },
  sidebarDockRtl: { right: 0 },
  sidebar: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 6,
    gap: 6,
    shadowOpacity: 0.06,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)', overflowY: 'auto' } as object)
      : null),
  },
  sidebarItem: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
  },
  sidebarIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sidebarLabel: {
    fontSize: 10,
    fontWeight: '700',
    textAlign: 'center',
  },
});
