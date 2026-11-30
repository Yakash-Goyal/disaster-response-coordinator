import { env } from '../../config/env';
import { classifyBatchWithAi, isAiConfigured } from './llmClassifier';
import type { BatchItem } from './types';

/**
 * Quick check that the Gemini API key works.
 *   npm run ai:check
 * Sends one small batch (two sample reports) to Gemini in a single call and
 * prints the answers, or the exact error.
 */
const SAMPLES: BatchItem[] = [
  {
    ref: 1,
    origin: 'social media',
    text: 'Water has entered houses in Velachery, waist deep, an elderly couple is trapped on the ground floor.',
  },
  { ref: 2, origin: 'social media', text: 'Chennai rains are something else today! Stay safe everyone #ChennaiRains' },
];

async function main() {
  if (!isAiConfigured()) {
    console.log('No key found. Put your key in server/.env as GEMINI_API_KEY=... and run this again.');
    process.exitCode = 1;
    return;
  }

  console.log(`Testing Gemini model "${env.GEMINI_MODEL}" with a batch of ${SAMPLES.length} reports (1 call)...`);
  try {
    const answers = await classifyBatchWithAi(SAMPLES);
    console.log('\nSUCCESS - the AI is working. It answered:');
    for (const sample of SAMPLES) {
      const result = answers.get(sample.ref);
      console.log(`\n  [${sample.ref}] "${sample.text}"`);
      if (!result) {
        console.log('      (no answer for this report; the keyword rules would classify it)');
        continue;
      }
      console.log(`      Relevant:   ${result.relevant ? 'yes' : 'no'}`);
      console.log(`      Type:       ${result.type}`);
      console.log(`      Severity:   ${result.severity}`);
      console.log(`      Confidence: ${Math.round(result.confidence * 100)}%`);
      console.log(`      Place:      ${result.locality || '(none)'}`);
      console.log(`      Title:      ${result.title}`);
      console.log(`      Reason:     ${result.reason}`);
    }
  } catch (error) {
    console.log('\nFAILED - Gemini returned an error:');
    console.log(`  ${(error as Error).message}`);
    console.log('\nCommon causes: key copied with extra spaces, key restricted to another API,');
    console.log('free-tier limit reached, or the model name in GEMINI_MODEL is not available to your account.');
    process.exitCode = 1;
  }
}

void main();
