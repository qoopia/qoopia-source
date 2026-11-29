/** Hooks of 5.0.x clients keep working for the alias period (plan §4): from POST /memory/continuity only
 * the human's and the agent's turns are taken, and the start block comes back in the old `context` field.
 * POST /memory/canon returns the rules at session start and nothing per prompt. */
import type {DB} from './db.ts';
import type {Who} from './agents.ts';
import {fail} from './errors.ts';
import {brief, rules} from './brief.ts';
import {addTurns} from './turns.ts';

const INSTRUCTION = 'Previous work is reference material. Current user instructions take precedence. Verify current state before acting; do not repeat completed actions.';
type Msg = {id?: unknown; role?: unknown; content?: unknown; timestamp?: unknown};
export function legacyContinuity(db: DB, who: Who, b: any) {
  if (typeof b?.session_id !== 'string' || !b.session_id) fail('INVALID_INPUT', 'session_id is required');
  const messages: Msg[] = Array.isArray(b.messages) ? b.messages.slice(0, 100) : [];
  const turns = messages.filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && !m.content.startsWith('Action request'))
    .map(m => ({uid: String(m.id), role: m.role, text: m.content, at: m.timestamp}));
  if (turns.length && who.scope === 'write') addTurns(db, who, {session: b.session_id, project: b.project, turns});
  const start = b.event === 'start' || b.event === 'restore';
  const project = typeof b.project === 'string' ? b.project : undefined;
  return {session_id: b.session_id, note_id: null, context: start ? brief(db, who.agent, {project, session: b.session_id}) : '', revision: 0, through_message_id: 0,
    tail: [], tail_truncated: false, instruction: start ? INSTRUCTION : '', accepted: messages.map(m => String(m.id))};
}
export function legacyCanon(db: DB, who: Who, b: any) {
  if (b?.event !== 'start') return {text: '', ids: []};
  return {text: rules(db, who.agent), ids: []};
}
