import FontAwesome from '@expo/vector-icons/FontAwesome';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { OwnerSectionCard } from '@/components/owner/OwnerSectionCard';
import { BranchEmployeeAddButton, BranchEmployeeModal } from '@/components/owner/wash/BranchEmployeeModal';
import { useI18n } from '@/context/I18nContext';
import { useAppTheme } from '@/context/ThemePreferenceContext';
import { formatEgp } from '@/lib/booking/reporting';
import { removeBranchEmployeeRemote } from '@/lib/booking/wash/branchRepository';
import type { DbBranchEmployee } from '@/lib/supabase/database.types';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';
import { userAlert, userConfirm } from '@/lib/ui/userAlert';

type Props = {
  shopId: string;
  branchId: string;
  employees: DbBranchEmployee[];
  loading?: boolean;
  onEmployeesChange: (employees: DbBranchEmployee[]) => void;
};

function sortEmployees(rows: DbBranchEmployee[]): DbBranchEmployee[] {
  return [...rows].sort((a, b) => a.full_name.localeCompare(b.full_name));
}

function formatWageLine(
  employee: DbBranchEmployee,
  locale: 'en' | 'ar',
  t: (key: 'wash_employee_wage_daily' | 'wash_employee_wage_monthly' | 'wash_employee_wage_commission') => string,
): string | null {
  const parts: string[] = [];
  const daily = Number(employee.daily_wage ?? 0);
  const monthly = Number(employee.monthly_salary ?? 0);
  const commission = Number(employee.commission_rate ?? 0);
  if (daily > 0) {
    parts.push(t('wash_employee_wage_daily').replace('{amount}', formatEgp(daily, locale)));
  }
  if (monthly > 0) {
    parts.push(t('wash_employee_wage_monthly').replace('{amount}', formatEgp(monthly, locale)));
  }
  if (commission > 0) {
    parts.push(t('wash_employee_wage_commission').replace('{rate}', String(commission)));
  }
  return parts.length ? parts.join(' · ') : null;
}

export function BranchEmployeesSection({
  shopId,
  branchId,
  employees,
  loading,
  onEmployeesChange,
}: Props) {
  const theme = useAppTheme();
  const { t, locale, isRTL } = useI18n();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<DbBranchEmployee | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => sortEmployees(employees), [employees]);

  function openAdd() {
    setEditing(null);
    setModalOpen(true);
  }

  function openEdit(employee: DbBranchEmployee) {
    setEditing(employee);
    setModalOpen(true);
  }

  function onSaved(employee: DbBranchEmployee) {
    onEmployeesChange(
      sortEmployees(
        employees.some((row) => row.id === employee.id)
          ? employees.map((row) => (row.id === employee.id ? { ...row, ...employee } : row))
          : [...employees, employee],
      ),
    );
  }

  async function onRemove(employee: DbBranchEmployee) {
    const confirmed = await userConfirm(t('wash_employee_remove_title'), t('wash_employee_remove_body'), {
      confirmLabel: t('wash_employee_remove_confirm'),
      cancelLabel: t('alert_cancel'),
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const ok = await removeBranchEmployeeRemote(employee.id);
      if (ok) {
        onEmployeesChange(employees.filter((row) => row.id !== employee.id));
      } else {
        userAlert(t('wash_employee_save_fail_title'), t('wash_employee_save_fail_body'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <OwnerSectionCard
        theme={theme}
        title={t('wash_employees_title')}
        subtitle={t('wash_employees_lead')}
        headerExtra={<BranchEmployeeAddButton onPress={openAdd} disabled={busy || loading} />}>
        {loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.meta, { color: theme.textMuted }]}>{t('wash_employees_title')}...</Text>
          </View>
        ) : null}
        {rows.length === 0 && !loading ? (
          <Text style={[styles.empty, { color: theme.textMuted }, isRTL && styles.textRtl]}>
            {t('wash_employees_empty')}
          </Text>
        ) : (
          rows.map((employee) => {
            const wage = formatWageLine(employee, locale, t);
            return (
              <View
                key={employee.id}
                style={[
                  styles.row,
                  isRTL && styles.rowRtl,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                ]}>
                <View style={styles.metaCol}>
                  <Text style={[styles.name, { color: theme.text }, isRTL && styles.textRtl]}>
                    {toTitleCaseLabelTrimmed(employee.full_name)}
                  </Text>
                  {employee.job_title ? (
                    <View style={[styles.badge, { backgroundColor: theme.accentSoft }, isRTL && styles.badgeRtl]}>
                      <Text style={[styles.badgeText, { color: theme.textMuted }]}>{employee.job_title}</Text>
                    </View>
                  ) : null}
                  {employee.phone ? (
                    <Text style={[styles.meta, { color: theme.textMuted }, isRTL && styles.textRtl]}>
                      {employee.phone}
                    </Text>
                  ) : null}
                  {wage ? (
                    <Text style={[styles.meta, { color: theme.textMuted }, isRTL && styles.textRtl]}>{wage}</Text>
                  ) : null}
                </View>
                <View style={[styles.actions, isRTL && styles.rowRtl]}>
                  <Pressable
                    onPress={() => openEdit(employee)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={t('wash_employee_edit')}
                    style={[styles.iconBtn, { backgroundColor: theme.accentSoft, borderColor: theme.border, opacity: busy ? 0.7 : 1 }]}>
                    <FontAwesome name="pencil" size={13} color={theme.accent} />
                  </Pressable>
                  <Pressable
                    onPress={() => void onRemove(employee)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={t('wash_employee_remove')}
                    style={[styles.iconBtn, { backgroundColor: theme.dangerSoft, borderColor: theme.border, opacity: busy ? 0.7 : 1 }]}>
                    <FontAwesome name="trash-o" size={14} color={theme.danger} />
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </OwnerSectionCard>
      <BranchEmployeeModal
        visible={modalOpen}
        shopId={shopId}
        branchId={branchId}
        employee={editing}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onSaved={onSaved}
      />
    </>
  );
}

const styles = StyleSheet.create({
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  empty: { fontSize: 13, lineHeight: 18, marginTop: 4 },
  row: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  rowRtl: { flexDirection: 'row-reverse' },
  metaCol: { flex: 1, gap: 3 },
  name: { fontSize: 15, fontWeight: '800' },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeRtl: { alignSelf: 'flex-end' },
  badgeText: { fontSize: 11, fontWeight: '700' },
  meta: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textRtl: { textAlign: 'right' },
});
