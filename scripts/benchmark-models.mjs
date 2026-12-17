import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { env, pipeline } from '@huggingface/transformers';

env.allowRemoteModels = true;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.cacheDir = join(tmpdir(), 'acph-model-benchmark-cache');

const ASR_CASES = [
  "The patient's name is Julian.",
  'The patient is male.',
  'The patient is female.',
  'She is sixteen years old.',
  'The patient has diarrhea.',
  'The patient has been experiencing diarrhea for five days.',
  'The patient has abdominal discomfort and occasional nausea.',
  'The patient has severe lower back pain for three months.',
  'The patient experiences difficulty bending forward.',
  'The patient reports improved sleep and reduced discomfort.',
];

function tokenize(text) {
  return text.toLowerCase().replace(/\bdiarrhoea\b/g, 'diarrhea').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function wer(expected, actual) {
  const ref = tokenize(expected);
  const hyp = tokenize(actual);
  const dp = Array.from({ length: ref.length + 1 }, () => new Array(hyp.length + 1).fill(0));
  for (let i = 0; i <= ref.length; i++) dp[i][0] = i;
  for (let j = 0; j <= hyp.length; j++) dp[0][j] = j;
  for (let i = 1; i <= ref.length; i++) {
    for (let j = 1; j <= hyp.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1));
    }
  }
  return dp[ref.length][hyp.length] / Math.max(1, ref.length);
}

function readWavFloat32(filePath) {
  const buf = readFileSync(filePath);
  // Find 'data' chunk
  let offset = 12;
  while (offset + 8 < buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === 'data') {
      const count = Math.floor(size / 2);
      const out = new Float32Array(count);
      for (let i = 0; i < count; i++) out[i] = buf.readInt16LE(offset + 8 + i * 2) / 32768;
      return out;
    }
    offset += 8 + size;
  }
  throw new Error('No data chunk in WAV');
}

