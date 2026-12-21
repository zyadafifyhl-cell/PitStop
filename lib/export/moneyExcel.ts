import { buildXlsxWorkbook, type XlsxCell } from '@/lib/export/xlsxWorkbook';
import type { FinanceActivityRow } from '@/lib/posTypes';
import { toTitleCaseLabelTrimmed } from '@/lib/text/titleCaseLabel';

export type MoneyExcelLabels = {
  sheetName: string;
  period: string;
  totalSales: string;
  cash: string;
  online: string;
  totalExpenses: string;
  appCommission: string;
  netProfit: string;
  date: string;
  type: string;
  details: string;
  customerEmployee: string;
  payment: string;
  amount: string;
  typeApp: string;
  typeWalkIn: string;
  typeExpense: string;
  typePayroll: string;
  typeAdvance: string;
  typeAppCommission: string;
  appCommissionDetail: string;
  payCash: string;
  payVisaOnline: string;
  cashAdvance: string;
  payroll: string;
  pitstopFee: string;
};

const INTERNAL_LABELS = new Set([
  'walk_in',
  'app',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'daily_wage',
  'commission',
  'monthly_salary',
  'advance_deduction',
  'labor_advance',
  'staff_advance',
  'staff_wage',
  'raw_materials',
  'utilities',
  'tea_food',
  'maintenance',
  'rent',
  'other',
]);

function text(value: string, bold = false): XlsxCell {
  return { kind: 'text', value, bold };
}

function amountCell(value: number, bold = false): XlsxCell {
  return { kind: 'number', value, bold };
}

function blank(): XlsxCell {
  return { kind: 'empty' };
}

function cleanText(value: string | null | undefined): string {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return '';
  if (INTERNAL_LABELS.has(trimmed.toLowerCase())) return '';
  return trimmed;
}

function cleanName(value: string | null | undefined): string {
  return toTitleCaseLabelTrimmed(cleanText(value));
}

function splitPersonNote(value: string): { name: string; detail: string } {
  const parts = value.split(' · ').map((part) => part.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { name: parts[0], detail: parts.slice(1).join(' · ') };
  }
  return { name: '', detail: value.trim() };
}

