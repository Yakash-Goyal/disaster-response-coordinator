import type { IncidentType } from '../../domain';

/** How a report reached us, as the Triage Agent sees it. */
export type ReportOrigin = 'control room' | 'social media' | 'weather alert';

/** Control-room calls and official weather alerts are trusted: they are never dropped as "not an emergency". */
export const isTrusted = (origin: ReportOrigin) => origin !== 'social media';

/** What the Triage Agent produces for one report. */
export interface Classification {
  type: IncidentType;
  severity: number; // 1 (minor) .. 5 (critical)
  confidence: number; // 0 .. 1, how sure the classifier is
  title: string; // short headline, e.g. "Flooded street, people stranded"
  reason: string; // plain-language explanation of the decision
}

/** One report handed to the Triage Agent as part of a batch. */
export interface BatchItem {
  ref: number; // position in the batch (1, 2, 3...), used to match the AI's answers to reports
  text: string;
  /** Where it came from. Control-room and weather reports are always treated as real (never skipped). */
  origin: ReportOrigin;
}

/** The Triage Agent's answer for one report of a batch. */
export interface TriageResult extends Classification {
  ref: number;
  /** false = not an emergency (a joke, a forecast, news about another city...), so it is skipped. */
  relevant: boolean;
  /** The most specific Chennai place named in the text, '' if none. Used to find the location. */
  locality: string;
  method: 'ai' | 'rules';
  needsReview: boolean;
}
