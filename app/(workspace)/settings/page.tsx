"use client";

import { useRef } from "react";
import { useRadar } from "@/lib/client/radar";

export default function SettingsPage() {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data } = useRadar();
  const go = (id: string) => (e: React.MouseEvent) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  return <section className="page">
    <div className="head"><div><div className="eyebrow">Configurações</div><h1>Settings</h1><p className="sub">Referências de código, banco de dados e hospedagem do projeto.</p></div></div>
    <div className="card" style={{ padding: "18px 20px", display: "grid", gap: 12 }}><h2 style={{ margin: 0, fontSize: 17 }}>Acessos</h2>
      <div className="links">
        <a className="lk" href="https://github.com/RGROU1/Radar-Licita-es-SisnacMed" target="_blank" rel="noopener noreferrer"><span className="ic">GH</span><span><b>GitHub · código-fonte</b><small>github.com/RGROU1/Radar-Licita-es-SisnacMed · repositório privado, branch main</small></span><span className="ar">Abrir &#8599;</span></a>
        <a className="lk" href="https://supabase.com/dashboard/project/cnmzokrdjibvqqggtwfi" target="_blank" rel="noopener noreferrer"><span className="ic">SB</span><span><b>Supabase · banco de dados</b><small>Projeto &quot;SisnacMed Licitações&quot; · ref cnmzokrdjibvqqggtwfi</small></span><span className="ar">Abrir &#8599;</span></a>
        <a className="lk" href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer"><span className="ic">VC</span><span><b>Vercel · hospedagem e agendamento</b><small>Projeto radar-licitacoes-sisnacmed</small></span><span className="ar">Abrir &#8599;</span></a>
      </div>
      <p className="src-note" style={{ margin: 0 }}>Chaves e senhas não aparecem aqui. Ficam nas variáveis de ambiente da Vercel.</p>
    </div>
    <button className="btn primary metbtn" type="button" onClick={() => dialog.current?.showModal()}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 19V5M4 19h16M8 15l3-4 3 2 5-7"/></svg>Metodologia</button>
    <dialog className="met" ref={dialog} aria-labelledby="metT" onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
      <div className="met-h"><div><h2 id="metT">Metodologia</h2><p>Coleta, classificação, armazenamento e análise das licitações.</p></div><button className="btn" type="button" onClick={() => dialog.current?.close()}>Fechar</button></div>
      <nav className="mtabs" aria-label="Seções da metodologia"><a href="#m1" onClick={go("m1")}>Visão geral</a><a href="#m2" onClick={go("m2")}>Coleta</a><a href="#m3" onClick={go("m3")}>Classificação</a><a href="#m4" onClick={go("m4")}>Banco</a><a href="#m5" onClick={go("m5")}>Análise do edital</a><a href="#m7" onClick={go("m7")}>Limitações</a></nav>
      <div className="met-b">
        <section className="msec" id="m1"><h3><span className="k">01</span>Visão geral</h3>
          <p>O Radar automatiza a prospecção de licitações públicas no PNCP para os sete segmentos da SisnacMed. A cada ciclo semanal, o sistema coleta as contratações com proposta aberta, classifica cada objeto por meio de um motor neuro-simbólico, que combina leitura semântica por modelo de linguagem com regras de vocabulário, e persiste no banco apenas os editais classificados como relevantes ou a revisar. A interface apresenta o edital original com as evidências da classificação e apoia a decisão comercial.</p>
          <div className="arch">
            <div className="an"><span className="who">PNCP</span><b>Fonte</b><small>API pública de contratações</small></div>
            <div className="an"><span className="who">VERCEL CRON · SÃO PAULO</span><b>Coleta</b><small>Semanal, segunda-feira às 6h, em lotes encadeados</small></div>
            <div className="an"><span className="who">API DO CLAUDE</span><b>Leitura semântica</b><small>Objeto lido contra o contexto de cada segmento</small></div>
            <div className="an"><span className="who">MAPA DE TERMOS</span><b>Camada simbólica</b><small>Reforço por âncora e contexto, redução por exclusão</small></div>
            <div className="an"><span className="who">SUPABASE</span><b>Banco</b><small>Postgres e armazenamento de anexos</small></div>
            <div className="an"><span className="who">INTERFACE</span><b>Decisão</b><small>Triagem: análise, aprovação, descarte</small></div>
          </div>
          <div className="kpi3"><div><b>{data ? data.collected.toLocaleString("pt-BR") : "—"}</b><span>editais na base hoje</span></div><div><b>7</b><span>segmentos com contexto próprio</span></div><div><b>15 dias</b><span>janela de encerramento por coleta</span></div><div><b>Semanal</b><span>coleta às segundas, 6h</span></div></div>
        </section>
        <section className="msec" id="m2"><h3><span className="k">02</span>Coleta no PNCP</h3>
          <p>A coleta consulta a API pública do PNCP, restrita a contratações com proposta aberta, e percorre as páginas em lotes encadeados. Cada lote registra um ponto de continuação, de modo que a execução seguinte retoma a leitura do ponto em que a anterior foi encerrada.</p>
          <table className="mt2"><tbody><tr><th>Parâmetro</th><th>Valor</th><th>Justificativa</th></tr>
            <tr><td>Endpoint</td><td><code>GET /api/consulta/v1/contratacoes/proposta</code></td><td>Apenas editais que ainda aceitam proposta</td></tr>
            <tr><td>Modalidades</td><td>pregão eletrônico e presencial, concorrência eletrônica e presencial, dispensa</td><td>Modalidades em que a SisnacMed participa</td></tr>
            <tr><td>Janela</td><td>encerramento nos próximos 15 dias</td><td>Horizonte compatível com o preparo de uma proposta</td></tr>
            <tr><td>Falhas</td><td>nova tentativa em erro 429 e 5xx</td><td>A API do PNCP aplica limite de taxa e apresenta instabilidade</td></tr>
            <tr><td>Duplicidade</td><td>chave única por edital</td><td>A mesma contratação não é gravada duas vezes</td></tr></tbody></table>
        </section>
        <section className="msec" id="m3"><h3><span className="k">03</span>Classificação neuro-simbólica</h3>
          <p>A classificação não depende de palavra-chave. Cada objeto de contratação que passa pela pré-seleção da área da saúde é lido pela API do Claude contra o contexto completo de cada segmento, composto pelos perfis definidos em <code>lib/server/neuro/segment-profiles.ts</code> e pelos termos ativos do Mapa de termos. A leitura devolve, por segmento, o grau de aderência e a justificativa. Quando o resultado fica na faixa de incerteza, o sistema obtém os itens da contratação no PNCP e repete a leitura com esse conteúdo adicional.</p>
          <p>A camada simbólica atua sobre o resultado semântico: a presença literal de termos âncora e de contexto acrescenta pontos, e a presença de termos de exclusão reduz a nota. Uma exclusão contida em uma âncora encontrada é desconsiderada.</p>
          <div className="formula"><span className="c">{"// nota do segmento"}</span><span><b>Nota</b> = leitura semântica (até 80) + âncora literal (até 15) + contexto literal (até 10)</span><span className="c">{"// exclusão"}</span><span>termo de exclusão → nota × 0,65 com âncora, × 0,20 sem âncora</span><span className="c">{"// entrada no Radar"}</span><span>o edital é gravado quando a decisão do motor é <b>relevante</b> ou <b>revisar</b></span></div>
          <div className="tiers2">
            <div style={{ ["--sc" as string]: "var(--ok)" } as React.CSSProperties}><b>Relevante</b><span>Nota 65 ou mais, com âncora literal ou leitura semântica de alta correspondência</span></div>
            <div style={{ ["--sc" as string]: "var(--brand)" } as React.CSSProperties}><b>Revisar</b><span>Nota de 45 a 64: o edital é gravado para conferência na Triagem</span></div>
            <div style={{ ["--sc" as string]: "var(--muted)" } as React.CSSProperties}><b>Descartar</b><span>Nota abaixo de 45: o edital não é gravado</span></div>
          </div>
          <p>Em caso de indisponibilidade da API do Claude, o sistema opera em modo de contingência com o motor de regras, baseado exclusivamente no vocabulário do Mapa de termos.</p>
        </section>
        <section className="msec" id="m4"><h3><span className="k">04</span>Banco de dados (Supabase)</h3>
          <table className="mt2"><tbody><tr><th>Tabela</th><th>Conteúdo</th></tr>
            <tr><td><code>licitacoes</code></td><td>Órgão, local, objeto, valor, prazos, nota, decisão, evidências, análise do motor e status da triagem</td></tr>
            <tr><td><code>licitacao_segmentos</code></td><td>Nota do edital em cada segmento</td></tr>
            <tr><td><code>licitacoes_avaliacoes</code></td><td>Registro de cada leitura semântica, para auditoria e reaproveitamento</td></tr>
            <tr><td><code>licitacoes_itens</code></td><td>Itens da contratação obtidos no PNCP para a releitura</td></tr>
            <tr><td><code>mapa_termos</code></td><td>Vocabulário por segmento, com papel (âncora, contexto, exclusão ou genérico) e peso</td></tr>
            <tr><td><code>edital_documentos</code></td><td>Anexos obtidos no PNCP ou enviados manualmente, com o texto extraído por página</td></tr>
            <tr><td><code>sync_runs</code> · <code>conectores_fonte</code></td><td>Histórico de cada coleta e estado das fontes</td></tr></tbody></table>
        </section>
        <section className="msec" id="m5"><h3><span className="k">05</span>Análise do edital</h3>
          <p>A página do edital exibe o arquivo original do PNCP, página a página, com os termos e as evidências da classificação destacados. Os termos listados na evidência levam a leitura ao trecho correspondente no documento aberto.</p>
          <p>A função Ler anexos obtém os documentos no PNCP e os armazena no Supabase. Quando o PNCP não disponibiliza o arquivo, a interface oferece o acesso ao sistema de compras do órgão e o envio manual do PDF ou DOCX, com limite de 20 MB. A seção Pergunte sobre o edital recebe qualquer pergunta, dúvida ou pedido de sugestão em texto livre e submete o edital e os anexos à API do Claude, que responde com citação do documento e da página de cada informação. A conversa mantém o contexto das perguntas anteriores, e a função Resumir edital gera o resumo executivo.</p>
        </section>
        <section className="msec" id="m7"><h3><span className="k">06</span>Limitações conhecidas</h3>
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13.5, display: "grid", gap: 6 }}>
            <li>A classificação considera o objeto da contratação e, na faixa de incerteza, os itens publicados no PNCP. Um requisito presente apenas no termo de referência não é considerado até a leitura dos anexos.</li>
            <li>PDFs digitalizados sem camada de texto não exibem as marcações de termos. A API do Claude realiza a leitura desses arquivos no resumo e nas perguntas.</li>
            <li>Os dados têm origem no PNCP. Prazos e valores podem ser alterados pelo órgão após a coleta.</li>
            <li>O painel é público, sem autenticação, por decisão da SisnacMed.</li></ul>
        </section>
      </div>
    </dialog>
  </section>;
}
