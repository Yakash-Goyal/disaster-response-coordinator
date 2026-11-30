import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { env } from '../../config/env';
import { query } from '../../db/pool';
import { logAudit } from '../../modules/audit/audit.service';
import { processBatch } from '../../modules/batches/batch.service';
import type { BatchSummary } from '../../modules/batches/batchStatus';
import { createRecommendation, type EscalationReason } from '../../modules/dispatch/dispatch.service';
import { notifyControlRoom } from '../../modules/notifications/notify';
import { HttpError } from '../../utils/httpError';

/**
 * SUPERVISOR AGENT (SRS 4.7), built as one LangGraph graph that orchestrates
 * the other agents:
 *
 *                 START
 *        (batch) /     \ (re-check: a unit was sent or freed...)
 *   [process_batch]     |          Triage Agent: classify, locate, group, merge
 *          |            |
 *          +--> [pick_waiting] <--+  incidents still waiting for a unit, most urgent first
 *                     |
 *            [recommend_units]       Dispatch Agent (+ Routing Agent for road ETAs),
 *                     |              one unit per incident: conflicts are resolved by urgency
 *              [escalate]            escalation policy: tell the commander what needs a decision
 *                     |
 *                    END
 *
 * It only RECOMMENDS. A commander still clicks "Send" for every unit.
 */

const ESCALATION_TEXT: Record<EscalationReason, string> = {
  low_confidence: 'the classification is uncertain',
  high_stakes: 'lives at risk (severity 4-5)',
  unit_conflict: 'the best unit is kept for a more urgent incident',
  missing_equipment: 'the suggested unit lacks some equipment',
};

interface WaitingIncident {
  id: number;
  title: string;
  pendingUnitId: number | null;
  unitStillFree: boolean;
}

interface Prepared {
  incidentId: number;
  title: string;
  unitId: number;
  escalation: EscalationReason[];
}

const SupervisorState = Annotation.Root({
  trigger: Annotation<'batch' | 'recheck'>,
  batch: Annotation<BatchSummary | null>,
  waiting: Annotation<WaitingIncident[]>,
  prepared: Annotation<Prepared[]>,
  kept: Annotation<number>, // still-valid recommendations left as they were
  noUnit: Annotation<number>, // incidents with no suitable free unit
  conflicts: Annotation<number>,
});

type State = typeof SupervisorState.State;

/** Node 1 (batch runs only): the batch processor with the Triage Agent. */
async function processBatchNode(): Promise<Partial<State>> {
  return { batch: await processBatch() };
}

/** Node 2: every incident still waiting for a unit, most urgent first, with its current recommendation. */
async function pickWaitingNode(): Promise<Partial<State>> {
  const waiting = await query<WaitingIncident>(
    `SELECT i.id, i.title, d.recommended_resource_id AS "pendingUnitId",
            COALESCE(r.status = 'available' AND r.retired_at IS NULL, false) AS "unitStillFree"
       FROM incidents i
       LEFT JOIN LATERAL (SELECT recommended_resource_id FROM dispatch_decisions
                           WHERE incident_id = i.id AND human_action = 'pending'
                           ORDER BY created_at DESC LIMIT 1) d ON true
       LEFT JOIN resources r ON r.id = d.recommended_resource_id
      WHERE i.status = 'open'
      ORDER BY i.urgency_score DESC, i.created_at ASC`,
  );
  return { waiting };
}

/**
 * Node 3: one recommendation per waiting incident. Going from the most
 * urgent down, each recommended unit is "reserved", so a less urgent
 * incident can never be offered the same unit (conflict resolution).
 * A still-valid recommendation is kept as it is (no extra routing calls).
 */
