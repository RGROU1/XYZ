const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

// Transpila os módulos da cascata v4 (e as dependências) para CommonJS numa pasta temporária.
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-cascade-'));
const sources = { constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', fusion: 'lib/server/cascade/fusion.ts', exclusion: 'lib/server/cascade/exclusion.ts', explain: 'lib/server/cascade/explain.ts', grounding: 'lib/server/cascade/grounding.ts' };
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(__dirname, '..', source), 'utf8').replace(/@\/lib\/(?:shared|server)(?:\/cascade)?\/(\w+)/g, './$1.cjs');
  fs.writeFileSync(path.join(temporary, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const load = (name) => require(path.join(temporary, `${name}.cjs`));
const { reciprocalRankFusion } = load('fusion');
const { findTermSpans, contextWindows, actionFromVerdict, evaluateItemExclusions, hypothesisFor } = load('exclusion');
const { scoreItem, explainEdital, applyJudge } = load('explain');
const { splitIntoSections, childChunks, selectContext, hasEvidence, enforceGrounding, NO_EVIDENCE } = load('grounding');
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const judgeReturning = (verdict) => ({ judge: async () => verdict });

test('RRF soma as fontes e premia quem aparece nas duas', () => {
  const fused = reciprocalRankFusion([{ source: 'vetorial', ids: ['a', 'b', 'c'] }, { source: 'textual', ids: ['c', 'd', 'a'] }]);
  assert.equal(fused[0].id, 'a');
  assert.deepEqual(fused[0].ranks, { vetorial: 1, textual: 3 });
  assert.ok(Math.abs(fused[0].score - (1 / 61 + 1 / 63)) < 1e-12);
  assert.equal(fused.length, 4);
});
test('RRF ignora repetição e respeita peso zero', () => {
  const fused = reciprocalRankFusion([{ source: 'x', ids: ['a', 'a', 'b'] }, { source: 'y', ids: ['b'], weight: 0 }]);
  assert.deepEqual(fused.map((hit) => [hit.id, hit.ranks]), [['a', { x: 1 }], ['b', { x: 2 }]]);
});

test('acha o termo no texto original com acento, caixa, hífen e plural', () => {
  const text = 'Lote 2: REFEIÇÕES-PRONTAS para pacientes';
  const spans = findTermSpans(text, 'refeição pronta');
  assert.equal(spans.length, 1);
  assert.equal(text.slice(spans[0].start, spans[0].end), 'REFEIÇÕES-PRONTAS');
});
test('janela de contexto envolve o termo e junta ocorrências próximas', () => {
  const text = 'Aquisição de equipamento novo com garantia e manutenção preventiva durante 12 meses; manutenção corretiva incluída.';
  const windows = contextWindows(text, 'manutenção', 40);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].hits.length, 2);
  assert.ok(windows[0].text.includes('garantia e manutenção'));
});
test('limiares do NLI: só descarta com entailment forte e só anula com contradiction forte', () => {
  assert.equal(actionFromVerdict({ label: 'entailment', confidence: 0.9 }), 'descartar');
  assert.equal(actionFromVerdict({ label: 'entailment', confidence: 0.6 }), 'revisar');
  assert.equal(actionFromVerdict({ label: 'contradiction', confidence: 0.75 }), 'manter');
  assert.equal(actionFromVerdict({ label: 'neutral', confidence: 0.99 }), 'revisar');
});
test('exclusão absoluta descarta sem chamar o juiz', async () => {
  let calls = 0;
  const result = await evaluateItemExclusions('Merenda escolar para rede municipal', [{ termo: 'merenda escolar', forca: 'absoluta' }], 'Cozinha Hospitalar', { judge: async () => { calls += 1; return { label: 'contradiction', confidence: 1 }; } });
  assert.equal(result.acao, 'descartar');
  assert.equal(result.decisoes[0].decidido_por, 'regra');
  assert.equal(calls, 0);
});
test('exclusão semântica sem juiz nunca descarta: vai para Revisar', async () => {
  const result = await evaluateItemExclusions('Equipamento novo com manutenção inclusa', [{ termo: 'manutenção', forca: 'semantica' }], 'Infusões', null);
  assert.equal(result.acao, 'revisar');
  assert.equal(result.decisoes[0].decidido_por, 'sem_juiz');
});
test('NLI anula a exclusão "manutenção" em compra de equipamento novo', async () => {
  const result = await evaluateItemExclusions('Aquisição de bomba de infusão nova com garantia e manutenção de 24 meses', [{ termo: 'manutenção', forca: 'semantica', descricao: 'contrato de serviço de manutenção de equipamentos existentes' }], 'Infusões', judgeReturning({ label: 'contradiction', confidence: 0.92, rationale: 'É compra de equipamento novo; manutenção é obrigação acessória.' }));
  assert.equal(result.acao, 'manter');
});
test('falha do juiz vira Revisar, nunca descarte', async () => {
  const result = await evaluateItemExclusions('Serviço de manutenção corretiva', [{ termo: 'manutenção', forca: 'semantica' }], 'Infusões', { judge: async () => { throw new Error('timeout'); } });
  assert.equal(result.acao, 'revisar');
});
test('hipótese usa a descrição da exclusão quando existe', () => {
  assert.match(hypothesisFor({ termo: 'veterinário', forca: 'semantica', descricao: 'atendimento veterinário' }, 'Dispensários'), /atendimento veterinário.*Dispensários/);
});