async function benchmarkAsr() {
  const audioDir = join(tmpdir(), 'acph-bench-audio');
  const clips = ASR_CASES.map((_, i) => readWavFloat32(join(audioDir, `case_${i + 1}.wav`)));
  const candidates = [
    { id: 'onnx-community/moonshine-base-ONNX', dtype: { encoder_model: 'quantized', decoder_model_merged: 'quantized' }, englishOnly: true },
    { id: 'onnx-community/whisper-base', dtype: { encoder_model: 'q8', decoder_model_merged: 'quantized' }, englishOnly: false },
    { id: 'onnx-community/distil-small.en', dtype: { encoder_model: 'q8', decoder_model_merged: 'quantized' }, englishOnly: true },
  ];

  const results = [];
  for (const cand of candidates) {
    console.log(`\n--- Benchmarking ASR: ${cand.id} ---`);
    try {
      const tLoad0 = performance.now();
      const pipe = await pipeline('automatic-speech-recognition', cand.id, { device: 'cpu', dtype: cand.dtype });
      const loadMs = Math.round(performance.now() - tLoad0);
      let totalWer = 0;
      let totalInferMs = 0;
      let exactCount = 0;
      const outputs = [];
      for (let i = 0; i < clips.length; i++) {
        const t0 = performance.now();
        const opts = cand.englishOnly ? {} : { language: 'english', task: 'transcribe' };
        const res = await pipe(clips[i], { ...opts, return_timestamps: false });
        const ms = Math.round(performance.now() - t0);
        const text = (Array.isArray(res) ? res.map((r) => r.text).join(' ') : res.text || '').trim();
        const w = wer(ASR_CASES[i], text);
        totalWer += w;
        totalInferMs += ms;
        if (w === 0) exactCount += 1;
        outputs.push({ case: i + 1, expected: ASR_CASES[i], actual: text, wer: Number(w.toFixed(3)), ms });
      }
      await pipe.dispose?.();
      const summary = {
        model: cand.id,
        loadMs,
        avgInferMs: Math.round(totalInferMs / clips.length),
        avgWer: Number((totalWer / clips.length).toFixed(3)),
        exactMatches: `${exactCount}/${clips.length}`,
        outputs,
      };
      results.push(summary);
      console.log(JSON.stringify({ model: summary.model, loadMs, avgInferMs: summary.avgInferMs, avgWer: summary.avgWer, exactMatches: summary.exactMatches }));
      for (const o of outputs) if (o.wer > 0) console.log(`  [Case ${o.case}] WER=${o.wer} | exp="${o.expected}" | got="${o.actual}"`);
    } catch (err) {
      console.log(`FAILED ${cand.id}:`, err instanceof Error ? err.message : String(err));
      results.push({ model: cand.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

const LLM_TASKS = [
  {
    name: 'multi_symptom_extraction',
    prompt: 'Extract ACPH facts as JSON only: {"intent":"update_fields","assistant_message":"short reply","field_updates":[{"field_id":"allowed path","value":"string","requires_confirmation":false}],"next_action":"ask_next_question","needs_clarification":false}. Allowed: ["patientSection.medicalConditionDiagnosis","patientSection.symptom1","patientSection.symptom2","patientSection.symptom3"]. User: The patient has frequent headaches, occasional dizziness and difficulty sleeping for about two months.',
    check: (parsed) => Array.isArray(parsed.field_updates) && parsed.field_updates.length >= 2,
  },
  {
    name: 'correction_handling',
    prompt: 'Extract ACPH facts as JSON only: {"intent":"correct_field","assistant_message":"short reply","field_updates":[{"field_id":"allowed path","value":"string","requires_confirmation":false}],"next_action":"resume_interrupted","needs_clarification":false}. Allowed: ["patientSection.patientName","patientSection.age","patientSection.symptom1"]. Current: patientSection.symptom1. User: Actually, the patient\'s name should be Julian, not Joel.',
    check: (parsed) => Array.isArray(parsed.field_updates) && parsed.field_updates.some((u) => u.field_id === 'patientSection.patientName' && /julian/i.test(String(u.value))),
  },
  {
    name: 'concise_summarization',
    prompt: 'Extract ACPH facts as JSON only: {"intent":"update_fields","assistant_message":"short reply","field_updates":[{"field_id":"patientSection.medicalConditionDiagnosis","value":"concise summary preserving duration and qualifiers","requires_confirmation":true}],"next_action":"ask_next_question","needs_clarification":false}. Allowed: ["patientSection.medicalConditionDiagnosis"]. User: The patient has been experiencing severe lower back pain for around three months. Bending forward makes it worse, and there is also difficulty when walking for long distances.',
    check: (parsed) => Array.isArray(parsed.field_updates) && parsed.field_updates.some((u) => /back pain/i.test(String(u.value)) && /three|3/i.test(String(u.value))),
  },
];

async function benchmarkLlm() {
  const candidates = [
    { id: 'onnx-community/Qwen3-0.6B-ONNX-OPT', dtype: 'q4', noThink: true },
    { id: 'onnx-community/Qwen2.5-0.5B-Instruct', dtype: 'q4', noThink: false },
  ];

  for (const cand of candidates) {
    console.log(`\n--- Benchmarking LLM: ${cand.id} (${cand.dtype}) ---`);
    try {
      const tLoad0 = performance.now();
      const pipe = await pipeline('text-generation', cand.id, { device: 'cpu', dtype: cand.dtype });
      const loadMs = Math.round(performance.now() - tLoad0);
      let passed = 0;
      let totalMs = 0;
      for (const task of LLM_TASKS) {
        const t0 = performance.now();
        const res = await pipe(
          [{ role: 'user', content: cand.noThink ? `${task.prompt}\n/no_think` : task.prompt }],
          { max_new_tokens: 180, do_sample: false },
        );
        const ms = Math.round(performance.now() - t0);
        totalMs += ms;
        const raw = res[0]?.generated_text?.at(-1)?.content ?? '';
        let ok = false;
        let parsed = null;
        try {
          const s = raw.indexOf('{');
          const e = raw.lastIndexOf('}');
          if (s >= 0 && e > s) {
            parsed = JSON.parse(raw.slice(s, e + 1));
            ok = task.check(parsed);
          }
        } catch { /* invalid json */ }
        if (ok) passed += 1;
        console.log(`  [${task.name}] pass=${ok} ms=${ms} out=${raw.replace(/\s+/g, ' ').slice(0, 180)}`);
      }
      await pipe.dispose?.();
      console.log(JSON.stringify({ model: cand.id, loadMs, avgInferMs: Math.round(totalMs / LLM_TASKS.length), passed: `${passed}/${LLM_TASKS.length}` }));
    } catch (err) {
      console.log(`FAILED ${cand.id}:`, err instanceof Error ? err.message : String(err));
    }
  }
}

const mode = process.argv[2] || '--all';
if (mode === '--asr' || mode === '--all') await benchmarkAsr();
if (mode === '--llm' || mode === '--all') await benchmarkLlm();
