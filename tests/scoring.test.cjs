const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ts = require('typescript');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-score-'));
for (const [source, filename] of [['lib/shared/constants.ts','constants.cjs'], ['lib/server/scoring.ts','scoring.cjs']]) {
  const input = fs.readFileSync(path.join(__dirname,'..',source),'utf8').replace('@/lib/shared/constants', './constants.cjs');
  const output = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  fs.writeFileSync(path.join(temporary, filename), output);
}
const { scoreOpportunity, computeIdf, analysisFor, scoreBySegment, worthKeeping, containsTerm } = require(path.join(temporary,'scoring.cjs'));
const segments = [{ id:'dispensarios', nome:'Dispensários', grupo_vocabulario_id:'dispensarios' }];
const term = (termo) => ({ termo, peso:1, grupo_vocabulario_id:'dispensarios' });
test.after(() => fs.rmSync(temporary,{recursive:true,force:true}));

test('incluir sinônimos sem correspondência não reduz a aderência', () => {
  const text='Aquisição de dispensário eletrônico para uso hospitalar';
  const terms=[term('dispensário eletrônico')];
  assert.equal(scoreOpportunity(text,terms,segments).score,scoreOpportunity(text,[...terms,...Array.from({length:90},(_,i)=>term('expressão diferente '+i))],segments).score);
});
test('normaliza acentos, caixa e pontuação', () => {
  const result=scoreOpportunity('DISPENSÁRIO ELETRÔNICO.',[term('dispensario eletronico')],segments);
  assert.equal(result.matches.length,1);
  assert.equal(result.segmentId,'dispensarios');
});
test('termos genéricos isolados não recebem alta aderência', () => {
  assert.ok(scoreOpportunity('Etiquetas RFID para biblioteca',[{...term('RFID'),tipo:'contexto'}],segments).score<=10);
});
test('siglas respeitam limites das palavras', () => {
  assert.equal(scoreOpportunity('Arquivo rssfeed do sistema',[term('RSS')],segments).score,0);
});
test('duplicatas e expressões contidas não inflam o score', () => {
  const text='Dispensário eletrônico de medicamentos';
  const original=scoreOpportunity(text,[term('dispensário eletrônico de medicamentos')],segments).score;
  const combined=scoreOpportunity(text,[term('dispensário eletrônico de medicamentos'),term('DISPENSARIO ELETRONICO DE MEDICAMENTOS'),term('dispensário eletrônico')],segments).score;
  assert.equal(original,combined);
});

test('menção à área de resíduos não comprova equipamento de tratamento', () => {
  const result=scoreOpportunity('Aquisição de freezer para resíduos de serviços de saúde',
    [{termo:'resíduos de serviços de saúde',peso:1,grupo_vocabulario_id:'rss',tipo:'contexto'}],
    [{id:'rss',nome:'RSS Ambiental',grupo_vocabulario_id:'rss'}]);
  assert.ok(result.score<30);
});
test('equipamento de tratamento recebe evidência específica', () => {
  const result=scoreOpportunity('Aquisição de autoclave a vapor para tratamento de resíduos hospitalares',
    [{termo:'autoclave a vapor',peso:1,grupo_vocabulario_id:'rss',tipo:'ancora'}],
    [{id:'rss',nome:'RSS Ambiental',grupo_vocabulario_id:'rss'}]);
  assert.ok(result.score>=30);
});
test('serviço de refeições não equivale à compra de equipamentos de cozinha', () => {
  const result=scoreOpportunity('Serviço de nutrição hospitalar e fornecimento de refeições',
    [{termo:'nutrição hospitalar',peso:1,grupo_vocabulario_id:'cozinha',tipo:'contexto'},{termo:'fornecimento de refeições',peso:1,grupo_vocabulario_id:'cozinha',tipo:'exclusao'}],
    [{id:'cozinha',nome:'Cozinha Hospitalar',grupo_vocabulario_id:'cozinha'}]);
  assert.ok(result.score<30);
});

