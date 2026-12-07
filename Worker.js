// Worker Vivaneo - Final
// Cola isto inteiro no Worker "vivaneo" no Cloudflare
// Variaveis que precisa ter em Settings > Variables:
// META_APP_ID - Variavel - ID do app VivaNeo
// META_APP_SECRET - Secret - Chave secreta do app
// META_VERIFY_TOKEN - Variavel ou Secret - tem que ser igual ao da Meta, ex: vivaneo-2026
// META_BUSINESS_LINK - Variavel - link do Cadastro incorporado (opcional, so pra devolver pro site)
// META_OWN_TOKEN - Secret - so da sua loja de teste, nunca usar pra clientes
// D1 Binding: variavel DB ligada no banco vivaneo
// Tabela no D1: CREATE TABLE IF NOT EXISTS clientes (waba_id TEXT PRIMARY KEY, loja TEXT, phone_number_id TEXT, token TEXT, criado_em TEXT);

const API_VERSION = "v22.0";

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}
function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...cors() },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") return new Response(null, { headers: cors() });

    // Teste rapido: abre o Worker e tem que aparecer OK
    if (request.method === "GET" && path === "/") {
      return new Response("OK - Worker do Embedded Signup rodando", { headers: cors() });
    }

    // Devolve o link do Conectar WhatsApp pro site, se existir
    if (request.method === "GET" && path === "/api/link") {
      if (!env.META_BUSINESS_LINK) return json({ error: "Sem link configurado" }, 404);
      return json({ link: env.META_BUSINESS_LINK });
    }

    // 1) TROCAR CODE DO POPUP POR TOKEN DO CLIENTE
    // O HTML manda o code que veio do popup da Meta
    // Aqui salva o token DESTE cliente no D1, nunca usa token unico pra todos
    if (request.method === "POST" && path === "/api/exchange") {
      try {
        const body = await request.json();
        const code = body.code;
        const loja = body.loja || "Loja sem nome";
        if (!code) return json({ error: "Sem code. O popup foi cancelado." }, 400);

        const tokenUrl = `https://graph.facebook.com/${API_VERSION}/oauth/access_token?client_id=${env.META_APP_ID}&client_secret=${env.META_APP_SECRET}&code=${encodeURIComponent(code)}`;
        const tokenRes = await fetch(tokenUrl);
        const tokenData = await tokenRes.json();
        if (!tokenData.access_token) {
          return json({ error: "Meta nao devolveu token", detalhe: tokenData }, 400);
        }
        const token = tokenData.access_token;

        const wabaRes = await fetch(`https://graph.facebook.com/${API_VERSION}/me/whatsapp_business_accounts?access_token=${token}`);
        const wabaData = await wabaRes.json();
        const waba = (wabaData.data && wabaData.data[0]) || null;
        if (!waba) return json({ error: "Nenhuma conta WABA encontrada", detalhe: wabaData }, 400);

        const phoneRes = await fetch(`https://graph.facebook.com/${API_VERSION}/${waba.id}/phone_numbers?access_token=${token}`);
        const phoneData = await phoneRes.json();
        const phone = (phoneData.data && phoneData.data[0]) || null;

        // Salva token DESTE cliente no D1, separado por waba_id
        if (env.DB) {
          await env.DB.prepare(
            "INSERT INTO clientes (waba_id, loja, phone_number_id, token, criado_em) VALUES (?, ?, ?, ?, ?) ON CONFLICT(waba_id) DO UPDATE SET loja=excluded.loja, phone_number_id=excluded.phone_number_id, token=excluded.token, criado_em=excluded.criado_em"
          ).bind(waba.id, loja, phone ? phone.id : null, token, new Date().toISOString()).run();
        }

        return json({
          ok: true,
          waba_id: waba.id,
          phone_number_id: phone ? phone.id : null,
          phone_number: phone ? phone.display_phone_number : null,
          display_name: phone ? phone.verified_name : null,
          mensagem: "Conectado. Token deste cliente salvo no D1."
        });
      } catch (e) {
        return json({ error: "Erro no exchange", detalhe: String(e) }, 500);
      }
    }

    // 2) WEBHOOK - VERIFICACAO DA META (GET)
    if (request.method === "GET" && path === "/webhook") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge");
      if (mode === "subscribe" && token === env.META_VERIFY_TOKEN) {
        return new Response(challenge, { status: 200, headers: cors() });
      }
      return new Response("Token de verificacao errado", { status: 403 });
    }

    // 3) WEBHOOK - RECEBER MENSAGENS (POST)
    // Nunca usa token unico. Usa o token do cliente que veio na mensagem.
    if (request.method === "POST" && path === "/webhook") {
      try {
        const data = await request.json();
        console.log(JSON.stringify(data));
        // Aqui voce depois liga o LancheBot / atendimento
        // Exemplo: pega waba_id da mensagem, busca token no D1 e responde com ele
        return new Response("EVENT_RECEIVED", { status: 200, headers: cors() });
      } catch (e) {
        return new Response("EVENT_RECEIVED", { status: 200, headers: cors() });
      }
    }

    // 4) ENVIAR MENSAGEM - usa token do cliente, nao token global
    if (request.method === "POST" && path === "/api/send") {
      try {
        const body = await request.json();
        const { waba_id, phone_number_id, to, text } = body;
        if (!waba_id || !to || !text) return json({ error: "Falta waba_id, to ou text" }, 400);

        let token = null;
        if (env.DB) {
          const row = await env.DB.prepare("SELECT token FROM clientes WHERE waba_id = ?").bind(waba_id).first();
          if (row) token = row.token;
        }
        // Se nao achou cliente, usa so o token da sua loja de teste (nunca para cliente real)
        if (!token) token = env.META_OWN_TOKEN;
        if (!token) return json({ error: "Sem token para esta loja" }, 400);

        const sendRes = await fetch(`https://graph.facebook.com/${API_VERSION}/${phone_number_id}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${token}` },
          body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
        });
        const sendData = await sendRes.json();
        return json({ ok: true, detalhe: sendData });
      } catch (e) {
        return json({ error: "Erro ao enviar", detalhe: String(e) }, 500);
      }
    }

    return json({ error: "Rota nao encontrada: " + path }, 404);
  }
};
