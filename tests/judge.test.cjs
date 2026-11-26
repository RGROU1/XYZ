const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

delete process.env.RADAR_PESOS;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-judge-'));
const sources = {
  constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', score: 'lib/server/neuro/score.ts',
  embeddings: 'lib/server/neuro/embeddings.ts', 'segment-profiles': 'lib/server/neuro/segment-profiles.ts', semantic: 'lib/server/neuro/semantic.ts',
  judge: 'lib/server/neuro/judge.ts',
};
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(__dirname, '..', source), 'utf8')
    .replace(/@\/lib\/(?:shared|server)(?:\/neuro)?\/([\w-]+)/g, './$1.cjs')
    .replace('import Anthropic from "@anthropic-ai/sdk";', 'const Anthropic: any = class {};');
  fs.writeFileSync(path.join(temporary, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const judge = require(path.join(temporary, 'judge.cjs'));
const { evaluateEdital } = require(path.join(temporary, 'score.cjs'));
const { SEGMENT_PROFILES } = require(path.join(temporary, 'segment-profiles.cjs'));
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const SEGMENTS = Object.keys(SEGMENT_PROFILES).sort();

test('catálogo cobre os 7 segmentos e entra no prompt antes dos perfis completos', () => {
  assert.deepEqual(Object.keys(judge.CATALOGO).sort(), SEGMENTS);
  const prompt = judge.judgeSystemPrompt(SEGMENT_PROFILES);
  assert.ok(prompt.indexOf('CATÁLOGO DA SISNACMED') < prompt.indexOf('PERFIS COMPLETOS'));
  for (const profile of Object.values(SEGMENT_PROFILES)) assert.ok(prompt.includes(profile.positivos[0]));
  assert.equal(prompt, judge.judgeSystemPrompt(SEGMENT_PROFILES), 'estável para o cache de prompt');
});

test('parseJudge: compra 0,90, talvez 0,65, não zera; ids e segmentos desconhecidos caem fora', () => {
  const raw = { resultados: [
    { id: 'a', segmento: 'enfermagem', veredito: 'compra', produto: 'Venoscópio', motivo: 'item 3' },
    { id: 'b', segmento: 'cozinha', veredito: 'talvez', produto: 'Carro térmico', motivo: 'setor de nutrição' },
    { id: 'c', segmento: 'rss', veredito: 'nao', produto: '', motivo: 'coleta terceirizada' },
    { id: 'd', segmento: 'inventado', veredito: 'compra', produto: 'x', motivo: '' },
    { id: 'zz', segmento: 'rss', veredito: 'compra', produto: 'x', motivo: '' },
  ] };
  const out = judge.parseJudge(raw, new Set(['a', 'b', 'c', 'd']), SEGMENTS, 'claude-fable-5-2');
  assert.deepEqual(out.get('a').aderencia, { enfermagem: 0.9 });
  assert.equal(out.get('a').juiz.produto, 'Venoscópio');
  assert.deepEqual(out.get('b').aderencia, { cozinha: 0.65 });
  assert.deepEqual(out.get('c').aderencia, {});
  assert.equal(out.get('c').juiz.veredito, 'nao');
  assert.equal(out.get('d').juiz.veredito, 'nao', 'segmento fora da lista vira não');
  assert.ok(!out.has('zz'));
});

const TERMS = [
  { termo: 'NUTRIÇÃO PARENTERAL', tipo: 'ancora', peso: 1, grupo_vocabulario_id: 'infusoes' },
  { termo: 'VENOSCÓPIO', tipo: 'ancora', peso: 1, grupo_vocabulario_id: 'enfermagem' },
  { termo: 'RESÍDUOS DE SERVIÇOS DE SAÚDE', tipo: 'contexto', peso: 1, grupo_vocabulario_id: 'rss' },
];
const evaluate = (text, verdict) => judge.applyJudge(evaluateEdital([{ id: 'objeto', texto: text, similaridade: verdict.aderencia }], TERMS, SEGMENTS), verdict);

test('juiz "nao" descarta mesmo com âncora literal (compra da própria nutrição parenteral)', () => {
  const verdict = { aderencia: {}, motivo: '', juiz: { modelo: 'm', veredito: 'nao', segmento: 'infusoes', produto: '' } };
  const [best] = evaluate('Aquisição de nutrição parenteral completa pronta para uso', verdict);
  assert.equal(best.decisao, 'descartar');
});

test('sem julgamento do juiz nada entra, mesmo com aderência alta da peneira', () => {
  const [best] = evaluate('Coleta e tratamento de resíduos de serviços de saúde', { aderencia: { rss: 0.9 }, motivo: '' });
  assert.equal(best.decisao, 'descartar');
});

test('juiz "compra" vira relevante no segmento apontado; outro segmento não entra por palavra solta', () => {
  const verdict = { aderencia: { enfermagem: 0.9 }, motivo: '', juiz: { modelo: 'm', veredito: 'compra', segmento: 'enfermagem', produto: 'Venoscópio' } };
  const list = evaluate('Equipamentos hospitalares. Item 3: venoscópio portátil. Item 9: nutrição parenteral', verdict);
  assert.equal(list[0].grupo_vocabulario_id, 'enfermagem');
  assert.equal(list[0].decisao, 'relevante');
  assert.ok(list[0].score_final >= 50);
  assert.equal(list.find((entry) => entry.grupo_vocabulario_id === 'infusoes').decisao, 'descartar');
});

test('juiz "talvez" vira revisar com nota acima do corte de 50', () => {
  const verdict = { aderencia: { cozinha: 0.65 }, motivo: '', juiz: { modelo: 'm', veredito: 'talvez', segmento: 'cozinha', produto: 'Carro térmico' } };
  const [best] = evaluate('Equipamentos para o serviço de nutrição e dietética do hospital', verdict);
  assert.equal(best.decisao, 'revisar');
  assert.ok(best.score_final >= 50);
});