test('exclusão semântica com âncora limita a 40% e manda para Revisar', () => {
  const r=scoreOpportunity('Dispensário eletrônico e dispensador de sabonete',[term('dispensário eletrônico'),{...term('dispensador de sabonete'),tipo:'exclusao'}],segments);
  assert.ok(r.score<=40);
  assert.equal(r.review,true);
  assert.equal(r.band,'revisar');
  assert.equal(r.reasons[0],'exclusao_em_conflito');
});
test('exclusão semântica sem âncora zera', () => {
  const r=scoreOpportunity('Dispensador de sabonete para banheiros',[term('dispensário eletrônico'),{...term('dispensador de sabonete'),tipo:'exclusao'}],segments);
  assert.equal(r.score,0);
  assert.equal(r.reasons[0],'exclusao_semantica');
});
test('exclusão absoluta zera mesmo com âncora', () => {
  const r=scoreOpportunity('Dispensário eletrônico veterinário',[term('dispensário eletrônico'),{...term('veterinário'),tipo:'exclusao',forca_exclusao:'absoluta'}],segments);
  assert.equal(r.score,0);
  assert.equal(r.review,false);
  assert.equal(r.reasons[0],'exclusao_absoluta');
});
test('contexto sozinho não pontua', () => {
  const r=scoreOpportunity('Armário inteligente com dispensação unitária e controle unitário de medicamentos',[{...term('armário inteligente'),tipo:'contexto'},{...term('dispensação unitária'),tipo:'contexto'},{...term('controle unitário de medicamentos'),tipo:'contexto'}],segments);
  assert.equal(r.score,0);
  assert.equal(r.reasons[0],'so_contexto');
});
test('genérico sozinho vale 10% e vai para Revisar', () => {
  const r=scoreOpportunity('Aquisição de equipamentos médicos diversos',[term('dispensário eletrônico'),{...term('equipamentos médicos'),tipo:'generico'}],segments);
  assert.equal(r.score,10);
  assert.equal(r.review,true);
  assert.equal(r.band,'revisar');
});
test('genérico não soma pontos quando há âncora', () => {
  const base=scoreOpportunity('Dispensário eletrônico e equipamentos médicos',[term('dispensário eletrônico')],segments).score;
  const withGeneric=scoreOpportunity('Dispensário eletrônico e equipamentos médicos',[term('dispensário eletrônico'),{...term('equipamentos médicos'),tipo:'generico'}],segments).score;
  assert.equal(base,withGeneric);
});
test('hífen e plural casam: médico-hospitalares acha médico hospitalar', () => {
  assert.equal(containsTerm('Aquisição de equipamentos médico-hospitalares','médico hospitalar'),true);
});
test('termo comum na base pesa menos que termo raro', () => {
  const texts=[...Array.from({length:60},(_,i)=>'Aquisição de material hospitalar lote '+i),'Dispensário eletrônico'];
  const idf=computeIdf(texts,[term('material hospitalar'),term('dispensário eletrônico')]);
  assert.ok(idf['material hospitalar']<idf['dispensario eletronico']);
  assert.ok(idf['material hospitalar']>=0.25);
  const common=scoreOpportunity('Material hospitalar',[term('material hospitalar')],segments,idf).score;
  const rare=scoreOpportunity('Dispensário eletrônico',[term('dispensário eletrônico')],segments,idf).score;
  assert.ok(common<rare);
});
test('raridade não é estimada com menos de 50 editais', () => {
  assert.deepEqual(computeIdf(['a','b'],[term('a')]),{});
});
test('análise explica a nota; só entra na base edital com âncora', () => {
  const scores=scoreBySegment('Dispensador de sabonete',[term('dispensário eletrônico'),{...term('dispensador de sabonete'),tipo:'exclusao'}],segments);
  const a=analysisFor(scores,false);
  assert.equal(a.versao_motor,'regras-v3');
  assert.deepEqual(a.exclusoes,['dispensador de sabonete']);
  assert.equal(worthKeeping(scores),false);
  assert.equal(worthKeeping(scoreBySegment('Serviço de limpeza',[term('dispensário eletrônico')],segments)),false);
  assert.equal(worthKeeping(scoreBySegment('Material médico hospitalar',[{...term('médico hospitalar'),tipo:'generico'},{...term('hospitalar'),tipo:'contexto'}],segments)),false);
  assert.equal(worthKeeping(scoreBySegment('Aquisição de dispensário eletrônico',[term('dispensário eletrônico')],segments)),true);
});
test('duas âncoras longas chegam a 80%', () => {
  const r=scoreOpportunity('Dispensário eletrônico de medicamentos com armazenamento automatizado de medicamentos',[term('dispensário eletrônico de medicamentos'),term('armazenamento automatizado de medicamentos')],segments);
  assert.equal(r.score,80);
});
test('aceita singular e plural do termo', () => {
  assert.equal(scoreOpportunity('Aquisição de dispensários eletrônicos',[term('dispensário eletrônico')],segments).matches.length,1);
  assert.equal(scoreOpportunity('Fornecimento de seringas e agulhas',[term('seringa')],segments).matches.length,1);
  assert.equal(scoreOpportunity('Bomba de infusão e equipos',[term('bombas de infusão')],segments).matches.length,1);
  assert.equal(scoreOpportunity('Kit para injeções',[term('injeção')],segments).matches.length,1);
  assert.equal(scoreOpportunity('Material hospitalar',[term('hospital')],segments).matches.length,0);
});
