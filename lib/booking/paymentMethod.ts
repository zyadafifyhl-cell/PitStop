import type { FinanceSaleTender } from '@/lib/posTypes';

export type BookingPaymentMethod = 'cash' | 'instapay' | 'credit';
export type BookingPayChoice = 'cash' | 'online';

export function normalizeBookingPaymentMethod(value: unknown): BookingPaymentMethod {
  const raw = String(value ?? 'cash')
    .trim()
    .toLowerCase();
  if (raw === 'instapay' || raw === 'online' || raw === 'visa') return 'instapay';
  if (raw === 'credit') return 'credit';
  return 'cash';
}

export function paymentMethodFromChoice(choice: BookingPayChoice | undefined): BookingPaymentMethod {
  return choice === 'online' ? 'instapay' : 'cash';
}

export function isCashPaymentMethod(value: unknown): boolean {
  return normalizeBookingPaymentMethod(value) === 'cash';
}

export function tenderFromPaymentMethod(value: unknown): FinanceSaleTender {
  const method = normalizeBookingPaymentMethod(value);
  if (method === 'cash') return 'cash';
  if (method === 'instapay') return 'visa';
  return 'online';
}
