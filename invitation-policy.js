export const PUBLISHING_TERMS_VERSION = '2026-10-04';
export const BASE_VALIDITY_MONTHS = 6;

export function extensionPrice(currency) {
  return currency === 'USD' ? 499 : 49900;
}

export function invitationQuote(baseAmount, currency, validityMonths = 6, discountBps = 0) {
  if (![6, 12].includes(validityMonths)) throw new Error('Choose 6 or 12 months.');
  const extensionAmount = validityMonths === 12 ? extensionPrice(currency) : 0;
  const discountAmount = Math.round(baseAmount * discountBps / 10000);
  return {
    validityMonths, extensionAmount, discountAmount,
    originalAmount: baseAmount + extensionAmount,
    amount: baseAmount - discountAmount + extensionAmount
  };
}

// Clamp month ends: August 31 + six months becomes February 28/29.
export function calendarDeadline(publishedAt, months = BASE_VALIDITY_MONTHS) {
  const date = new Date(publishedAt * 1000);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return Math.floor(date.getTime() / 1000);
}

export function editingDeadline(invitation) {
  // Extend previous five-day purchases without changing payment records or links.
  return Math.max(Number(invitation.edit_until || 0), calendarDeadline(invitation.published_at, invitation.validity_months === 12 ? 12 : 6));
}
