import { Dialect, LocalLinter, type Lint } from 'harper.js';
import { slimBinary } from 'harper.js/slimBinary';
import {
  ACPH_DOMAIN_TERMS,
  applyDeterministicCleanup,
  shouldSkipHarperLint,
} from '../utils/quickCorrection';

let linterPromise: Promise<{ linter: LocalLinter; initMs: number }> | null = null;
let initialized = false;

async function getLinter(): Promise<{ linter: LocalLinter; initMs: number; wasCached: boolean }> {
  if (initialized && linterPromise) {
    const { linter } = await linterPromise;
    return { linter, initMs: 0, wasCached: true };
  }
  if (!linterPromise) {
    linterPromise = (async () => {
      const start = performance.now();
      const linter = new LocalLinter({
        binary: slimBinary,
        dialect: Dialect.Indian,
      });
      await linter.setup();
      await linter.importWords([...ACPH_DOMAIN_TERMS]);
      const initMs = Math.round(performance.now() - start);
      initialized = true;
      self.postMessage({ type: 'ready', initMs });
      return { linter, initMs };
    })();
  }
  const { linter, initMs } = await linterPromise;
  return { linter, initMs, wasCached: false };
}

// Conservative lint kinds safe for automatic one-click clinical grammar correction
const AUTO_APPLY_KINDS = new Set([
  'Spelling',
  'Typo',
  'Capitalization',
  'Punctuation',
  'Formatting',
  'Repetition',
  'Agreement',
  'Grammar',
  'BoundaryError',
]);

async function correctText(rawText: string) {
  const { linter, initMs, wasCached } = await getLinter();
  const lintStart = performance.now();
  let current = applyDeterministicCleanup(rawText);
  let fixesApplied = current !== rawText.trim() ? 1 : 0;

  // At most 3 passes to handle cascading fixes without ever looping
  for (let pass = 0; pass < 3; pass++) {
    const lints: Lint[] = await linter.lint(current, { language: 'plaintext', dedup: true });
    if (!lints.length) break;

    const sorted = [...lints].sort((a, b) => b.span().start - a.span().start);
    let passChanged = false;
    let lastAppliedStart = Number.POSITIVE_INFINITY;

    for (const lint of sorted) {
      try {
        const span = lint.span();
        if (span.end > lastAppliedStart) continue;
        const kind = lint.lint_kind();
        if (!AUTO_APPLY_KINDS.has(kind)) continue;
        const problemText = lint.get_problem_text();
        if (shouldSkipHarperLint(kind, problemText)) continue;
        const suggestions = lint.suggestions();
        if (!suggestions.length) continue;

        const next = await linter.applySuggestion(current, lint, suggestions[0]);
        if (next !== current) {
          current = next;
          lastAppliedStart = span.start;
          fixesApplied += 1;
          passChanged = true;
        }
      } finally {
        try { lint.free?.(); } catch { /* ignore */ }
      }
    }

    if (!passChanged) break;
  }

  const finalText = applyDeterministicCleanup(current);
  const lintMs = Math.round(performance.now() - lintStart);
  return { text: finalText, fixesApplied, initMs, lintMs, wasCached };
}

self.addEventListener('message', async (event: MessageEvent) => {
  const msg = event.data;
  if (!msg) return;
  try {
    if (msg.type === 'warmup') {
      await getLinter();
      return;
    }
    if (msg.type === 'correct') {
      const result = await correctText(String(msg.text ?? ''));
      self.postMessage({ type: 'result', requestId: msg.requestId, ...result });
    }
  } catch (err) {
    if (msg.requestId) {
      self.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
});
