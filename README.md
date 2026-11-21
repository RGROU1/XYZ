# Radar de Licitações SisnacMed

Aplicação independente com Next.js, Supabase/PostgreSQL e Claude api. O painel abre diretamente e permite consultar e alterar os dados.

## Executar no Mac

Instale Node.js 22 ou superior e pnpm 11.25.0. Na pasta do projeto, execute:

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
```

Preencha SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY em .env.local. Preencha OPENAI_API_KEY para gerar embeddings e respostas sobre os editais. Depois execute:

```sh
pnpm dev
```

Abra http://localhost:3000. O computador precisa estar ligado e o servidor em execução para usar essa instalação.

## Banco de dados

Use seu projeto Supabase existente. Em uma instalação nova, aplique supabase/schema.sql pelo SQL Editor. O esquema e as tabelas permanecem compatíveis com a instalação anterior. O acesso do Radar é direto. Credenciais de serviço são utilizadas exclusivamente no servidor.

Na tela Conectores, verifique os serviços e acione Sincronizar agora para coletar oportunidades do PNCP. Nas oportunidades, processe os anexos para extrair texto, gerar embeddings e fazer perguntas.

## Compilar e hospedar

```sh
pnpm typecheck
pnpm build
pnpm start
```

O Dockerfile permite executar a aplicação em qualquer hospedagem de containers compatível com Node.js. Configure as mesmas variáveis de ambiente no servidor. Acesso ao painel e operações são públicos para quem alcançar essa hospedagem.

## Sincronização automática opcional

Configure CRON_SECRET no servidor e uma rotina em um agendador de sua escolha. A rotina envia POST para /api/scheduled/ingestion com os cabeçalhos Authorization (Bearer seguido do segredo) e X-Schedule-Id (identificador de 8 a 128 letras, números, hífens ou sublinhados).

Registre o mesmo identificador na tela Conectores. Essa tela registra e pausa a associação. A frequência de execução é configurada no agendador. A sincronização manual funciona independentemente do agendamento.

## Backup

O código e o esquema SQL estão neste pacote. Dados reais e arquivos do Supabase Storage exigem backup separado. Preencha os segredos no servidor de destino.

## Configuração assistida no Mac

Abra Abrir-Radar.command e acesse http://127.0.0.1:3014. Se o banco ainda estiver sem conexão, o Radar abre a tela de configuração. Preencha a URL do Supabase e a chave secreta do servidor ou service_role. A conexão é testada antes de salvar as variáveis em .env.local. A chave OpenAI pode ser adicionada nessa mesma tela.

## Coleta e classificação

A coleta consulta propostas abertas com encerramento até 90 dias à frente e prioriza as publicações mais recentes. Cada execução coleta até dez páginas e guarda o ponto de continuação no conector. A pré-classificação é um índice lexical baseado nos termos encontrados, sem interpretação de probabilidade ou comprovação de compatibilidade técnica. Termos genéricos isolados recebem pontuação limitada. O tamanho do vocabulário não reduz o score dos termos já encontrados.
