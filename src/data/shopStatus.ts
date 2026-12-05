// Whether the live merch shop is switched on for this build (repo variable PUBLIC_MERCH_LIVE).
// Shared by the merch callouts and structured data so they never advertise a shop that is off.
export const merchLive = import.meta.env.PUBLIC_MERCH_LIVE === 'true';
