import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { BOXED_OVERLAY } from '@/constants/Theme';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { logAndGetSafeErrorMessage } from '@/lib/errors/userError';
import { logEmployeePayroll } from '@/lib/posRepository';
import type { DbBranchEmployee } from '@/lib/supabase/database.types';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

type PayoutKind = 'payroll' | 'advance';

type Props = {
  visible: boolean;
  shopId: string;
  employees: DbBranchEmployee[];
  onClose: () => void;
  onSaved?: () => void;
};

export function PayrollPayoutModal({ visible, shopId, employees, onClose, onSaved }: Props) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [kind, setKind] = useState<PayoutKind>('payroll');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    setEmployeeId(employees[0]?.id ?? null);
    setKind('payroll');
    setAmount('');
    setNote('');
    setBusy(false);
    setError('');
  }, [visible, employees]);

  async function onSubmit() {
    const value = Number(amount);
    const employee = employees.find((row) => row.id === employeeId);
    if (!employee) {
      setError(t('pos_payroll_pick_employee'));
      return;
    }
    if (!Number.isFinite(value) || value <= 0) {
      setError(t('pos_expense_invalid'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const name = toTitleCaseLabelTrimmed(employee.full_name) || employee.full_name;
      await logEmployeePayroll({
        shopId,
        employeeId: employee.id,
        type: kind === 'advance' ? 'advance_deduction' : 'daily_wage',
        amount: value,
        notes: note.trim() ? `${name} · ${note.trim()}` : name,
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(logAndGetSafeErrorMessage(err, t, 'pos.logPayroll'));
    } finally {
      setBusy(false);
    }
  }

  const webDir = ({ dir: isRTL ? 'rtl' : 'ltr' } as object);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]} {...webDir}>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.rtl]}>{t('pos_finance_record_payroll')}</Text>

          <Text style={[styles.label, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_payroll_recipient')}</Text>
          {employees.length === 0 ? (
            <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_payroll_no_employees')}</Text>
          ) : (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {employees.map((employee) => {
                const selected = employee.id === employeeId;
                const name = toTitleCaseLabelTrimmed(employee.full_name) || employee.full_name;
                return (
                  <Pressable
                    key={employee.id}
                    onPress={() => setEmployeeId(employee.id)}
                    style={[
                      styles.employee,
                      {
                        borderColor: selected ? theme.accent : theme.border,
                        backgroundColor: selected ? theme.accentSoft : theme.bgElevated,
                      },
                    ]}>
                    <Text style={{ color: selected ? theme.accent : theme.text, fontWeight: '800', textAlign: isRTL ? 'right' : 'left' }}>
                      {name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          )}

          <Text style={[styles.label, { color: theme.textMuted }, isRTL && styles.rtl]}>{t('pos_payroll_type_label')}</Text>
          <View style={[styles.pills, isRTL && styles.rowRtl]}>
            {(
              [
                ['payroll', t('pos_payroll_type_payroll')],
                ['advance', t('pos_payroll_type_advance_deduction')],
              ] as const
            ).map(([id, label]) => {
              const active = kind === id;
              return (
                <Pressable
                  key={id}
                  onPress={() => setKind(id)}
                  style={[
                    styles.pill,
                    {
                      backgroundColor: active ? theme.accent : theme.card,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}>
                  <Text style={{ color: active ? theme.onAccent : theme.text, fontWeight: '800', fontSize: 12 }}>{label}</Text>
                </Pressable>
              );
            })}
          </View>

          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder={t('pos_expense_amount')}
            placeholderTextColor={theme.textDim}
            style={[
              styles.input,
              {
                color: theme.text,
                borderColor: theme.border,
                backgroundColor: theme.bgElevated,
                textAlign: isRTL ? 'right' : 'left',
              },
            ]}
          />
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder={t('pos_payroll_note')}
            placeholderTextColor={theme.textDim}
            style={[
              styles.input,
              {
                color: theme.text,
                borderColor: theme.border,
                backgroundColor: theme.bgElevated,
                textAlign: isRTL ? 'right' : 'left',
              },
            ]}
          />
          {error ? <Text style={{ color: theme.danger, marginBottom: 8 }}>{error}</Text> : null}
          <Pressable
            onPress={() => void onSubmit()}
            disabled={busy || employees.length === 0}
            style={[styles.primary, { backgroundColor: theme.accent, opacity: busy || employees.length === 0 ? 0.65 : 1 }]}>
            {busy ? (
              <ActivityIndicator color={theme.onAccent} />
            ) : (
              <Text style={[styles.primaryText, { color: theme.onAccent }]}>{t('pos_payroll_submit')}</Text>
            )}
          </Pressable>
          <Pressable onPress={onClose} style={[styles.secondary, { borderColor: theme.border }]}>
            <Text style={{ color: theme.text, fontWeight: '700' }}>{t('alert_cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: BOXED_OVERLAY.backdrop,
  card: { ...BOXED_OVERLAY.card, maxWidth: 460 },
  title: { fontSize: 20, fontWeight: '800', marginBottom: 12 },
  label: { fontSize: 12, fontWeight: '800', marginBottom: 6 },
  empty: { fontSize: 13, fontWeight: '600', marginBottom: 10 },
  list: { maxHeight: 180, marginBottom: 10 },
  employee: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 6 },
  pills: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  pill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10 },
  primary: { borderRadius: 12, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontWeight: '800', fontSize: 15 },
  secondary: { marginTop: 8, borderWidth: 1, borderRadius: 12, minHeight: 42, alignItems: 'center', justifyContent: 'center' },
  rowRtl: { flexDirection: 'row-reverse' },
  rtl: { textAlign: 'right' },
});
