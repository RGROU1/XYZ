const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

process.env.RADAR_PESOS = 'pdf';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-neuro-'));
const sources = { constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', score: 'lib/server/neuro/score.ts' };
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(__dirname, '..', source), 'utf8').replace(/@\/lib\/(?:shared|server)(?:\/neuro)?\/([\w-]+)/g, './$1.cjs');
  fs.writeFileSync(path.join(temporary, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
}
const { evaluateItem, evaluateEdital, worthStoring, cosine } = require(path.join(temporary, 'score.cjs'));
test.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

const t = (termo, tipo, peso = 1, grupo = 'cozinha') => ({ termo, tipo, peso, grupo_vocabulario_id: grupo });
const terms = [t('carro térmico', 'ancora'), t('distribuição de dietas', 'contexto', 0.7), t('refeições prontas', 'exclusao')];
const item = (texto, sim) => ({ id: texto.slice(0, 8), texto, similaridade: sim == null ? null : { cozinha: sim } });

test('fórmula do PDF: semântico 55 + âncora 15 + contexto 7×peso', () => {
  const r = evaluateItem(item('Aquisição de carro térmico para distribuição de dietas', 0.8), terms, 'cozinha');
  assert.equal(r.score_semantico, 44);
  assert.equal(r.score_ancora, 15);
  assert.equal(r.score_contexto, 4.9);
  assert.equal(r.score_final, 64);
  assert.equal(r.decisao, 'revisar');
});
test('relevante exige nota >= 65 e (âncora ou similaridade >= 0,72)', () => {
  const r = evaluateItem(item('Carro térmico e carro térmico distribuição de dietas', 0.85), terms, 'cozinha');
  assert.equal(r.score_final, 67);
  assert.equal(r.decisao, 'relevante');
  const semantic = evaluateItem(item('Carrinho fechado para levar comida aos leitos', 1), terms, 'cozinha');
  assert.equal(semantic.score_final, 55);
  assert.equal(semantic.decisao, 'revisar');
});
test('exclusão com âncora multiplica por 0,65 e vai para revisar; sem âncora, 0,20 e descartar', () => {
  const withAnchor = evaluateItem(item('Carro térmico e fornecimento de refeições prontas', 0.8), terms, 'cozinha');
  assert.equal(withAnchor.score_final, Math.round((44 + 15) * 0.65));
  assert.equal(withAnchor.decisao, 'revisar');
  const without = evaluateItem(item('Fornecimento de refeições prontas', 0.8), terms, 'cozinha');
  assert.equal(without.score_final, Math.round(44 * 0.2));
  assert.equal(without.decisao, 'descartar');
});
test('edital multi-item fica com o melhor item e não é diluído', () => {
  const items = [item('Papel A4', 0.1), item('Cadeira de escritório', 0.05), item('Carro térmico hospitalar quente e frio', 0.9)];
  const [best] = evaluateEdital(items, terms, ['cozinha']);
  assert.equal(best.melhor_item_id, 'Carro té');
  assert.equal(best.itens_avaliados, 3);
  assert.equal(best.decisao, 'relevante');
  assert.equal(worthStoring([best]), true);
});
test('cosseno', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([1], [1, 2]), 0);
});
