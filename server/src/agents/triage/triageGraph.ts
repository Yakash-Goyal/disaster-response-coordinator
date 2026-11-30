import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { classifyBatchWithAi, isAiConfigured } from './llmClassifier';
import { classifyWithRules, looksLikeEmergency } from './ruleClassifier';
import { isTrusted, type BatchItem, type TriageResult } from './types';

/**
 * TRIAGE AGENT (SRS 4.2), built as a LangGraph state graph.
 * It classifies a whole BATCH of reports at once.
 *
 *            START
 *              |
 *      [classify_with_ai] ---- some reports still unclassified ----> [classify_with_rules]
 *              |              (no key, AI failed, or answers missing)           |
 *              +---------------------> [check_confidence] <---------------------+
 *                                              |
 *                                             END
 *
 * Each box is a "node" (a function). Nodes read and update a shared
 * "state" object. The arrow after classify_with_ai is a "conditional edge":
 * the graph decides at run time which node runs next.
 */

/** Reports per AI call. A long list makes the answer slow and more error-prone. */
const AI_CHUNK_SIZE = 40;

const TriageState = Annotation.Root({
  items: Annotation<BatchItem[]>,
  results: Annotation<Map<number, TriageResult>>,
  aiCalls: Annotation<number>,
  aiError: Annotation<string | undefined>,
});

type State = typeof TriageState.State;

async function classifyWithAiNode(state: State): Promise<Partial<State>> {
  const results = new Map<number, TriageResult>();
  if (!isAiConfigured()) return { results, aiCalls: 0, aiError: 'No Gemini API key configured' };

  let aiCalls = 0;
  let aiError: string | undefined;
  for (let start = 0; start < state.items.length; start += AI_CHUNK_SIZE) {
    const chunk = state.items.slice(start, start + AI_CHUNK_SIZE);
    try {
      aiCalls += 1;
      const answers = await classifyBatchWithAi(chunk);
      for (const item of chunk) {
        const answer = answers.get(item.ref);
        if (!answer) continue; // left for the keyword rules
        results.set(item.ref, {
          ...answer,
          relevant: isTrusted(item.origin) || answer.relevant, // control-room and weather reports are never dropped
          method: 'ai',
          needsReview: false, // decided in check_confidence
        });
      }
    } catch (error) {
      aiError = (error as Error).message ?? String(error);
      logger.warn(`Triage AI call failed, using keyword rules for ${chunk.length} report(s): ${aiError}`);
    }
  }
  return { results, aiCalls, aiError };
}

/** Classifies with keywords every report the AI did not answer. */
function classifyWithRulesNode(state: State): Partial<State> {
  const results = new Map(state.results);
  for (const item of state.items) {
    if (results.has(item.ref)) continue;
    const classification = classifyWithRules(item.text);
    const relevant = isTrusted(item.origin) || looksLikeEmergency(item.text);
    results.set(item.ref, {
      ...classification,
      reason: relevant ? classification.reason : 'No emergency keywords found, so this post was not used.',
      ref: item.ref,
      relevant,
      locality: '', // the location finder searches the text itself
      method: 'rules',
      needsReview: false,
    });
  }
  return { results };
}

/** Low-confidence results are never silently accepted: they are flagged for a human. */
function checkConfidenceNode(state: State): Partial<State> {
  const results = new Map<number, TriageResult>();
  for (const [ref, result] of state.results) {
    const lowConfidence = result.confidence < env.TRIAGE_REVIEW_THRESHOLD;
    let reason = result.reason;
    if (lowConfidence && result.method === 'ai' && result.relevant) {
      reason += ` Confidence is only ${Math.round(result.confidence * 100)}%, so a person should check it.`;
    }
    results.set(ref, { ...result, reason, needsReview: result.method === 'rules' || lowConfidence });
  }
  return { results };
}

const triageGraph = new StateGraph(TriageState)
  .addNode('classify_with_ai', classifyWithAiNode)
  .addNode('classify_with_rules', classifyWithRulesNode)
  .addNode('check_confidence', checkConfidenceNode)
  .addEdge(START, 'classify_with_ai')
  .addConditionalEdges('classify_with_ai', (state) =>
    state.results.size === state.items.length ? 'check_confidence' : 'classify_with_rules',
  )
  .addEdge('classify_with_rules', 'check_confidence')
  .addEdge('check_confidence', END)
  .compile();

export interface BatchTriage {
  results: Map<number, TriageResult>;
  aiCalls: number;
  aiError: string | undefined;
}

/** Runs the Triage Agent on a batch of reports. */
export async function runBatchTriage(items: BatchItem[]): Promise<BatchTriage> {
  if (items.length === 0) return { results: new Map(), aiCalls: 0, aiError: undefined };
  const finalState = await triageGraph.invoke({ items, results: new Map(), aiCalls: 0 });
  return { results: finalState.results, aiCalls: finalState.aiCalls, aiError: finalState.aiError };
}
