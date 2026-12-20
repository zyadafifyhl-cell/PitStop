import FontAwesome from '@expo/vector-icons/FontAwesome';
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
import { addBranchEmployeeRemote, updateBranchEmployeeRemote } from '@/lib/booking/wash/branchRepository';
import { logAndGetSafeErrorMessage } from '@/lib/errors/userError';
import { employeePayDefaults, logEmployeePayroll, updateEmployeePayRates } from '@/lib/posRepository';
import type { DbBranchEmployee } from '@/lib/supabase/database.types';
import { toTitleCaseLabel, toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';
import { userAlert } from '@/lib/ui/userAlert';

type Props = {
  visible: boolean;
  shopId: string;
  branchId: string;
  employee: DbBranchEmployee | null;
  onClose: () => void;
  onSaved: (employee: DbBranchEmployee) => void;
};

function parsePayValue(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function BranchEmployeeModal({ visible, shopId, branchId, employee, onClose, onSaved }: Props) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();
  const editing = Boolean(employee);
  const [fullName, setFullName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [phone, setPhone] = useState('');
  const [dailyWage, setDailyWage] = useState('');
  const [commissionRate, setCommissionRate] = useState('');
  const [monthlySalary, setMonthlySalary] = useState('');
  const [advance, setAdvance] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    if (employee) {
      const pay = employeePayDefaults(employee);
      setFullName(toTitleCaseLabel(employee.full_name));
      setJobTitle(employee.job_title ?? '');
      setPhone(employee.phone ?? '');
      setDailyWage(pay.dailyWage === '0' ? '' : pay.dailyWage);
      setCommissionRate(pay.commissionRate === '0' ? '' : pay.commissionRate);
      setMonthlySalary(pay.monthlySalary === '0' ? '' : pay.monthlySalary);
    } else {
      setFullName('');
      setJobTitle('');
      setPhone('');
      setDailyWage('');
      setCommissionRate('');
      setMonthlySalary('');
    }
    setAdvance('');
    setBusy(false);
  }, [visible, employee]);

  const fieldStyle = [
    styles.input,
    {
      color: theme.text,
      borderColor: theme.border,
      backgroundColor: theme.bgElevated,
      textAlign: (isRTL ? 'right' : 'left') as 'right' | 'left',
      writingDirection: (isRTL ? 'rtl' : 'ltr') as 'rtl' | 'ltr',
    },
  ];

  async function onSave() {
    const name = toTitleCaseLabelTrimmed(fullName);
    if (!name) {
      userAlert(t('wash_employee_invalid_title'), t('wash_employee_invalid_body'));
      return;
    }
    setBusy(true);
    try {
      const saved = employee
        ? await updateBranchEmployeeRemote({
            employeeId: employee.id,
            fullName: name,
            phone: phone.trim() || undefined,
            jobTitle: jobTitle.trim() || undefined,
          })
        : await addBranchEmployeeRemote({
            shopId,
            branchId,
            fullName: name,
            phone: phone.trim() || undefined,
            jobTitle: jobTitle.trim() || undefined,
          });
      if (!saved) {
        userAlert(t('wash_employee_save_fail_title'), t('wash_employee_save_fail_body'));
        return;
      }
      const payOk = await updateEmployeePayRates({
        employeeId: saved.id,
        dailyWage: parsePayValue(dailyWage),
        commissionRate: parsePayValue(commissionRate),
        monthlySalary: parsePayValue(monthlySalary),
      });
      onSaved(
        payOk
          ? {
              ...saved,
              daily_wage: parsePayValue(dailyWage),
              commission_rate: parsePayValue(commissionRate),
              monthly_salary: parsePayValue(monthlySalary),
            }
          : saved,
      );
      if (!payOk) {
        userAlert(t('wash_employee_save_fail_title'), t('wash_employee_save_fail_body'));
      }
      onClose();
    } finally {
      setBusy(false);
    }
  }

  async function onLogAdvance() {
    if (!employee) return;
    const amount = Number(advance);
    if (!Number.isFinite(amount) || amount <= 0) {
      userAlert(t('walk_in_missing_title'), t('pos_employee_advance_amount'));
      return;
    }
    setBusy(true);
    try {
      await logEmployeePayroll({
        shopId,
        employeeId: employee.id,
        type: 'advance_deduction',
        amount,
        notes: toTitleCaseLabelTrimmed(employee.full_name),
      });
      setAdvance('');
      userAlert(t('pos_employee_advance'), t('pos_employee_advance_ok'));
    } catch (error) {
      userAlert(t('walk_in_submit_fail_title'), logAndGetSafeErrorMessage(error, t, 'pos.logAdvance'));
    } finally {
      setBusy(false);
    }
  }

  function labeledField(label: string, input: React.ReactNode) {
    return (
      <View style={styles.field}>
        <Text style={[styles.fieldLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>{label}</Text>
        {input}
      </View>
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }, isRTL && styles.textRtl]}>
            {editing ? t('wash_employee_edit_title') : t('wash_employee_add_title')}
          </Text>
          <ScrollView contentContainerStyle={styles.formScroll} keyboardShouldPersistTaps="handled">
            {labeledField(
              t('wash_employee_name_placeholder'),
              <TextInput
                value={fullName}
                onChangeText={(value) => setFullName(toTitleCaseLabel(value))}
                autoCapitalize="words"
                autoComplete="off"
                importantForAutofill="no"
                placeholder={t('wash_employee_name_placeholder')}
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {labeledField(
              t('wash_employee_job_placeholder'),
              <TextInput
                value={jobTitle}
                onChangeText={setJobTitle}
                autoComplete="off"
                importantForAutofill="no"
                placeholder={t('wash_employee_job_placeholder')}
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {labeledField(
              t('wash_employee_phone_placeholder'),
              <TextInput
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="off"
                importantForAutofill="no"
                placeholder={t('wash_employee_phone_placeholder')}
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {labeledField(
              t('pos_employee_daily_wage'),
              <TextInput
                value={dailyWage}
                onChangeText={setDailyWage}
                keyboardType="decimal-pad"
                autoComplete="off"
                importantForAutofill="no"
                placeholder="0"
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {labeledField(
              t('pos_employee_commission'),
              <TextInput
                value={commissionRate}
                onChangeText={setCommissionRate}
                keyboardType="decimal-pad"
                autoComplete="off"
                importantForAutofill="no"
                placeholder="0"
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {labeledField(
              t('pos_employee_monthly'),
              <TextInput
                value={monthlySalary}
                onChangeText={setMonthlySalary}
                keyboardType="decimal-pad"
                autoComplete="off"
                importantForAutofill="no"
                placeholder="0"
                placeholderTextColor={theme.textDim}
                style={fieldStyle}
              />,
            )}
            {editing ? (
              <View style={styles.advanceBlock}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }, isRTL && styles.textRtl]}>
                  {t('pos_employee_advance_amount')}
                </Text>
                <Text style={[styles.hint, { color: theme.textDim }, isRTL && styles.textRtl]}>
                  {t('pos_employee_advance_hint')}
                </Text>
                <View style={[styles.advanceRow, isRTL && styles.rowRtl]}>
                  <TextInput
                    value={advance}
                    onChangeText={setAdvance}
                    keyboardType="decimal-pad"
                    autoComplete="off"
                    importantForAutofill="no"
                    placeholder="0"
                    placeholderTextColor={theme.textDim}
                    style={[fieldStyle, styles.advanceInput]}
                  />
                  <Pressable
                    onPress={() => void onLogAdvance()}
                    disabled={busy}
                    style={[styles.advanceBtn, { backgroundColor: theme.accent, opacity: busy ? 0.65 : 1 }]}>
                    <Text style={[styles.advanceBtnText, { color: theme.onAccent }]}>{t('pos_employee_advance')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </ScrollView>
          <Pressable
            onPress={() => void onSave()}
            disabled={busy}
            style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: busy ? 0.65 : 1 }]}>
            {busy ? (
              <ActivityIndicator color={theme.onAccent} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: theme.onAccent }]}>{t('wash_employee_save')}</Text>
            )}
          </Pressable>
          <Pressable onPress={onClose} disabled={busy} style={[styles.secondaryBtn, { borderColor: theme.border }]}>
            <Text style={[styles.secondaryBtnText, { color: theme.text }]}>{t('alert_cancel')}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export function BranchEmployeeAddButton({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  const theme = useAppTheme();
  const { t, isRTL } = useI18n();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={t('wash_employee_add_btn')}
      style={[
        styles.addBtn,
        isRTL && styles.rowRtl,
        { backgroundColor: theme.accent, opacity: disabled ? 0.65 : 1 },
      ]}>
      <FontAwesome name="user-plus" size={13} color={theme.onAccent} />
      <Text style={[styles.addBtnText, { color: theme.onAccent }]}>{t('wash_employee_add_btn')}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: BOXED_OVERLAY.backdrop,
  card: {
    ...BOXED_OVERLAY.card,
    maxWidth: 480,
    maxHeight: '88%',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 16,
  },
  title: {
    fontSize: 18,
    fontWeight: '900',
    marginBottom: 12,
  },
  formScroll: {
    gap: 10,
    paddingBottom: 8,
  },
  field: { gap: 4 },
  fieldLabel: { fontSize: 12, fontWeight: '800' },
  hint: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  textRtl: { textAlign: 'right' },
  rowRtl: { flexDirection: 'row-reverse' },
  advanceBlock: { gap: 4, marginTop: 4 },
  advanceRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  advanceInput: { flex: 1 },
  advanceBtn: { borderRadius: 10, paddingHorizontal: 10, minHeight: 42, justifyContent: 'center' },
  advanceBtnText: { fontSize: 12, fontWeight: '800' },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  secondaryBtn: {
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  addBtnText: {
    fontSize: 12,
    fontWeight: '800',
  },
});
