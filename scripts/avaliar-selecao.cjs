/**
 * Mede a taxa de acerto do juiz da seleção contra o conjunto de referência (tests/fixtures/selecao-referencia-*.json).
 * Uso (precisa de ANTHROPIC_API_KEY; consome tokens, cerca de US$ 0,50 a 1,50 com o Claude Fable 5.2):
 *   ANTHROPIC_API_KEY=... node scripts/avaliar-selecao.cjs [arquivo.json]
 * Variáveis opcionais: RADAR_JUIZ_MODELO, RADAR_JUIZ_ESFORCO (mesmas da coleta).
 * Saída: tabela por edital, precisão (o que entrou é do ramo?) e cobertura (o que é do ramo entrou?), tokens e custo.
 */
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const work = fs.mkdtempSync(path.join(root, '.avaliacao-'));
const sources = {
  constants: 'lib/shared/constants.ts', scoring: 'lib/server/scoring.ts', score: 'lib/server/neuro/score.ts',
  embeddings: 'lib/server/neuro/embeddings.ts', 'segment-profiles': 'lib/server/neuro/segment-profiles.ts', semantic: 'lib/server/neuro/semantic.ts',
  judge: 'lib/server/neuro/judge.ts',
};
for (const [name, source] of Object.entries(sources)) {
  const input = fs.readFileSync(path.join(root, source), 'utf8').replace(/@\/lib\/(?:shared|server)(?:\/neuro)?\/([\w-]+)/g, './$1.cjs');
  fs.writeFileSync(path.join(work, `${name}.cjs`), ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText);
}
const { judgeEditais, JUDGE_MODEL } = require(path.join(work, 'judge.cjs'));
const { buildProfiles, fetchPncpItems, textWithItems } = require(path.join(work, 'semantic.cjs'));

/** US$ por milhão de tokens (entrada, leitura de cache, escrita de cache, saída), tabela de 11/2026. */
const PRICES = { 'claude-fable-5-2': [8, 0.2, 10, 40], 'claude-opus-5-5': [4, 0.2, 5, 20], 'claude-sonnet-5-5': [2, 0.1, 2.5, 10], 'claude-haiku-5-5': [0.1, 0.01, 0.125, 0.5] };

(async () => {
  try {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Defina ANTHROPIC_API_KEY.');
    const file = process.argv[2] || fs.readdirSync(path.join(root, 'tests/fixtures')).filter((name) => name.startsWith('selecao-referencia')).sort().map((name) => path.join(root, 'tests/fixtures', name)).pop();
    const { editais } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const items = [];
    for (const entry of editais) {
      let text = entry.objeto;
      if (entry.precisa_itens) {
        const match = /^(\d{14})-\d+-(\d+)\/(\d{4})$/.exec(entry.id);
        const list = match ? await fetchPncpItems(match[1], Number(match[3]), Number(match[2])) : [];
        if (!list.length) console.warn(`Aviso: itens de ${entry.id} não vieram do PNCP; o juiz lê só o objeto.`);
        text = textWithItems(text, list);
      }
      items.push({ id: entry.id, text });
    }
    const started = Date.now();
    const result = await judgeEditais(items, buildProfiles([]), 15 * 60 * 1000);
    const rows = editais.map((entry) => {
      const verdict = result.verdicts.get(entry.id);
      const judged = verdict?.juiz?.veredito ?? 'sem resposta';
      return { id: entry.id, rotulo: entry.rotulo, juiz: judged, entra: judged === 'compra' || judged === 'talvez', segmento: verdict?.juiz?.segmento ?? '', motivo: (verdict?.motivo ?? '').slice(0, 110) };
    });
    console.table(rows.map(({ id, rotulo, juiz, segmento, motivo }) => ({ id, rotulo, juiz, segmento, motivo })));
    const entered = rows.filter((row) => row.entra);
    const good = entered.filter((row) => row.rotulo !== 'irrelevante');
    const relevant = rows.filter((row) => row.rotulo === 'relevante');
    console.log(`Modelo: ${JUDGE_MODEL}. Tempo: ${Math.round((Date.now() - started) / 1000)} s. Falhas: ${result.failures}${result.lastError ? ' (' + result.lastError + ')' : ''}.`);
    console.log(`Entraram: ${entered.length} de ${rows.length}. Precisão (relevante ou duvidoso entre os que entraram): ${entered.length ? Math.round((100 * good.length) / entered.length) : 0}%.`);
    console.log(`Cobertura dos relevantes: ${relevant.filter((row) => row.entra).length} de ${relevant.length}. Irrelevantes que entraram: ${entered.length - good.length}.`);
    const price = PRICES[JUDGE_MODEL] || PRICES['claude-fable-5-2'];
    const { input, cacheRead, cacheWrite, output } = result.usage;
    const cost = (input * price[0] + cacheRead * price[1] + cacheWrite * price[2] + output * price[3]) / 1e6;
    console.log(`Tokens: entrada ${input}, cache lido ${cacheRead}, cache gravado ${cacheWrite}, saída ${output}. Custo: US$ ${cost.toFixed(3)} (US$ ${(cost / rows.length).toFixed(4)} por edital).`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
})();
