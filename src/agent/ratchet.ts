/**
 * Ratchet — measure, then keep or revert.
 *
 * Case 1 lesson, and the reason this module exists: the agent climbed from
 * Stage 5 to Stage 7 over three weeks. Every rung was sent correctly and none of
 * them moved anything, because the blocker was a procedural step at a third
 * party, not a lack of pressure. Escalation has to earn its keep: if the last N
 * rungs produced no measurable movement, stop climbing and surface the
 * outstanding priority action to a human instead.
 */

import { AgentState, ParsedEmail } from '../state/types';
import { CASE } from '../config';

export interface IncomingAnalysis {
  intent: string;
  summary: string;
  refundConfirmed: boolean;
}

export interface Measurement {
  moved: boolean;
  why: string;
}

/**
 * Did the objective move this cycle? Judged on what ARRIVED, never on what we
 * sent. A reply counts only if it is substantive: a success signal, the case's
 * own procedural vocabulary, or genuine engagement.
 */
export function measureProgress(
  incoming: { email: ParsedEmail; analysis: IncomingAnalysis }[]
): Measurement {
  for (const { email, analysis } of incoming) {
    if (analysis.refundConfirmed) {
      return { moved: true, why: `Refund confirmed by ${email.from}` };
    }

    const haystack = `${email.subject}\n${email.body}`;
    const hit = CASE.movementSignals.find((re) => re.test(haystack));
    if (hit) {
      return {
        moved: true,
        why: `Objective vocabulary (${hit.source}) used by ${email.from}: "${email.subject}"`,
      };
    }

    if (analysis.intent === 'positive' || analysis.intent === 'requesting-info') {
      return { moved: true, why: `Substantive engagement (${analysis.intent}) from ${email.from}` };
    }
  }

  return {
    moved: false,
    why: 'No movement: only deflection, stalling, or auto-replies received.',
  };
}

/**
 * Fold a measurement into the objective. Movement resets the ratchet; a
 * no-movement measurement is recorded but does NOT grow the streak on its own —
 * only an actual escalation does that.
 */
export function recordMeasurement(
  state: AgentState,
  m: Measurement,
  today: string
): AgentState {
  const objective = { ...state.objective };
  objective.progressLog = [
    ...objective.progressLog,
    { date: today, observation: m.why, moved: m.moved },
  ].slice(-20);

  if (m.moved) {
    objective.lastMovedDate = today;
    objective.noMovementStreak = 0;
    return { ...state, objective, escalationHeld: false };
  }
  return { ...state, objective };
}

/** Record that an escalation was applied — the "one change" the ratchet judges. */
export function recordEscalationApplied(state: AgentState): AgentState {
  return {
    ...state,
    objective: {
      ...state.objective,
      noMovementStreak: state.objective.noMovementStreak + 1,
    },
  };
}

export interface RatchetDecision {
  allowed: boolean;
  reason: string;
}

export function ratchetAllowsEscalation(state: AgentState): RatchetDecision {
  const limit = CASE.config.policy.noMovementLimit;
  if (state.objective.noMovementStreak >= limit) {
    return {
      allowed: false,
      reason:
        `${state.objective.noMovementStreak} escalation(s) with no movement toward ` +
        `"${state.objective.metric}". Escalating again will not help — the target or the ` +
        `ask is wrong. Outstanding priority action: ${state.objective.priorityAction}`,
    };
  }
  return { allowed: true, reason: 'Recent movement, or streak within tolerance.' };
}