async function recommendUnitsNode(state: State): Promise<Partial<State>> {
  const reserved = new Map<number, number>(); // unit id -> incident it is kept for
  const prepared: Prepared[] = [];
  let kept = 0;
  let noUnit = 0;
  let conflicts = 0;

  for (const incident of state.waiting) {
    const unit = incident.pendingUnitId;
    if (unit !== null && incident.unitStillFree && !reserved.has(unit)) {
      reserved.set(unit, incident.id);
      kept += 1;
      continue;
    }
    if (prepared.length >= env.SUPERVISOR_MAX_RECOMMENDATIONS) continue; // the rest waits for the next run

    let decision;
    try {
      decision = await createRecommendation(incident.id, { requestedBy: 'supervisor', reserved: new Map(reserved) });
    } catch (error) {
      // A commander acted on this incident while we were working (e.g. sent a unit):
      // skip it and carry on with the others.
      if (error instanceof HttpError && error.status === 409) continue;
      throw error;
    }
    if (!decision) {
      noUnit += 1;
      continue;
    }
    reserved.set(decision.recommendedResourceId, incident.id);
    if (decision.escalation.includes('unit_conflict')) conflicts += 1;
    prepared.push({
      incidentId: incident.id,
      title: incident.title,
      unitId: decision.recommendedResourceId,
      escalation: decision.escalation,
    });
  }
  return { prepared, kept, noUnit, conflicts };
}

/**
 * Node 4, escalation policy (SRS 4.7, 5): low confidence, high stakes or a
 * unit conflict always go to the commander with an alert. (No unit is ever
 * sent automatically, so every recommendation waits for a click anyway.)
 */
async function escalateNode(state: State): Promise<Partial<State>> {
  for (const item of state.prepared.filter((p) => p.escalation.length > 0)) {
    notifyControlRoom({
      level: item.escalation.includes('high_stakes') ? 'urgent' : 'warning',
      title: 'Needs your decision',
      message: `#${item.incidentId} ${item.title}: ${item.escalation.map((e) => ESCALATION_TEXT[e]).join('; ')}.`,
      incidentId: item.incidentId,
    });
  }

  if (state.prepared.length > 0 || state.conflicts > 0) {
    const escalated = state.prepared.filter((p) => p.escalation.length > 0).length;
    await logAudit({
      actorType: 'agent',
      actorName: 'Supervisor Agent',
      action: 'supervisor.run',
      summary:
        `Prepared ${state.prepared.length} unit recommendation${state.prepared.length === 1 ? '' : 's'}` +
        (state.conflicts ? `, resolved ${state.conflicts} unit conflict${state.conflicts === 1 ? '' : 's'} by urgency` : '') +
        (escalated ? `, ${escalated} flagged for the commander's decision` : '') +
        (state.noUnit ? `; ${state.noUnit} incident${state.noUnit === 1 ? '' : 's'} have no suitable free unit` : '') +
        '.',
      details: { prepared: state.prepared, kept: state.kept, noUnit: state.noUnit, conflicts: state.conflicts },
    });
  }
  return {};
}

const supervisorGraph = new StateGraph(SupervisorState)
  .addNode('process_batch', processBatchNode)
  .addNode('pick_waiting', pickWaitingNode)
  .addNode('recommend_units', recommendUnitsNode)
  .addNode('escalate', escalateNode)
  .addConditionalEdges(START, (state) => (state.trigger === 'batch' ? 'process_batch' : 'pick_waiting'))
  // After a batch, only continue if it created or updated incidents.
  .addConditionalEdges('process_batch', (state) =>
    state.batch && state.batch.incidentsCreated + state.batch.incidentsUpdated > 0 ? 'pick_waiting' : END,
  )
  .addConditionalEdges('pick_waiting', (state) => (state.waiting.length > 0 ? 'recommend_units' : END))
  .addEdge('recommend_units', 'escalate')
  .addEdge('escalate', END)
  .compile();

// Runs never overlap: each waits for the previous one. A re-check that is
// already waiting covers any further re-check requests.
let chain: Promise<unknown> = Promise.resolve();
let recheckWaiting = false;

/** Runs the Supervisor graph. Returns the batch summary when it processed a batch. */
export function runSupervisor(trigger: 'batch' | 'recheck'): Promise<BatchSummary | null> {
  if (trigger === 'recheck') {
    if (recheckWaiting) return Promise.resolve(null);
    recheckWaiting = true;
  }
  const run = chain.then(async () => {
    if (trigger === 'recheck') recheckWaiting = false;
    const final = await supervisorGraph.invoke({
      trigger,
      batch: null,
      waiting: [],
      prepared: [],
      kept: 0,
      noUnit: 0,
      conflicts: 0,
    });
    return final.batch;
  });
  chain = run.catch(() => undefined);
  return run;
}
