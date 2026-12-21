import FontAwesome from '@expo/vector-icons/FontAwesome';
import { router, useFocusEffect, useNavigation } from 'expo-router';
import React, { useCallback, useLayoutEffect, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { formatVehicleDisplay } from '@/components/customer/ActiveVehiclePicker';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import type { CustomerVehicle } from '@/lib/booking/types';
import { toTitleCaseLabel, toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';
import {
  addCustomerVehicle,
  getActiveVehicleId,
  listCustomerVehicles,
  removeCustomerVehicle,
  setActiveVehicle,
  updateCustomerVehicle,
} from '@/lib/booking/vehicleStorage';

type VehicleForm = {
  makeModel: string;
  color: string;
};

const emptyForm = (): VehicleForm => ({ makeModel: '', color: '' });

export default function VehicleManagementScreen() {
  const navigation = useNavigation();
  const { t, isRTL } = useI18n();
  const theme = useAppTheme();
  const { customer, isGuest } = useCustomerAuth();

  useLayoutEffect(() => {
    navigation.setOptions({
      headerLeft: () => (
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          style={styles.headerBackBtn}
          accessibilityRole="button"
          accessibilityLabel={t('wash_notif_back')}>
          <FontAwesome
            name={isRTL ? 'chevron-right' : 'chevron-left'}
            size={22}
            color={theme.text}
          />
        </Pressable>
      ),
    });
  }, [navigation, isRTL, theme.text, t]);
  const [vehicles, setVehicles] = useState<CustomerVehicle[]>([]);
  const [activeVehicleId, setActiveVehicleId] = useState<string | null>(null);
  const [formVisible, setFormVisible] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<VehicleForm>(emptyForm());

  const loadVehicles = useCallback(async () => {
    if (!customer || isGuest) {
      setVehicles([]);
      return;
    }
    const [rows, currentId] = await Promise.all([
      listCustomerVehicles(customer.id),
      getActiveVehicleId(customer.id),
    ]);
    setVehicles(rows);
    setActiveVehicleId(currentId ?? rows.find((row) => row.isActive)?.id ?? null);
  }, [customer, isGuest]);

  useFocusEffect(
    useCallback(() => {
      loadVehicles();
    }, [loadVehicles]),
  );

  function openAdd() {
    setEditingId(null);
    setForm(emptyForm());
    setFormVisible(true);
  }

  function openEdit(vehicle: CustomerVehicle) {
    setEditingId(vehicle.id);
    setForm({
      makeModel: toTitleCaseLabel(vehicle.makeModel),
      color: vehicle.color ?? '',
    });
    setFormVisible(true);
  }

  async function onSave() {
    if (!customer || isGuest) return;
    const makeModel = toTitleCaseLabelTrimmed(form.makeModel);
    if (!makeModel) {
      Alert.alert(t('book_missing_title'), t('book_missing_car_type'));
      return;
    }
    const color = form.color.trim() || undefined;
    if (editingId) {
      await updateCustomerVehicle(customer.id, editingId, {
        label: makeModel,
        makeModel,
        color,
      });
    } else {
      await addCustomerVehicle(customer.id, {
        label: makeModel,
        makeModel,
        color,
      });
    }
    setFormVisible(false);
    await loadVehicles();
  }

  async function onSetCurrent(vehicle: CustomerVehicle) {
    if (!customer || isGuest || vehicle.id === activeVehicleId) return;
    await setActiveVehicle(customer.id, vehicle.id);
    await loadVehicles();
  }

  function onRemove(vehicle: CustomerVehicle) {
    if (!customer || isGuest) return;
    Alert.alert(t('detail_remove_title'), t('detail_remove_body'), [
      { text: t('alert_cancel'), style: 'cancel' },
      {
        text: t('alert_delete'),
        style: 'destructive',
        onPress: async () => {
          const rows = await removeCustomerVehicle(customer.id, vehicle.id);
          setVehicles(rows);
          const currentId = await getActiveVehicleId(customer.id);
          setActiveVehicleId(currentId ?? rows.find((row) => row.isActive)?.id ?? null);
        },
      },
    ]);
  }

  if (!customer || isGuest) {
    return (
      <View style={[styles.center, { backgroundColor: theme.bg }]}>
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>{t('guest_settings_sign_in_hint')}</Text>
      </View>
    );
  }

  return (
    <ScrollView style={[styles.screen, { backgroundColor: theme.bg }]} contentContainerStyle={styles.content}>
      <Pressable onPress={openAdd} style={[styles.addBtn, { backgroundColor: theme.accent }]}>
        <Text style={[styles.addBtnText, { color: theme.onAccent }]}>+ {t('settings_vehicles')}</Text>
      </Pressable>

      {vehicles.length === 0 ? (
        <Text style={[styles.emptyText, { color: theme.textMuted }]}>{t('garage_empty')}</Text>
      ) : (
        vehicles.map((vehicle) => (
          <View key={vehicle.id} style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={styles.cardHead}>
              <Text style={[styles.cardTitle, { color: theme.text, flex: 1 }]}>{formatVehicleDisplay(vehicle)}</Text>
              {vehicle.id === activeVehicleId ? (
                <View style={[styles.currentBadge, { backgroundColor: theme.accent }]}>
                  <Text style={[styles.currentBadgeText, { color: theme.onAccent }]}>{t('vehicles_current')}</Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => void onSetCurrent(vehicle)}
                  style={[styles.currentBtn, { borderColor: theme.accent }]}>
                  <Text style={[styles.currentBtnText, { color: theme.accent }]}>{t('vehicles_set_current')}</Text>
                </Pressable>
              )}
            </View>
            <View style={styles.cardActions}>
              <Pressable onPress={() => openEdit(vehicle)} style={[styles.actionBtn, { borderColor: theme.border }]}>
                <Text style={[styles.actionText, { color: theme.accent }]}>{t('home_car_profile_change')}</Text>
              </Pressable>
              <Pressable onPress={() => onRemove(vehicle)} style={[styles.actionBtn, { borderColor: theme.border }]}>
                <Text style={[styles.actionText, { color: theme.danger }]}>{t('detail_remove')}</Text>
              </Pressable>
            </View>
          </View>
        ))
      )}

      <Modal visible={formVisible} transparent animationType="fade" onRequestClose={() => setFormVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {editingId ? t('home_car_profile_change') : t('settings_vehicles')}
            </Text>
            <TextInput
              value={form.makeModel}
              onChangeText={(makeModel) => setForm((prev) => ({ ...prev, makeModel: toTitleCaseLabel(makeModel) }))}
              autoCapitalize="words"
              placeholder={t('book_car_type_placeholder')}
              placeholderTextColor={theme.textDim}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            />
            <TextInput
              value={form.color}
              onChangeText={(color) => setForm((prev) => ({ ...prev, color }))}
              placeholder={t('book_car_color_placeholder')}
              placeholderTextColor={theme.textDim}
              style={[styles.input, { color: theme.text, borderColor: theme.border, backgroundColor: theme.bgElevated }]}
            />
            <Pressable onPress={onSave} style={[styles.saveBtn, { backgroundColor: theme.accent }]}>
              <Text style={[styles.saveBtnText, { color: theme.onAccent }]}>{t('add_save')}</Text>
            </Pressable>
            <Pressable onPress={() => setFormVisible(false)} style={[styles.cancelBtn, { borderColor: theme.border }]}>
              <Text style={[styles.cancelText, { color: theme.textMuted }]}>{t('add_cancel')}</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  headerBackBtn: {
    marginLeft: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  screen: { flex: 1 },
  content: { width: '100%', maxWidth: 1024, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyText: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 24 },
  addBtn: {
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  addBtnText: { fontSize: 15, fontWeight: '800' },
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
  },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 4 },
  cardTitle: { fontSize: 17, fontWeight: '800' },
  currentBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  currentBadgeText: { fontSize: 12, fontWeight: '800' },
  currentBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  currentBtnText: { fontSize: 12, fontWeight: '800' },
  cardActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
  actionBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  actionText: { fontSize: 13, fontWeight: '700' },
  modalBackdrop: BOXED_OVERLAY.backdrop,
  modalCard: BOXED_OVERLAY.card,
  modalTitle: { fontSize: 20, fontWeight: '800', marginBottom: 12 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    marginBottom: 10,
  },
  saveBtn: {
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  saveBtnText: { fontSize: 15, fontWeight: '800' },
  cancelBtn: {
    marginTop: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  cancelText: { fontSize: 14, fontWeight: '700' },
});

