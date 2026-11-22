# Integração PNCP: fontes oficiais e contrato verificado

Documentação oficial consultada em 20 de novembro de 2026:

- [Swagger da API pública de consulta](https://pncp.gov.br/api/consulta/swagger-ui/index.html)
- [OpenAPI da API de consulta](https://pncp.gov.br/pncp-consulta/v3/api-docs)
- [Manual atual de integração PNCP](https://pncp.gov.br/manual/pt-br/latest/singlehtml/)
- [Manual oficial da API de consultas](https://www.gov.br/pncp/pt-br/pncp/manuais/versoes-anteriores/ManualPNCPAPIConsultasVerso1.0.pdf/@@display-file/file)

## Rotas utilizadas

A consulta para contratações com recebimento de propostas aberto usa `GET https://pncp.gov.br/api/consulta/v1/contratacoes/proposta`. O OpenAPI oficial documenta `dataFinal` e `pagina` como obrigatórios; `codigoModalidadeContratacao`, UF e outros filtros são opcionais. `tamanhoPagina` aceita de 10 a 50 registros nesta rota. A API responde com `data`, `totalRegistros`, `totalPaginas`, `numeroPagina`, `paginasRestantes` e `empty`. Um `GET` real sem autenticação, com a data corrente e tamanho 10, respondeu HTTP 200 durante a validação.

O endpoint de detalhes `GET https://pncp.gov.br/api/consulta/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}` retorna os metadados da contratação, incluindo objeto, órgão, unidade, valor e datas. A rota de anexos `GET https://pncp.gov.br/pncp-api/v1/orgaos/{cnpj}/compras/{ano}/{sequencial}/arquivos` lista os documentos e seus campos `url`/`uri`, `titulo`, `tipoDocumentoNome` e `sequencialDocumento`. Durante a validação, a rota de listagem retornou HTTP 200 sem autenticação para uma contratação pública de 2026. O URL retornado pode ser baixado como arquivo; um PDF público PNCP respondeu HTTP 200 e `application/octet-stream`.

O app deve tratar `204 No Content` como resultado vazio, limitar o número de páginas por sincronização e não marcar sucesso em falhas HTTP. Antes de processar anexos, confirmar o tipo e limitar o tamanho; apenas documentos públicos em URLs PNCP são aceitos para evitar requisições internas/SSRF.

## Evidências de schema

A listagem de propostas abertas devolveu `dataEncerramentoProposta`, `dataAberturaProposta`, `numeroControlePNCP`, `numeroCompra`, `anoCompra`, `sequencialCompra`, `objetoCompra`, `valorTotalEstimado`, `orgaoEntidade` e `unidadeOrgao`. Os documentos são descobertos com CNPJ do órgão e o ano/sequencial da compra.
