// Whether the live merch shop is switched on for this build (repo variable PUBLIC_MERCH_LIVE).
// Shared by the merch callouts and structured data so they never advertise a shop that is off.
export const merchLive = import.meta.env.PUBLIC_MERCH_LIVE === 'true';

// Production Pages builds inherit the current checkout rules. Previews must opt in.
const offerVersion = import.meta.env.PUBLIC_SD_OFFERS ?? (merchLive ? 'sd65-v1' : '');
export const offersEnabled = offerVersion === 'sd65-v1' &&
  (merchLive || import.meta.env.PUBLIC_MERCH_TEST_PREVIEW === 'true');