export function formatExportDateTime(value?: string): string {
  if (!value) return '';
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = dateOnly
    ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10)))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  if (dateOnly) return `${year}-${month}-${day}`;
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${year}-${month}-${day} ${hours}:${minutes} ${suffix}`;
}

function exportType(row: FinanceActivityRow, labels: MoneyExcelLabels): string {
  if (row.direction === 'in') {
    return row.source === 'walk_in' ? labels.typeWalkIn : labels.typeApp;
  }
  if (
    row.payrollType === 'advance_deduction' ||
    row.expenseCategory === 'labor_advance' ||
    row.expenseCategory === 'staff_advance'
  ) {
    return labels.typeAdvance;
  }
  if (row.category === 'payroll' || row.payrollType) return labels.typePayroll;
  if (row.category === 'fee') return labels.typeAppCommission;
  return labels.typeExpense;
}

function looksLikeAdvanceLabel(value: string): boolean {
  return /advance|سلفة/i.test(value);
}

function payoutParts(row: FinanceActivityRow): { name: string; detail: string } {
  const named = cleanText(row.employeeName) || cleanText(row.customerName);
  const note = cleanText(row.note);
  const description = cleanText(row.description);
  const splitNote = splitPersonNote(note);
  const splitDescription = splitPersonNote(description);
  if (named) {
    const detail =
      splitNote.name && splitNote.detail
        ? splitNote.detail
        : note && note !== named
          ? note
          : splitDescription.name && splitDescription.detail
            ? splitDescription.detail
            : '';
    return { name: named, detail };
  }
  if (splitNote.name) return splitNote;
  if (splitDescription.name) return splitDescription;
  if (!named && note && (row.category === 'payroll' || row.payrollType) && !note.includes(' · ')) {
    return { name: note, detail: '' };
  }
  if (description && !looksLikeAdvanceLabel(description) && (row.expenseCategory === 'labor_advance' || row.expenseCategory === 'staff_advance')) {
    return { name: description, detail: '' };
  }
  return { name: '', detail: note || description };
}

function exportDetails(row: FinanceActivityRow, locale: 'en' | 'ar', labels: MoneyExcelLabels): string {
  if (row.direction === 'in' || row.category === 'fee') {
    const car = cleanName(row.carModel);
    const serviceRaw = locale === 'ar' ? row.serviceNameAr || row.serviceName : row.serviceName || row.serviceNameAr;
    const service = cleanName(serviceRaw) || cleanText(serviceRaw);
    const booking = car && service ? `${car} - ${service}` : car || service;
    if (row.category === 'fee') {
      return booking ? `${labels.appCommissionDetail} - ${booking}` : labels.appCommissionDetail;
    }
    return booking;
  }

  const payout = payoutParts(row);
  if (
    row.payrollType === 'advance_deduction' ||
    row.expenseCategory === 'labor_advance' ||
    row.expenseCategory === 'staff_advance'
  ) {
    return payout.detail && payout.detail !== payout.name ? payout.detail : labels.cashAdvance;
  }
  if (row.category === 'payroll' || row.payrollType) {
    return payout.detail && payout.detail !== payout.name ? payout.detail : labels.payroll;
  }
  return payout.detail || cleanText(row.description);
}

function exportPerson(row: FinanceActivityRow): string {
  if (row.direction === 'in' || row.category === 'fee') return cleanName(row.customerName);
  return cleanName(payoutParts(row).name);
}

function exportPayment(row: FinanceActivityRow, labels: MoneyExcelLabels): string {
  if (row.direction !== 'in' || !row.tender) return '';
  return row.tender === 'cash' ? labels.payCash : labels.payVisaOnline;
}

function columnWidth(header: string, values: string[], min: number, max: number): number {
  const longest = values.reduce((width, value) => Math.max(width, value.length), header.length);
  return Math.min(max, Math.max(min, longest + 4));
}

export function buildMoneyExcel(input: {
  periodLabel: string;
  totalSales: number;
  cash: number;
  online: number;
  operatingExpenses: number;
  appCommission: number;
  netProfit: number;
  rows: FinanceActivityRow[];
  locale: 'en' | 'ar';
  rtl: boolean;
  labels: MoneyExcelLabels;
}): Uint8Array {
  const { labels } = input;
  const table = input.rows.map((row) => {
    const signed = row.direction === 'out' ? -Math.abs(row.amount) : Math.abs(row.amount);
    return {
      date: formatExportDateTime(row.at),
      type: exportType(row, labels),
      details: exportDetails(row, input.locale, labels),
      person: exportPerson(row),
      payment: exportPayment(row, labels),
      amount: Math.round(signed * 100) / 100,
    };
  });

  const rows: XlsxCell[][] = [
    [text(labels.period, true), text(input.periodLabel)],
    [text(labels.totalSales, true), amountCell(Math.round(input.totalSales * 100) / 100)],
    [text(labels.cash, true), amountCell(Math.round(input.cash * 100) / 100)],
    [text(labels.online, true), amountCell(Math.round(input.online * 100) / 100)],
    [text(labels.totalExpenses, true), amountCell(Math.round(input.operatingExpenses * 100) / 100)],
    [text(labels.appCommission, true), amountCell(Math.round(input.appCommission * 100) / 100)],
    [text(labels.netProfit, true), amountCell(Math.round(input.netProfit * 100) / 100, true)],
    [blank(), blank()],
    [
      text(labels.date, true),
      text(labels.type, true),
      text(labels.details, true),
      text(labels.customerEmployee, true),
      text(labels.payment, true),
      text(labels.amount, true),
    ],
    ...table.map((row) => [
      text(row.date),
      text(row.type),
      text(row.details),
      text(row.person),
      text(row.payment),
      amountCell(row.amount),
    ]),
  ];

  const summaryLabels = [
    labels.period,
    labels.totalSales,
    labels.cash,
    labels.online,
    labels.totalExpenses,
    labels.appCommission,
    labels.netProfit,
  ];
  const columnWidths = [
    columnWidth(labels.date, [...summaryLabels, labels.customerEmployee, ...table.map((row) => row.date)], 22, 36),
    columnWidth(labels.type, [input.periodLabel, ...table.map((row) => row.type)], 16, 28),
    columnWidth(labels.details, table.map((row) => row.details), 28, 48),
    columnWidth(labels.customerEmployee, table.map((row) => row.person), 24, 36),
    columnWidth(labels.payment, table.map((row) => row.payment), 16, 22),
    columnWidth(labels.amount, table.map((row) => String(row.amount)), 14, 18),
  ];

  return buildXlsxWorkbook({
    sheetName: labels.sheetName,
    rows,
    columnWidths,
    rtl: input.rtl,
  });
}
