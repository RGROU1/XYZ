"use client";

import { useRef } from "react";
import { useRadar } from "@/lib/client/radar";

export default function SettingsPage() {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data } = useRadar();
  const go = (id: string) => (e: React.MouseEvent) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  return <section className="page">
    <div className="head"><div><div className="eyebrow">Configurações</div><h1>Settings</h1><p className="sub">Acessos da equipe de TI ao código, ao banco e à hospedagem.</p></div></div>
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
      <div className="met-h"><div><h2 id="metT">Metodologia</h2><p>Como o Radar encontra, pontua, guarda e lê as licitações.</p></div><button className="btn" type="button" onClick={() => dialog.current?.close()}>Fechar</button></div>
      <nav className="mtabs" aria-label="Seções da metodologia"><a href="#m1" onClick={go("m1")}>Visão geral</a><a href="#m2" onClick={go("m2")}>Coleta</a><a href="#m3" onClick={go("m3")}>Aderência</a><a href="#m4" onClick={go("m4")}>Banco</a><a href="#m5" onClick={go("m5")}>Análise do edital</a><a href="#m7" onClick={go("m7")}>Limites</a></nav>
      <div className="met-b">
        <section className="msec" id="m1"><h3><span className="k">01</span>Visão geral</h3>
          <p>O Radar substitui a busca manual por palavra-chave no PNCP. Ele coleta as licitações com proposta aberta, pontua cada uma contra o vocabulário de cada segmento SisnacMed, guarda no banco e mostra o edital original com as palavras-chave marcadas.</p>
          <div className="arch">
            <div className="an"><span className="who">PNCP</span><b>Fonte</b><small>API pública de contratações</small></div>
            <div className="an"><span className="who">VERCEL CRON</span><b>Coleta</b><small>Duas vezes por dia, 7h e 13h</small></div>
            <div className="an"><span className="who">MAPA DE TERMOS</span><b>Aderência</b><small>Índice de 0 a 100% por segmento</small></div>
            <div className="an"><span className="who">SUPABASE</span><b>Banco</b><small>Postgres e arquivos</small></div>
            <div className="an"><span className="who">API DO CLAUDE</span><b>Análise do edital</b><small>Leitura, resumo e respostas citadas</small></div>
            <div className="an"><span className="who">INTERFACE</span><b>Decisão</b><small>Triagem: análise, aprovação, descarte</small></div>
          </div>
          <div className="kpi3"><div><b>{data ? data.collected.toLocaleString("pt-BR") : "—"}</b><span>editais na base hoje</span></div><div><b>7</b><span>segmentos com vocabulário próprio</span></div><div><b>15 dias</b><span>janela de encerramento por coleta</span></div><div><b>Semanal</b><span>coleta às segundas, 6h</span></div></div>
        </section>
        <section className="msec" id="m2"><h3><span className="k">02</span>Coleta no PNCP</h3>
          <p>A cada execução o sistema consulta a API pública do PNCP, pede só contratações com proposta aberta e percorre as páginas. Um ponto de continuação garante que a rodada seguinte siga de onde a anterior parou.</p>
          <table className="mt2"><tbody><tr><th>Parâmetro</th><th>Valor</th><th>Por quê</th></tr>
            <tr><td>Endpoint</td><td><code>GET /api/consulta/v1/contratacoes/proposta</code></td><td>Só editais que ainda aceitam proposta</td></tr>
            <tr><td>Janela</td><td>encerramento nos próximos 15 dias</td><td>O edital entra no Radar quando fica a 15 dias do fim</td></tr>
            <tr><td>Falhas</td><td>nova tentativa em erro 429 e 5xx</td><td>A API do PNCP limita e oscila</td></tr>
            <tr><td>Duplicidade</td><td>chave única por edital</td><td>A mesma licitação não entra duas vezes</td></tr></tbody></table>
        </section>
        <section className="msec" id="m3"><h3><span className="k">03</span>Como o edital entra no Radar (motor neuro-simbólico)</h3>
          <p>Cada edital coletado é lido pela API do Claude contra os contextos completos dos 7 segmentos (lib/server/neuro/segment-profiles.ts). A leitura devolve quanto o objeto corresponde a cada segmento e o motivo. Os termos do Mapa de termos só reforçam a nota (âncora e contexto) ou a reduzem (exclusão). Quando a leitura fica em dúvida, o Radar baixa os itens do edital no PNCP e lê de novo.</p>
          <div className="formula"><span className="c">{"// nota do segmento"}</span><span><b>Nota</b> = leitura semântica (até 80) + âncora literal (até 15) + contexto literal (até 10)</span><span className="c">{"// exclusão"}</span><span>termo de exclusão → nota × 0,65 com âncora, × 0,20 sem âncora</span><span className="c">{"// entrada no Radar"}</span><span>entra quando a decisão é <b>relevante</b> ou <b>revisar</b></span></div>
          <div className="tiers2">
            <div style={{ ["--sc" as string]: "var(--ok)" } as React.CSSProperties}><b>Relevante</b><span>Nota 65 ou mais, com âncora ou leitura muito próxima do contexto</span></div>
            <div style={{ ["--sc" as string]: "var(--brand)" } as React.CSSProperties}><b>Revisar</b><span>Nota de 45 a 64: entra no Radar para conferência na Triagem</span></div>
            <div style={{ ["--sc" as string]: "var(--muted)" } as React.CSSProperties}><b>Descartar</b><span>Nota abaixo de 45: não entra</span></div>
          </div>
        </section>
        <section className="msec" id="m4"><h3><span className="k">04</span>Banco de dados (Supabase)</h3>
          <table className="mt2"><tbody><tr><th>Tabela</th><th>Guarda</th></tr>
            <tr><td><code>licitacoes</code></td><td>Órgão, local, objeto, valor, prazos, aderência, termos encontrados, evidência e status da triagem</td></tr>
            <tr><td><code>licitacao_segmentos</code></td><td>Aderência do edital em cada segmento</td></tr>
            <tr><td><code>mapa_termos</code></td><td>Vocabulário por segmento, com tipo (Encontrar, Reforçar, Excluir) e peso</td></tr>
            <tr><td><code>edital_documentos</code></td><td>Anexos lidos e o texto extraído por página</td></tr>
            <tr><td><code>sync_runs</code> · <code>conectores_fonte</code></td><td>Histórico de cada coleta e estado das fontes</td></tr></tbody></table>
        </section>
        <section className="msec" id="m5"><h3><span className="k">05</span>Análise do edital</h3>
          <p>A página do edital abre o arquivo original do PNCP, página por página, com as palavras-chave e a evidência marcadas. A busca de termos procura no documento aberto e leva ao trecho.</p>
          <p>Em "Perguntar aos anexos com IA", o botão Ler anexos baixa os documentos do PNCP e guarda no Supabase. Depois, Resumir edital e Perguntar com IA enviam os anexos completos para a API do Claude, que responde citando o documento e a página de cada informação. Clique na citação para ir ao trecho. Requer a variável ANTHROPIC_API_KEY na Vercel.</p>
        </section>
        <section className="msec" id="m7"><h3><span className="k">06</span>Limites conhecidos</h3>
          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13.5, display: "grid", gap: 6 }}>
            <li>A aderência olha o texto do objeto. Um item relevante só no termo de referência não pontua até o edital ser lido.</li>
            <li>PDFs só de imagem (escaneados) não pontuam na aderência, porque não têm texto extraível. A API do Claude consegue lê-los no resumo e nas perguntas.</li>
            <li>Os dados vêm do PNCP. Prazos e valores podem mudar depois da coleta.</li>
            <li>O painel é público, sem login, por decisão da SisnacMed.</li></ul>
        </section>
      </div>
    </dialog>
  </section>;
}
