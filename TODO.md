# Radar de Licitações SisnacMed — critérios de entrega

## Dashboard executivo e segmentação
- [ ] Exibir indicadores e visualizações diárias a partir dos registros persistidos; oferecer filtro geográfico por Brasil, região e UFs e multi-seleção dos segmentos.
- [ ] Usar os sete segmentos: Insumos; Unitarizadora (Farmácia e Logística Hospitalar — Fabricação Própria); Dispensários (Farmácia e Logística Hospitalar); Enfermagem (Easy Vein e Easy Crusher); Cozinha Hospitalar (Nutrição e Dietética — Burlodge); Infusões (Kapsam); RSS Ambiental (Tratamento de Resíduos de Serviço de Saúde — Celitron). Insumos e Unitarizadora compartilham o grupo de vocabulário `insumos_unitarizadora`.

## Radar e pipeline de ingestão
- [ ] Ingerir editais do PNCP por adaptador de fonte, normalizar metadados e deduplicar pela chave normalizada do processo; preservar o desacoplamento para novos adaptadores.
- [ ] Filtrar oportunidades por segmento(s), UFs, região, texto, faixa de aderência e data de encerramento; apresentar aderência percentual, termos acionados, sinal em anexos, status de triagem e contagem regressiva D+X.
- [ ] Manter registro real de estado do conector e sincronização; não exibir dados simulados como dados reais nem marcar um conector como ativo sem conexão comprovada.
- [ ] Guardar licitações, conectores, segmentos, vocabulário e evidências em Supabase/PostgreSQL; manter SQL/migrações do schema e índices, incluindo `pgvector` de 1536 dimensões e índice HNSW cosseno.

## Vocabulário e inteligência de busca
- [ ] Permitir criar, editar, pausar/retomar e apagar termos; suportar operações em lote para ligar/desligar/apagar os termos do grupo.
- [ ] Limitar a 150 termos por grupo/segmento; importar CSV, XLSX, TXT e PDF com validação, deduplicação e indicação de erros.
- [ ] Pesquisar com filtros relacionais por UF, segmento e encerramento, combinados com similaridade vetorial e vocabulário ativo.

## Anexos, evidências e Q&A
- [ ] Baixar e persistir edital/anexos no Storage do Supabase; extrair texto de PDFs preservando número de página e seção; dividir recursivamente em chunks de 1.000 tokens com sobreposição de 150 tokens.
- [ ] Gerar embeddings de 1536 dimensões; armazenar conteúdo, documento, página, índice do chunk e destaques relevantes.
- [ ] Mostrar evidências com trecho e referência verificável; permitir perguntas somente sobre chunks do edital aberto e responder com citação de página/seção/trecho, sem inventar conteúdo fora dos anexos.

## Segurança, autenticação e conectores
- [x] Abrir o painel e as APIs de uso sem login conforme solicitado. Manter a conexão do Supabase e os segredos no backend.
- [ ] Criar painel de conectores com estado, última sincronização, total coletado e mensagens reais de erro; expor verificação de saúde para Supabase, IA e PNCP.
- [ ] Proteger sincronização agendada/manual com segredo de serviço; não expor chaves `service_role` ou do provedor de IA no navegador.

## Publicação e deploy
- [ ] Entregar aplicação web funcional com rotas/API, documentação de configuração inicial, schema SQL e build/deploy compatíveis com a plataforma.
- [ ] Homologar ingestão de editais reais do PNCP com pelo menos um anexo PDF extraído e embeddings gravados; verificar filtros geográficos, múltiplos segmentos e citações documentais quando as credenciais e migrações estiverem configuradas.
