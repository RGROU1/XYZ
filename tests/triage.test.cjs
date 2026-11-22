const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

// Transpila a triagem por contexto e as dependências para CommonJS numa pasta temporária.
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-triage-'));
const sources = { constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', 'segment-context': 'lib/server/cascade/segment-context.ts', 'context-triage': 'lib/server/cascade/context-triage.ts' };
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(__dirname, '..', source), 'utf8').replace(/@\/lib\/(?:shared|server)(?:\/cascade)?\/([\w-]+)/g, './$1.cjs');
  fs.writeFileSync(path.join(temporary, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const load = (name) => require(path.join(temporary, `${name}.cjs`));
const { passesHealthGate, parseVerdicts, triageScore, mergeTriage, triageRecordOf, triageStateOf } = load('context-triage');
const { scoreBySegment } = load('scoring');
const { SEGMENT_CONTEXT } = load('segment-context');
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const segments = ['cozinha', 'infusoes', 'rss'].map((id) => ({ id, nome: id, grupo_vocabulario_id: id }));
const terms = [
  { termo: 'CARRO TÉRMICO HOSPITALAR', peso: 1, grupo_vocabulario_id: 'cozinha', ativo: true, tipo: 'ancora' },
  { termo: 'MARMITEX', peso: 1, grupo_vocabulario_id: 'cozinha', ativo: true, tipo: 'exclusao', forca_exclusao: 'absoluta' },
];
const record = (decisao, confianca, segmento = 'cozinha') => ({ status: 'feita', modelo: 'x', segmento, decisao, confianca, motivo: 'm', em: 'agora' });

test('base de contexto traz os sete segmentos', () => {
  for (const id of ['cozinha', 'dispensarios', 'enfermagem', 'infusoes', 'unitarizadora', 'insumos', 'rss']) assert.ok(SEGMENT_CONTEXT.includes(`(\`${id}\`)`), id);
});

test('filtro de saúde deixa passar o ramo e corta obra e combustível', () => {
  assert.ok(passesHealthGate('Aquisição de carrinhos para transporte de dietas do Hospital Regional'));
  assert.ok(passesHealthGate('Registro de preços de EQUIPOS para bomba de infusão'));
  assert.ok(passesHealthGate('Contratação de empresa para coleta de resíduos de serviços de saúde'));
  assert.equal(passesHealthGate('Pavimentação asfáltica e medição de obras na Rua 7'), false);
  assert.equal(passesHealthGate('Aquisição de óleo diesel S10 para a frota municipal'), false);
});

test('valida a saída do modelo e ignora id ou segmento desconhecido', () => {
  const raw = { resultados: [
    { id: 'a', segmento: 'cozinha', decisao: 'relevante', confianca: 1.4, motivo: 'carro de dietas' },
    { id: 'zz', segmento: 'cozinha', decisao: 'relevante', confianca: 0.9, motivo: '' },
    { id: 'b', segmento: 'padaria', decisao: 'talvez', confianca: 0.5, motivo: '' },
    { id: 'c', segmento: 'rss', decisao: 'sim', confianca: 0.9, motivo: '' },
  ] };
  const verdicts = parseVerdicts(raw, new Set(['a', 'b', 'c']));
  assert.deepEqual(verdicts.map((v) => [v.id, v.segmento, v.decisao, v.confianca]), [['a', 'cozinha', 'relevante', 1], ['b', null, 'talvez', 0.5]]);
  assert.deepEqual(parseVerdicts(null, new Set(['a'])), []);
});

test('nota da triagem nunca passa de Revisar', () => {
  assert.equal(triageScore(record('relevante', 0.9)), 35);
  assert.equal(triageScore(record('relevante', 0.5)), 15);
  assert.equal(triageScore(record('talvez', 0.9)), 15);
  assert.equal(triageScore(record('irrelevante', 0.99)), 0);
});

test('triagem levanta edital sem termo literal e vai para Revisar', () => {
  const scores = scoreBySegment('Aquisição de carrinhos para transporte de dietas', terms, segments);
  assert.ok(scores.every((s) => s.score === 0 && !s.review));
  const merged = mergeTriage(scores, record('relevante', 0.85));
  assert.equal(merged[0].segmentId, 'cozinha');
  assert.equal(merged[0].score, 35);
  assert.equal(merged[0].band, 'revisar');
  assert.equal(merged[0].review, true);
  assert.equal(merged[0].reasons[0], 'triagem_ia_contexto');
});

test('triagem não mexe no que as regras já pontuaram nem reabre exclusão absoluta', () => {
  const ruled = scoreBySegment('Aquisição de carro térmico hospitalar', terms, segments);
  assert.equal(mergeTriage(ruled, record('relevante', 0.9, 'rss')), ruled);
  const excluded = scoreBySegment('Fornecimento de marmitex', terms, segments);
  assert.equal(mergeTriage(excluded, record('relevante', 0.9))[0].score, 0);
  assert.equal(mergeTriage(scoreBySegment('dietas', terms, segments), null)[0].score, 0);
});

test('lê o estado da triagem guardado no analise_json', () => {
  assert.equal(triageRecordOf({ triagem_ia: { status: 'pendente' } }), null);
  assert.deepEqual(triageStateOf({ triagem_ia: { status: 'pendente' } }), { status: 'pendente' });
  assert.equal(triageRecordOf({ triagem_ia: record('talvez', 0.4) }).decisao, 'talvez');
  assert.equal(triageStateOf(null), null);
});
