const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-retrieval-'));
const input = fs.readFileSync(path.join(__dirname, '..', 'lib/server/edital-retrieval.ts'), 'utf8');
fs.writeFileSync(path.join(temporary, 'r.cjs'), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
const r = require(path.join(temporary, 'r.cjs'));
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const filler = (n) => Array.from({ length: n }, (_, i) => `Cláusula genérica ${i} sobre disposições gerais do certame e obrigações administrativas.`).join('\n');
const chunk = (documentId, document, page, index, content) => ({ documentId, document, page, index, content: `${content}\n${filler(30)}` });
const chunks = [
  chunk('e', 'Edital PE 056.pdf', 1, 0, 'PREÂMBULO. Pregão eletrônico 56/2026. Objeto: aquisição de bombas de infusão. Sessão pública em 10/12/2026 às 9h.'),
  chunk('e', 'Edital PE 056.pdf', 8, 1, 'HABILITAÇÃO. Atestado de capacidade técnica e registro do produto na Anvisa.'),
  chunk('t', 'Termo de Referencia.pdf', 3, 0, 'PRAZO DE ENTREGA. Os equipamentos serão entregues em até 30 dias no almoxarifado central.'),
  chunk('t', 'Termo de Referencia.pdf', 5, 1, 'AMOSTRAS. O licitante vencedor apresentará amostra em 5 dias úteis.'),
  chunk('p', 'Parecer Juridico Inicial.pdf', 2, 0, 'Parecer: o prazo de entrega previsto é compatível com a lei.'),
];

test('normaliza acentos e reduz plurais ao mesmo radical', () => {
  assert.equal(r.stem('entregas'), r.stem('entrega'));
  assert.equal(r.stem(r.normalizeText('habilitações')), r.stem('habilitacao'));
});

test('a pergunta sobre prazo de entrega traz o termo de referência antes do parecer', () => {
  const ranked = r.rankChunks(chunks, 'Qual o prazo de entrega?').sort((a, b) => b.score - a.score);
  assert.equal(ranked[0].document, 'Termo de Referencia.pdf');
  assert.equal(ranked[0].page, 3);
});

test('sinônimos: "documentos exigidos" encontra a habilitação', () => {
  const ranked = r.rankChunks(chunks, 'quais documentos são exigidos?').sort((a, b) => b.score - a.score);
  assert.equal(ranked[0].page, 8);
});

test('edital pequeno vai inteiro; edital grande respeita o limite e inclui o preâmbulo', () => {
  assert.equal(r.selectChunks(chunks, 'amostra', 10_000_000).complete, true);
  const limit = chunks[0].content.length * 2 + 10;
  const sel = r.selectChunks(chunks, 'amostra', limit);
  assert.equal(sel.complete, false);
  assert.ok(sel.selected.reduce((s, c) => s + c.content.length, 0) <= limit);
  assert.ok(sel.selected.some((c) => c.page === 1), 'preâmbulo do edital');
  assert.ok(sel.selected.some((c) => c.page === 5), 'trecho da amostra');
});

test('pergunta aberta usa os assuntos do resumo', () => {
  const sel = r.selectChunks(chunks, 'vale a pena?', chunks[0].content.length * 3 + 10);
  assert.ok(sel.selected.length >= 2);
});

test('blocos curtos para citação precisa', () => {
  const blocks = r.splitIntoBlocks(filler(40));
  assert.ok(blocks.length > 5);
  assert.ok(blocks.every((b) => b.length <= 900));
});

test('custo estimado por modelo', () => {
  assert.equal(r.estimateCostUsd('claude-opus-5-5', { input_tokens: 1_000_000, output_tokens: 0 }), 4);
  assert.equal(r.estimateCostUsd('claude-sonnet-5-5', { input_tokens: 20_000, output_tokens: 2_000 }), 0.06);
});

const evInput = fs.readFileSync(path.join(__dirname, '..', 'lib/shared/evidence-display.ts'), 'utf8');
fs.writeFileSync(path.join(temporary, 'ev.cjs'), ts.transpileModule(evInput, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
const ev = require(path.join(temporary, 'ev.cjs'));
const header = 'Rua das Flores 10, Centro.\nCidade - MG - CEP 35000-000\nTelefone: 33 3333-3333\n';

test('evidências sem cabeçalho repetido e sem duplicatas', () => {
  const out = ev.cleanEvidence([
    { fonte: 'objeto da contratação no PNCP', termo: 'NUTRIÇÃO PARENTERAL', trecho: 'Aquisição de nutrição parenteral pronta para uso do Hospital Municipal' },
    { fonte: 'Edital', termo: 'NUTRIÇÃO PARENTERAL', pagina: 1, trecho: `${header}Página 1 de 52\nOBJETO\nAquisição de nutrição parenteral pronta para uso do Hospital Municipal` },
    { fonte: 'Edital', termo: 'NUTRIÇÃO PARENTERAL', pagina: 2, trecho: `${header}Página 2 de 52\nPreâmbulo do pregão sem o termo` },
    { fonte: 'Edital', termo: 'NUTRIÇÃO PARENTERAL', pagina: 21, trecho: `${header}Página 21 de 52\nNUTRIÇÃO PARENTERAL PERIFÉRICA em bolsa de tripla câmara de 1500 ml` },
  ]);
  assert.equal(out.length, 2);
  assert.ok(out.every((e) => !/Telefone|Página \d+ de/.test(e.text)));
  assert.equal(out[1].page, 21);
});
