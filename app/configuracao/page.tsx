"use client";

import { FormEvent, useEffect, useState } from "react";

export default function ConfigurationPage() {
  const [url, setUrl] = useState("");
  const [serviceKey, setServiceKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [available, setAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/configuration", { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Configuração indisponível.");
        const data = await response.json();
        setUrl(data.supabaseUrl ?? "");
        setAvailable(data.localSetup === true);
      })
      .catch(() => setError("Não foi possível abrir a configuração. Atualize a página."))
      .finally(() => setLoading(false));
  }, []);

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/configuration", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ supabaseUrl: url, serviceKey, openaiKey }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Não foi possível conectar.");
      setServiceKey("");
      setOpenaiKey("");
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível conectar.");
      setBusy(false);
    }
  }

  return <main className="setup-page"><section className="setup-card">
    <div className="brand-name">SISNACMED</div>
    <h1>Conecte seu banco de licitações</h1>
    <p>Falta conectar esta instalação ao Supabase para carregar e salvar suas oportunidades.</p>
    {error && <div role="alert" className="error-banner">{error}</div>}
    {loading ? <p>Preparando configuração…</p> : available ? <>
      <form className="form-stack" onSubmit={connect}>
        <label htmlFor="supabase-url">URL do projeto Supabase</label>
        <input id="supabase-url" className="input" type="url" value={url} onChange={event => setUrl(event.target.value)} required disabled={busy}/>
        <label htmlFor="supabase-key">Chave secreta do servidor ou service_role</label>
        <input id="supabase-key" className="input" type="password" autoComplete="off" value={serviceKey} onChange={event => setServiceKey(event.target.value)} required disabled={busy}/>
        <label htmlFor="openai-key">Chave OpenAI, opcional nesta etapa</label>
        <input id="openai-key" className="input" type="password" autoComplete="off" value={openaiKey} onChange={event => setOpenaiKey(event.target.value)} disabled={busy}/>
        <button className="button button-primary" disabled={busy}>{busy ? "Testando conexão…" : "Testar conexão e abrir Radar"}</button>
      </form>
      <p>As chaves ficam no servidor local do seu Mac. A conexão com o Supabase será testada antes de salvar.</p>
    </> : <p>Configure as variáveis SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no servidor desta instalação.</p>}
  </section></main>;
}
