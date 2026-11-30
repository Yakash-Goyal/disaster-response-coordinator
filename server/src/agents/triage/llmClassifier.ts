import { ChatGoogleGenerativeAI } from '@langchain/google-genai';
import { z } from 'zod';
import { env } from '../../config/env';
import { INCIDENT_TYPES } from '../../domain';
import type { BatchItem } from './types';

/**
 * AI classifier: asks Google Gemini to read a whole BATCH of reports in one
 * call and return a structured answer for each one (relevant?, type,
 * severity, confidence, title, reason, place name).
 *
 * One call per batch instead of one per report keeps us inside the free
 * quota, and lets the model compare reports with each other.
 *
 * `withStructuredOutput` makes the model answer in exactly this shape,
 * so we never have to parse free text.
 */
const resultSchema = z.object({
  ref: z.number().int().describe('The number of the report in the list, e.g. 3 for [3]'),
  relevant: z
    .boolean()
    .describe('true if the report describes a current emergency or urgent need in Chennai that a response team could act on'),
  type: z.enum(INCIDENT_TYPES).describe('The kind of incident described'),
  severity: z.number().int().min(1).max(5).describe('1 minor, 2 moderate, 3 serious, 4 severe, 5 critical'),
  confidence: z.number().min(0).max(1).describe('How sure you are about type and severity, from 0 to 1'),
  title: z.string().max(80).describe('A short neutral headline, max 8 words'),
  reason: z.string().max(400).describe('One or two sentences explaining relevance, type and severity'),
  locality: z
    .string()
    .max(120)
    .describe('The most specific place in Chennai named in the report (street, landmark or area), or an empty string'),
});

const batchSchema = z.object({
  results: z.array(resultSchema).describe('Exactly one result for every report in the list'),
});

export type AiResult = z.infer<typeof resultSchema>;

const SYSTEM_PROMPT = `You are the triage officer of a disaster response control room in Chennai, India.
You receive a numbered list of reports collected during the last minute: social media posts, messages
sent to the control room's Telegram bot, reports typed in by control-room staff, and automatic weather alerts.
Return exactly one result for every report, using the same number as "ref".

Relevant:
- true if the report describes a current emergency or urgent need in or near Chennai that a response team
  could act on.
- false for jokes, general weather chatter, forecasts, news or appeals about other places, opinions,
  advertisements, and old events.
- Reports marked (control room) were typed by staff from a real call, and (weather alert) reports come from
  official weather data: both are always relevant.

Incident types:
- flood: waterlogging, rising water, people stranded by water
- fire: fire, smoke, explosion, gas leak
- structural_collapse: building, wall or roof collapse, people under debris
- medical: injured or sick people needing medical help
- road_blockage: fallen trees, blocked or damaged roads
- power_outage: power cuts, fallen electric lines, transformer problems
- supply_shortage: people without food, drinking water, milk or medicines
- other: anything that fits none of the above

Severity:
1 minor (inconvenience) - 2 moderate (property at risk) - 3 serious (people need help soon)
4 severe (lives at risk) - 5 critical (lives at immediate risk, many people affected)

Locality: copy the most specific Chennai place named in the report (for example "Usman Road, T. Nagar" or
"Velachery"). Use an empty string if no place is named. Never guess a place that is not in the text.

Rules:
- Judge each report on its own text. Do not invent details.
- If a report mixes several problems, choose the one most dangerous to human life.
- Reports may use Indian English or Tamil words written in English letters.
- Be honest about confidence: use below 0.6 if the text is vague, joking, or could be several types.`;

function buildModel() {
  const llm = new ChatGoogleGenerativeAI({
    model: env.GEMINI_MODEL,
    apiKey: env.GEMINI_API_KEY,
    temperature: 0, // same input -> same answer
    maxRetries: 1, // fail fast and fall back to rules instead of waiting
  });
  return llm.withStructuredOutput(batchSchema, { name: 'classify_reports' });
}

// Created on first use, then reused for every batch.
let model: ReturnType<typeof buildModel> | null = null;

function getModel() {
  model ??= buildModel();
  return model;
}

export function isAiConfigured(): boolean {
  return env.GEMINI_API_KEY.trim().length > 0;
}

/**
 * Classifies a list of reports in ONE AI call. Answers whose ref does not
 * match a report are ignored; reports without an answer are left out of the
 * returned map (the Triage Agent classifies those with keyword rules).
 */
export async function classifyBatchWithAi(items: BatchItem[]): Promise<Map<number, AiResult>> {
  const list = items
    .map((item) => `[${item.ref}] (${item.origin}) """${item.text}"""`)
    .join('\n');

  const answer = await getModel().invoke(
    [
      ['system', SYSTEM_PROMPT],
      ['human', `Reports:\n${list}`],
    ],
    { timeout: 90_000 }, // a whole batch can take a while; the reports simply wait
  );

  const { results } = batchSchema.parse(answer);
  const wanted = new Set(items.map((item) => item.ref));
  const byRef = new Map<number, AiResult>();
  for (const result of results) {
    if (wanted.has(result.ref) && !byRef.has(result.ref)) byRef.set(result.ref, result);
  }
  return byRef;
}
