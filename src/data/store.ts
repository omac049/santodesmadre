// Store facts used by the policy pages. Keep these in one place so the pages stay consistent.
// CONTACT_EMAIL is a placeholder until Omar supplies the real customer-service address;
// a live-shop build refuses to run while it is still the placeholder.
export const CONTACT_EMAIL_PLACEHOLDER = 'CONTACT_EMAIL_PENDING';
export const CONTACT_EMAIL: string = 'omar.seogears@gmail.com';
export const POLICY_UPDATED = 'December 12, 2026';
export const CLAIM_WINDOW_DAYS = 30;

export const contactEmailReady = CONTACT_EMAIL !== CONTACT_EMAIL_PLACEHOLDER;
