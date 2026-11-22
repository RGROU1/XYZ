const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

delete process.env.RADAR_PESOS;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-semantic-'));
const sources = {
  constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', score: 'lib/server/neuro/score.ts',
  embeddings: 'lib/server/neuro/embeddings.ts', 'segment-profiles': 'lib/server/neuro/segment-profiles.ts', semantic: 'lib/server/neuro/semantic.ts',
};
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(__dirname, '..', source), 'utf8').replace(/@\/lib\/(?:shared|server)(?:\/neuro)?\/([\w-]+)/g, './$1.cjs');
  fs.writeFileSync(path.join(temporary, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const semantic = require(path.join(temporary, 'semantic.cjs'));
const { evaluateEdital } = require(path.join(temporary, 'score.cjs'));
const { SEGMENT_PROFILES } = require(path.join(temporary, 'segment-profiles.cjs'));
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

test('perfis cobrem os 7 segmentos, com positivos e armadilhas', () => {
  assert.deepEqual(Object.keys(SEGMENT_PROFILES).sort(), ['cozinha', 'dispensarios', 'enfermagem', 'infusoes', 'insumos', 'rss', 'unitarizadora']);
  for (const profile of Object.values(SEGMENT_PROFILES)) { assert.ok(profile.positivos.length >= 30); assert.ok(profile.negativos.length >= 3); }
});

test('buildProfiles junta termos do banco sem repetir e manda exclusão para armadilhas', () => {
  const base = { cozinha: { positivos: ['CARRO TÉRMICO HOSPITALAR: carrinho fechado'], negativos: [] } };
  const out = semantic.buildProfiles([
    { termo: 'Carro térmico hospitalar', tipo: 'ancora', grupo_vocabulario_id: 'cozinha', observacao: 'outra' },
    { termo: 'Cuba gastronômica', tipo: 'ancora', grupo_vocabulario_id: 'cozinha', texto_embedding: 'Recipiente inox' },
    { termo: 'Refeição pronta', tipo: 'exclusao', grupo_vocabulario_id: 'cozinha', observacao: null },
  ], base);
  assert.deepEqual(out.cozinha.positivos, ['CARRO TÉRMICO HOSPITALAR: carrinho fechado', 'Cuba gastronômica: Recipiente inox']);
  assert.deepEqual(out.cozinha.negativos, ['Refeição pronta']);
  assert.equal(base.cozinha.positivos.length, 1, 'não altera a base');
});

test('prompt do Claude traz todos os contextos e é estável', () => {
  const profiles = semantic.buildProfiles([]);
  const prompt = semantic.semanticSystemPrompt(profiles);
  for (const profile of Object.values(profiles)) for (const line of [...profile.positivos, ...profile.negativos]) assert.ok(prompt.includes(line));
  assert.equal(prompt, semantic.semanticSystemPrompt(semantic.buildProfiles([])));
});

test('parseSemantic descarta id desconhecido, segmento inválido e limita 0..1', () => {
  const raw = { resultados: [
    { id: 'a', segmentos: [{ segmento: 'cozinha', aderencia: 0.9 }, { segmento: 'xpto', aderencia: 1 }, { segmento: 'rss', aderencia: 7 }], motivo: 'carro térmico' },
    { id: 'z', segmentos: [{ segmento: 'cozinha', aderencia: 1 }], motivo: '' },
  ] };
  const out = semantic.parseSemantic(raw, new Set(['a']), ['cozinha', 'rss']);
  assert.equal(out.size, 1);
  assert.deepEqual(out.get('a').aderencia, { cozinha: 0.9, rss: 1 });
});

test('calibração do cosseno', () => {
  assert.equal(semantic.calibrate(0.3, 0.3, 0.75), 0);
  assert.equal(semantic.calibrate(0.75, 0.3, 0.75), 1);
  assert.ok(Math.abs(semantic.calibrate(0.525, 0.3, 0.75) - 0.5) < 1e-9);
});

test('semântico primeiro: contexto sozinho entra a partir de 0,63; palavra solta sem contexto não entra', () => {
  const terms = [{ termo: 'carro térmico', tipo: 'ancora', peso: 1, grupo_vocabulario_id: 'cozinha' }];
  const only = (sim, texto = 'Carrinho fechado para levar refeições aos leitos') => evaluateEdital([{ id: 'objeto', texto, similaridade: { cozinha: sim } }], terms, ['cozinha'])[0];
  assert.equal(only(0.63).score_final, 50);
  assert.equal(only(0.63).decisao, 'revisar');
  assert.ok(only(0.6).score_final < 50);
  assert.equal(only(0.85).decisao, 'relevante');
  const literal = only(0.1, 'Carro térmico para obra');
  assert.ok(literal.score_final < 50, 'âncora sem sentido de segmento fica abaixo do corte');
});

test('sem provedor, motor neuro desligado', () => {
  const saved = { ...process.env };
  delete process.env.ANTHROPIC_API_KEY; delete process.env.VOYAGE_API_KEY; delete process.env.OPENAI_API_KEY;
  assert.equal(semantic.neuroEnabled(), false);
  process.env.ANTHROPIC_API_KEY = 'x';
  assert.equal(semantic.semanticProvider(), 'claude');
  process.env.RADAR_MOTOR = 'regras';
  assert.equal(semantic.neuroEnabled(), false);
  process.env = saved;
});
