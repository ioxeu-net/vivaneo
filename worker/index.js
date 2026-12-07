const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});

const id = () => crypto.randomUUID();

function cors(response, request) {
  const origin = request.headers.get("Origin") || "";
  const headers = new Headers(response.headers);
  if (origin && (origin.startsWith("http://localhost:") || origin.endsWith(".pages.dev"))) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  headers.set("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token");
  return new Response(response.body, { status: response.status, headers });
}

async function body(request) {
  try { return await request.json(); } catch { return null; }
}

const encoder = new TextEncoder();
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
const randomToken = (bytes=32) => {
  const value = new Uint8Array(bytes); crypto.getRandomValues(value);
  return Array.from(value, b => b.toString(16).padStart(2,"0")).join("");
};
async function sha256(value) {
  return b64(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function passwordHash(password, salt, iterations=210000) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({name:"PBKDF2", salt:unb64(salt), iterations, hash:"SHA-256"}, material, 256);
  return b64(bits);
}
function cookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  const found = raw.split(";").map(x=>x.trim()).find(x=>x.startsWith(name+"="));
  return found ? decodeURIComponent(found.slice(name.length+1)) : "";
}
function withCookies(response, request, sessionToken, csrfToken, clear=false) {
  const headers = new Headers(response.headers);
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const age = clear ? 0 : 60*60*24*7;
  headers.append("Set-Cookie", `vn_session=${clear?"":sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`);
  headers.append("Set-Cookie", `vn_csrf=${clear?"":csrfToken}; Path=/; SameSite=Lax; Max-Age=${age}${secure}`);
  return new Response(response.body,{status:response.status,headers});
}
async function currentSession(request, env) {
  const token = cookie(request,"vn_session");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const row = await env.DB.prepare(`SELECT s.id AS session_id,s.account_id,s.csrf_hash,s.expires_at,
    a.owner_name,a.business_name,a.email,a.business_segment,a.subscription_status,a.trial_ends_at
    FROM auth_sessions s JOIN accounts a ON a.id=s.account_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at > ? LIMIT 1`)
    .bind(tokenHash,new Date().toISOString()).first();
  if (!row) return null;
  return row;
}
async function requireAccount(request, env) {
  const session = await currentSession(request,env);
  return session ? session.account_id : null;
}
function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length<=254; }
function validPassword(password) { return typeof password === "string" && password.length>=10 && password.length<=128 && /[A-Za-z]/.test(password) && /[0-9]/.test(password); }
async function issueSession(env, accountId, request) {
  const token=randomToken(32), csrf=randomToken(24), sessionId=id();
  const expires=new Date(Date.now()+7*86400000).toISOString();
  await env.DB.prepare("INSERT INTO auth_sessions (id,account_id,token_hash,csrf_hash,expires_at) VALUES (?,?,?,?,?)")
    .bind(sessionId,accountId,await sha256(token),await sha256(csrf),expires).run();
  return {token,csrf};
}
async function csrfValid(request, session) {
  const header=request.headers.get("X-CSRF-Token") || "";
  const cookieToken=cookie(request,"vn_csrf");
  return !!header && header===cookieToken && await sha256(header)===session.csrf_hash;
}
async function rateAllowed(env,key) {
  const now=Date.now(), windowMs=15*60*1000;
  const row=await env.DB.prepare("SELECT attempts,window_started_at,blocked_until FROM auth_rate_limits WHERE key=?").bind(key).first();
  if(row?.blocked_until && new Date(row.blocked_until).getTime()>now) return false;
  if(!row || now-new Date(row.window_started_at+"Z").getTime()>windowMs) {
    await env.DB.prepare("INSERT INTO auth_rate_limits (key,attempts,window_started_at,blocked_until) VALUES (?,1,?,NULL) ON CONFLICT(key) DO UPDATE SET attempts=1,window_started_at=excluded.window_started_at,blocked_until=NULL")
      .bind(key,new Date().toISOString().slice(0,19)).run();
    return true;
  }
  if(row.attempts>=8) {
    await env.DB.prepare("UPDATE auth_rate_limits SET blocked_until=? WHERE key=?")
      .bind(new Date(now+15*60*1000).toISOString(),key).run();
    return false;
  }
  await env.DB.prepare("UPDATE auth_rate_limits SET attempts=attempts+1 WHERE key=?").bind(key).run();
  return true;
}

