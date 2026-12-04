// Append-only records contain identifiers and outcomes, never customer details.
export async function recordOrderEvent(db, { sessionId, eventId, outcome, reason = null, draftId = null }) {
  if (!db) throw new Error('Order event storage unavailable');
  const result = await db.prepare(
    'INSERT INTO order_events (session_id, event_id, outcome, reason, draft_id) VALUES (?1, ?2, ?3, ?4, ?5)',
  ).bind(sessionId, eventId, outcome, reason, draftId === null ? null : String(draftId)).run();
  if (!result.success) throw new Error('Order event storage failed');
}