const item = (over) => ({ itemId: '1', descricao: 'item', lexical: 0, anchors: [], contexts: [], generic: [], ...over });
test('score composto usa os pesos dos componentes disponíveis', () => {
  assert.equal(scoreItem(item({ lexical: 0.8, anchors: ['a'] })).nota, 80);
  assert.equal(scoreItem(item({ lexical: 0.8, semantic: 0.6, anchors: ['a'] })).nota, Math.round(100 * (0.55 * 0.8 + 0.45 * 0.6)));
  assert.equal(scoreItem(item({ lexical: 0.8, semantic: 0.6, rerank: 0.9, anchors: ['a'] })).nota, Math.round(100 * (0.4 * 0.8 + 0.25 * 0.6 + 0.35 * 0.9)));
});
test('resgate semântico: sem âncora mas muito parecido vai para Revisar com teto 70', () => {
  const r = scoreItem(item({ lexical: 0, semantic: 0.9, rerank: 0.95 }));
  assert.ok(r.nota <= 70 && r.nota > 25);
  assert.equal(r.revisar, true);
  assert.ok(r.regras.includes('resgate_semantico'));
});
test('só genérico vale 10 e Revisar; sem âncora e sem resgate fica no teto 25', () => {
  assert.equal(scoreItem(item({ generic: ['equipamentos médicos'], semantic: 0.3 })).nota, 10);
  assert.ok(scoreItem(item({ lexical: 0, semantic: 0.7 })).nota <= 25);
});
test('edital guarda-chuva: 1 de 20 itens relevante não é diluído e é sinalizado', () => {
  const items = Array.from({ length: 20 }, (_, i) => item({ itemId: String(i + 1), numero: i + 1, valor: 1000, descricao: `item ${i + 1}` }));
  items[13] = item({ itemId: '14', numero: 14, valor: 50000, descricao: 'carro térmico para distribuição de refeições', lexical: 0.86, semantic: 0.9, anchors: ['carro térmico'] });
  const payload = explainEdital({ id: 'cozinha', nome: 'Cozinha Hospitalar' }, items, { itemsFromPncp: true });
  assert.ok(payload.nota >= 80);
  assert.equal(payload.itens_gatilho[0].numero, 14);
  assert.equal(payload.guarda_chuva.sinalizado, true);
  assert.equal(payload.guarda_chuva.itens_relevantes, 1);
  assert.equal(payload.guarda_chuva.participacao_valor, Math.round((50000 / 69000) * 1000) / 1000);
  assert.equal(payload.confianca, 'alta');
});
test('exclusão descarta o item, mas não o edital que tem outro item bom', async () => {
  const exclusion = await evaluateItemExclusions('Fornecimento de refeições prontas', [{ termo: 'refeições prontas', forca: 'absoluta' }], 'Cozinha Hospitalar');
  const payload = explainEdital({ id: 'cozinha', nome: 'Cozinha' }, [
    item({ itemId: '1', lexical: 0.5, anchors: ['refeição'], exclusao: exclusion }),
    item({ itemId: '2', lexical: 0.8, anchors: ['carro térmico'] }),
  ], { itemsFromPncp: true });
  assert.equal(payload.itens_gatilho[0].item, '2');
  assert.equal(payload.exclusoes[0].acao, 'descartar');
  assert.ok(payload.nota >= 80);
});
test('juiz só move a nota na zona cinzenta', () => {
  assert.equal(applyJudge(50, { relevante: 'sim', confianca: 'alta', justificativa: '' }), 80);
  assert.equal(applyJudge(50, { relevante: 'nao', confianca: 'alta', justificativa: '' }), 20);
  assert.equal(applyJudge(90, { relevante: 'nao', confianca: 'alta', justificativa: '' }), 90);
  assert.equal(applyJudge(10, { relevante: 'sim', confianca: 'alta', justificativa: '' }), 10);
});