async function handle(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });

  if (url.pathname === "/api/health") {
    return json({ ok: true, app: "VivaNeo", environment: env.APP_ENV || "unknown" });
  }

  if (url.pathname === "/api/auth/register" && request.method === "POST") {
    const data=await body(request);
    const owner=(data?.owner_name||"").trim(), business=(data?.business_name||"").trim();
    const email=(data?.email||"").trim().toLowerCase(), password=data?.password;
    const segment=(data?.business_segment||"comercio").trim();
    const allowedSegments=["comercio","servicos","misto"];
    if(owner.length<2||owner.length>100||business.length<2||business.length>120||!validEmail(email)||!validPassword(password)||!allowedSegments.includes(segment))
      return json({error:"Confira os dados. A senha deve ter ao menos 10 caracteres, letras e números."},400);
    const ip=request.headers.get("CF-Connecting-IP")||"unknown";
    if(!await rateAllowed(env,"register:"+ip)) return json({error:"Muitas tentativas. Aguarde 15 minutos."},429);
    const existing=await env.DB.prepare("SELECT id FROM accounts WHERE email=?").bind(email).first();
    if(existing) return json({error:"Não foi possível criar a conta com esses dados. Verifique o e-mail informado."},409);
    const accountId=id(), salt=b64(crypto.getRandomValues(new Uint8Array(16)));
    const hash=await passwordHash(password,salt);
    const now=new Date(), trialEnd=new Date(now.getTime()+7*86400000);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO accounts (id,owner_name,business_name,email,timezone,trial_started_at,trial_ends_at,subscription_status,plan_code,business_segment,currency)
        VALUES (?,?,?,?,?,?,?,?,?,?, 'BRL')`).bind(accountId,owner,business,email,"America/Sao_Paulo",now.toISOString(),trialEnd.toISOString(),"trial","vivaneo",segment),
      env.DB.prepare("INSERT INTO account_credentials (account_id,password_salt,password_hash,password_iterations) VALUES (?,?,?,210000)").bind(accountId,salt,hash),
      env.DB.prepare("INSERT INTO cash_registers (id,account_id,name) VALUES (?,?,?)").bind(id(),accountId,"Caixa principal")
    ]);
    const issued=await issueSession(env,accountId,request);
    const response=json({ok:true,account:{id:accountId,owner_name:owner,business_name:business,email,trial_ends_at:trialEnd.toISOString() }},201);
    return withCookies(response,request,issued.token,issued.csrf);
  }

  if (url.pathname === "/api/auth/login" && request.method === "POST") {
    const data=await body(request), email=(data?.email||"").trim().toLowerCase(), password=data?.password||"";
    const ip=request.headers.get("CF-Connecting-IP")||"unknown";
    if(!validEmail(email)||typeof password!=="string"||password.length>128) return json({error:"E-mail ou senha inválidos."},400);
    if(!await rateAllowed(env,"login:"+ip+":"+email)) return json({error:"Muitas tentativas. Aguarde 15 minutos."},429);
    const row=await env.DB.prepare(`SELECT a.id,a.owner_name,a.business_name,a.email,a.trial_ends_at,c.password_salt,c.password_hash,c.password_iterations
      FROM accounts a JOIN account_credentials c ON c.account_id=a.id WHERE a.email=? LIMIT 1`).bind(email).first();
    const candidate=row ? await passwordHash(password,row.password_salt,row.password_iterations) : await passwordHash(password,b64(new Uint8Array(16)),210000);
    if(!row || candidate!==row.password_hash) return json({error:"E-mail ou senha inválidos."},401);
    const issued=await issueSession(env,row.id,request);
    return withCookies(json({ok:true,account:{id:row.id,owner_name:row.owner_name,business_name:row.business_name,email:row.email,trial_ends_at:row.trial_ends_at}}),request,issued.token,issued.csrf);
  }

  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    const session=await currentSession(request,env);
    if(!session) return json({authenticated:false},200);
    return json({authenticated:true,account:{id:session.account_id,owner_name:session.owner_name,business_name:session.business_name,email:session.email,business_segment:session.business_segment,subscription_status:session.subscription_status,trial_ends_at:session.trial_ends_at}});
  }

  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    const session=await currentSession(request,env);
    if(session) {
      if(!await csrfValid(request,session)) return json({error:"Validação de segurança inválida. Atualize a página."},403);
      await env.DB.prepare("UPDATE auth_sessions SET revoked_at=? WHERE id=?").bind(new Date().toISOString(),session.session_id).run();
    }
    return withCookies(json({ok:true}),request,"","",true);
  }

  // Webhook verification for Meta. Real webhook processing is intentionally
  // disabled until Meta app credentials and signature validation are configured.
  if (url.pathname === "/api/webhooks/whatsapp" && request.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && env.META_VERIFY_TOKEN && token === env.META_VERIFY_TOKEN) {
      return new Response(challenge || "", { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }

  const accountId = await requireAccount(request,env);
  if (!accountId) return json({ error: "Sessão expirada. Entre novamente." }, 401);
  if (["POST","PUT","DELETE"].includes(request.method)) {
    const session=await currentSession(request,env);
    if(!session || !await csrfValid(request,session)) return json({error:"Validação de segurança inválida. Atualize a página."},403);
  }

  if (url.pathname === "/api/dashboard" && request.method === "GET") {
    const now = new Date().toISOString();
    const [appointments, customers, services] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS total FROM appointments WHERE account_id=? AND starts_at >= ? AND status != 'cancelled'").bind(accountId, now).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM customers WHERE account_id=?").bind(accountId).first(),
      env.DB.prepare("SELECT COUNT(*) AS total FROM services WHERE account_id=? AND active=1").bind(accountId).first()
    ]);
    return json({ appointments: appointments.total, customers: customers.total, services: services.total });
  }

  if (url.pathname === "/api/services" && request.method === "GET") {
    const result = await env.DB.prepare("SELECT id,name,description,price_cents,duration_minutes FROM services WHERE account_id=? AND active=1 ORDER BY name").bind(accountId).all();
    return json(result.results || []);
  }

  if (url.pathname === "/api/services" && request.method === "POST") {
    const data = await body(request);
    if (!data?.name || !Number.isInteger(data.duration_minutes) || data.duration_minutes < 5 ||
        !Number.isInteger(data.price_cents) || data.price_cents < 0) {
      return json({ error: "Informe nome, preço em centavos e duração válida." }, 400);
    }
    const serviceId = id();
    await env.DB.prepare("INSERT INTO services (id,account_id,name,description,price_cents,duration_minutes) VALUES (?,?,?,?,?,?)")
      .bind(serviceId, accountId, data.name.trim(), data.description || "", data.price_cents, data.duration_minutes).run();
    return json({ id: serviceId, ...data }, 201);
  }

  if (url.pathname === "/api/appointments" && request.method === "GET") {
    const from = url.searchParams.get("from") || new Date().toISOString();
    const to = url.searchParams.get("to") || new Date(Date.now() + 14*86400000).toISOString();
    const result = await env.DB.prepare(`
      SELECT a.id,a.starts_at,a.ends_at,a.status,c.name AS customer_name,s.name AS service_name
      FROM appointments a
      JOIN customers c ON c.id=a.customer_id
      JOIN services s ON s.id=a.service_id
      WHERE a.account_id=? AND a.starts_at < ? AND a.ends_at > ?
      ORDER BY a.starts_at
    `).bind(accountId, to, from).all();
    return json(result.results || []);
  }

  if (url.pathname === "/api/appointments" && request.method === "POST") {
    const data = await body(request);
    if (!data?.customer_name || !data?.customer_phone || !data?.service_id || !data?.starts_at) {
      return json({ error: "Dados obrigatórios: cliente, telefone, serviço e início." }, 400);
    }
    const service = await env.DB.prepare("SELECT id,duration_minutes FROM services WHERE id=? AND account_id=? AND active=1")
      .bind(data.service_id, accountId).first();
    if (!service) return json({ error: "Serviço não encontrado." }, 404);

    const start = new Date(data.starts_at);
    if (Number.isNaN(start.getTime())) return json({ error: "Data inválida." }, 400);
    const end = new Date(start.getTime() + service.duration_minutes * 60000);
    const startIso = start.toISOString(), endIso = end.toISOString();

    const conflict = await env.DB.prepare(`
      SELECT id FROM appointments
      WHERE account_id=? AND status != 'cancelled'
      AND starts_at < ? AND ends_at > ? LIMIT 1
    `).bind(accountId, endIso, startIso).first();
    if (conflict) return json({ error: "Este horário acabou de ser ocupado. Consulte outra opção." }, 409);

    const customerId = id();
    const existing = await env.DB.prepare("SELECT id FROM customers WHERE account_id=? AND phone=?")
      .bind(accountId, data.customer_phone).first();
    const finalCustomerId = existing?.id || customerId;
    if (!existing) {
      await env.DB.prepare("INSERT INTO customers (id,account_id,name,phone) VALUES (?,?,?,?)")
        .bind(customerId, accountId, data.customer_name.trim(), data.customer_phone.trim()).run();
    } else {
      await env.DB.prepare("UPDATE customers SET name=? WHERE id=? AND account_id=?")
        .bind(data.customer_name.trim(), finalCustomerId, accountId).run();
    }

    const appointmentId = id();
    await env.DB.prepare(`
      INSERT INTO appointments (id,account_id,customer_id,service_id,starts_at,ends_at,status,source)
      VALUES (?,?,?,?,?,?,?,'manual')
    `).bind(appointmentId, accountId, finalCustomerId, service.id, startIso, endIso, "confirmed").run();

    return json({ id: appointmentId, starts_at: startIso, ends_at: endIso, status: "confirmed" }, 201);
  }

  return json({ error: "Rota não encontrada." }, 404);
}

export default {
  async fetch(request, env) {
    try { return cors(await handle(request, env), request); }
    catch (error) {
      console.error("API error", error);
      return cors(json({ error: "Erro interno. Consulte os logs do Worker." }, 500), request);
    }
  }
};