const pages = [
  { page: 1, text: 'EDITAL DE PREGÃO\n1. DO OBJETO\nAquisição de dispensários eletrônicos. Quantidade: 12 unidades.\n2. DO PRAZO DE ENTREGA\nO prazo de entrega é de 30 dias.' },
  { page: 2, text: 'CLÁUSULA TERCEIRA - DA GARANTIA\nGarantia mínima de 24 meses on-site.' },
];
test('pai-filho: seções por título e trechos com página', () => {
  const sections = splitIntoSections('edital.pdf', pages);
  assert.deepEqual(sections.map((s) => s.titulo), ['Início do documento', '1. DO OBJETO', '2. DO PRAZO DE ENTREGA', 'CLÁUSULA TERCEIRA - DA GARANTIA']);
  const garantia = sections[3];
  const chunks = childChunks(garantia, pages);
  assert.equal(chunks[0].pagina, 2);
  const chunkMap = new Map(sections.flatMap((s) => childChunks(s, pages)).map((c) => [c.id, c]));
  const selected = selectContext([{ id: chunks[0].id, score: 1, ranks: { textual: 1 } }], chunkMap, new Map(sections.map((s) => [s.id, s])));
  assert.equal(selected.parents[0].titulo, 'CLÁUSULA TERCEIRA - DA GARANTIA');
});
test('abstenção antes do modelo', () => {
  assert.equal(hasEvidence([]), false);
  assert.equal(hasEvidence([{ id: 'a', score: 1, ranks: { vetorial: 3, textual: 5 } }]), true);
  assert.equal(hasEvidence([{ id: 'a', score: 1, ranks: { vetorial: 4 } }]), false);
  assert.equal(hasEvidence([{ id: 'a', score: 1, ranks: { vetorial: 4 } }], 0.2), false);
});
test('abstenção depois do modelo e frase factual sem citação marcada', () => {
  assert.equal(enforceGrounding([{ text: 'O prazo é 30 dias.', citations: [] }]).blocos[0].text, NO_EVIDENCE);
  const g = enforceGrounding([{ text: 'O prazo de entrega é de 30 dias.', citations: [{ documento: 'edital.pdf', pagina: 1, trecho: 'O prazo de entrega é de 30 dias.' }] }, { text: 'A garantia é de 36 meses.', citations: [] }, { text: 'Em resumo:', citations: [] }]);
  assert.equal(g.status, 'parcial');
  assert.equal(g.nao_confirmados, 1);
});
