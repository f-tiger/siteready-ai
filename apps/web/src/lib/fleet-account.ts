export const HUB = "https://baipiaoji.com";
export const HOST = "siteready.agiscorecard.com";
export const SITE_NAME = "SiteReady AI";
export const VERSION = "fleet-account-20261012.1";
export const HEADER_VERSION = "fleet-header-20261012.1";
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const SESSION_COOKIE = "__Host-fleet_account";
export const FLOW_COOKIE = "__Host-fleet_flow";
export const SESSION_SECONDS = 30 * 86400;
export const ACCOUNT_LOCALES = ["zh", "en", "de", "fr", "it", "es", "nl"] as const;
export type AccountLocale = (typeof ACCOUNT_LOCALES)[number];

export function accountLocale(value?: string | null): AccountLocale {
  const code = typeof value === "string" ? value.toLowerCase().split("-")[0] : "";
  return (ACCOUNT_LOCALES as readonly string[]).includes(code) ? (code as AccountLocale) : "en";
}

export function publicReturnPath(value?: string | null): string | null {
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    !/^\/[A-Za-z0-9/._~%-]*$/.test(value) ||
    value.includes("//")
  ) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(value);
    const u = new URL(value, "https://fleet.invalid");
    if (
      u.origin !== "https://fleet.invalid" ||
      u.pathname !== value ||
      u.search ||
      u.hash ||
      /%[0-9a-f]{2}/i.test(decoded) ||
      /%(?:2f|5c)/i.test(value) ||
      /[\\?#\u0000-\u0020\u007f]/.test(decoded)
    ) {
      return null;
    }
    if (
      decoded.split("/").some(
        (part) =>
          /^(?:auth|api|analytics-assets|\.well-known|member|members|account|accounts|private|share|shared|delivery|download|downloads|packs-thanks|checkout|payment|receipt|order|orders|invoice|invoices|unlock|report|logout|login|register|unsubscribe|admin|go|out|redirect|embed|widget|widgets)(?:[.~-]|$)/i.test(
            part
          ) ||
          /^__(?:ci|probe|qa)/i.test(part) ||
          part === "." ||
          part === ".."
      )
    ) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function accountEntryURL(pathname?: string | null, lang?: string | null): string {
  const q = new URLSearchParams({
    next: publicReturnPath(pathname) || "/",
    lang: accountLocale(lang),
  });
  return `/auth/account?${q.toString()}`;
}

const b64 = (bytes: ArrayBuffer | Uint8Array): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export const randomToken = (): string => b64(crypto.getRandomValues(new Uint8Array(32)));

export const digestToken = async (value: string): Promise<string> =>
  b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

export const formatCookie = (name: string, value: string, age: number): string =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;

export function cookieValue(request: Request, name: string): string {
  const matches = (request.headers.get("cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(`${name}=`));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : "";
}

const escapeHtml = (s: unknown): string =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c
  );

export const PRIVATE_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

function privateResponse(
  body: BodyInit | null,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(body, {
    status,
    headers: { ...PRIVATE_HEADERS, ...extraHeaders },
  });
}

function privateJson(body: unknown, status = 200): Response {
  return privateResponse(JSON.stringify(body), status, {
    "Content-Type": "application/json; charset=utf-8",
  });
}

const ACCOUNT_COPY: Record<
  AccountLocale,
  [string, string, string, string, string]
> = {
  en: ["Free account", "Account", "Signed in: ", "Open account", "Opens in a new tab"],
  de: ["Gratis-Konto", "Konto", "Angemeldet: ", "Konto öffnen", "Öffnet einen neuen Tab"],
  fr: ["Compte gratuit", "Compte", "Connecté : ", "Ouvrir le compte", "Ouvre un nouvel onglet"],
  it: ["Account gratuito", "Account", "Accesso: ", "Apri account", "Si apre in una nuova scheda"],
  es: ["Cuenta gratis", "Cuenta", "Sesión: ", "Abrir cuenta", "Se abre en otra pestaña"],
  nl: ["Gratis account", "Account", "Ingelogd: ", "Account openen", "Opent in een nieuw tabblad"],
  zh: ["免费账户", "账户", "已登录：", "打开账户", "在新标签页打开"],
};

const PAGE_COPY: Record<
  AccountLocale,
  {
    title: string;
    back: string;
    create: string;
    start: string;
    intro: string;
    provider: string;
    form: string;
    preserve: string;
    privacy: string;
    manage: string;
    privacyLink: string;
    signed: string;
    signedNote: string;
    logout: string;
    logoutError: string;
    storageError: string;
    expired: string;
    retry: string;
    unavailable: string;
  }
> = {
  en: {
    title: "Free account",
    back: "Return to your previous page",
    create: "Create a free account or sign in",
    start: "Continue to your free account",
    intro: "Continue securely on baipiaoji.com.",
    provider:
      "Use email and password, or Google when available. New Google users also choose a display name and backup password.",
    form: "The registration form is in English.",
    preserve:
      "If you opened this page in a new tab, your original tab stays open. This account step does not save or transfer its inputs or results.",
    privacy:
      "BPJ provides the account service. Sign-in details are excluded from analytics. Registration does not subscribe you to marketing or grant paid access.",
    manage: "Manage BPJ account",
    privacyLink: "Privacy",
    signed: "Signed in as",
    signedNote:
      "Your free account signs you in to this site. Paid remediation packs and license keys remain independent.",
    logout: "Sign out of this site",
    logoutError: "Could not sign out. Please retry.",
    storageError: "Browser storage is unavailable. Your workspace was not changed.",
    expired: "The sign-in link has expired. Please start again.",
    retry: "Retry sign-in",
    unavailable: "The account service is temporarily unavailable. Please retry.",
  },
  zh: {
    title: "免费账户",
    back: "返回刚才的页面",
    create: "创建免费账户或登录",
    start: "继续注册或登录",
    intro: "前往 baipiaoji.com 安全完成登录。",
    provider: "可使用邮箱和密码，Google 可用时也可选择。Google 新用户仍需设置显示名和备用密码。",
    form: "注册表单使用中文。",
    preserve: "若通过新标签页进入，原标签页仍保留。本次账户操作不会保存或转移其中的输入或结果。",
    privacy: "账户服务由 BPJ 提供。登录资料不发送给统计服务；注册不会订阅营销邮件或获得付费权益。",
    manage: "管理 BPJ 账户",
    privacyLink: "隐私",
    signed: "已登录为",
    signedNote: "免费账户用于本站身份登录。付费修复包与许可证仍独立管理。",
    logout: "退出本站",
    logoutError: "暂时无法退出，请重试。",
    storageError: "浏览器存储不可用，原工作区未被更改。",
    expired: "登录链接已失效，请重新开始。",
    retry: "重新登录",
    unavailable: "账户服务暂时不可用，请稍后重试。",
  },
  de: {
    title: "Kostenloses Konto",
    back: "Zurück zur vorherigen Seite",
    create: "Kostenloses Konto erstellen oder anmelden",
    start: "Weiter zum kostenlosen Konto",
    intro: "Die sichere Anmeldung erfolgt auf baipiaoji.com.",
    provider:
      "E-Mail und Passwort sind möglich, Google bei Verfügbarkeit. Neue Google-Nutzer wählen zusätzlich einen Anzeigenamen und ein Ersatzpasswort.",
    form: "Das Registrierungsformular ist auf Englisch.",
    preserve:
      "Bei Öffnung in einem neuen Tab bleibt der ursprüngliche Tab erhalten. Dieser Kontoschritt speichert oder überträgt keine Eingaben oder Ergebnisse.",
    privacy:
      "BPJ stellt den Kontodienst bereit. Anmeldedaten gehen nicht an die Webanalyse. Die Registrierung aktiviert weder Werbemails noch kostenpflichtige Leistungen.",
    manage: "BPJ-Konto verwalten",
    privacyLink: "Datenschutz",
    signed: "Angemeldet als",
    signedNote: "Das kostenlose Konto meldet dich auf dieser Website an.",
    logout: "Von dieser Website abmelden",
    logoutError: "Abmeldung fehlgeschlagen. Bitte erneut versuchen.",
    storageError: "Der Browserspeicher ist nicht verfügbar.",
    expired: "Der Anmeldelink ist abgelaufen. Bitte neu beginnen.",
    retry: "Anmeldung erneut starten",
    unavailable: "Der Kontodienst ist vorübergehend nicht verfügbar. Bitte erneut versuchen.",
  },
  fr: {
    title: "Compte gratuit",
    back: "Revenir à la page précédente",
    create: "Créer un compte gratuit ou se connecter",
    start: "Continuer vers le compte gratuit",
    intro: "La connexion sécurisée se poursuit sur baipiaoji.com.",
    provider:
      "Utilisez une adresse e-mail et un mot de passe, ou Google si disponible. Les nouveaux utilisateurs Google choisissent aussi un nom affiché et un mot de passe de secours.",
    form: "Le formulaire d’inscription est en anglais.",
    preserve:
      "Si cette page s’ouvre dans un nouvel onglet, l’onglet d’origine reste ouvert. Cette étape ne sauvegarde ni ne transfère ses saisies ou résultats.",
    privacy:
      "BPJ fournit le service de compte. Les données de connexion ne sont pas envoyées aux statistiques. L’inscription n’active ni e-mails commerciaux ni accès payant.",
    manage: "Gérer le compte BPJ",
    privacyLink: "Confidentialité",
    signed: "Connecté en tant que",
    signedNote: "Le compte gratuit vous connecte à ce site.",
    logout: "Se déconnecter de ce site",
    logoutError: "Déconnexion impossible. Veuillez réessayer.",
    storageError: "Le stockage du navigateur est indisponible.",
    expired: "Le lien de connexion a expiré. Veuillez recommencer.",
    retry: "Réessayer la connexion",
    unavailable: "Le service de compte est temporairement indisponible. Veuillez réessayer.",
  },
  it: {
    title: "Account gratuito",
    back: "Torna alla pagina precedente",
    create: "Crea un account gratuito o accedi",
    start: "Continua con l’account gratuito",
    intro: "L’accesso sicuro continua su baipiaoji.com.",
    provider:
      "Usa email e password oppure Google, quando disponibile. I nuovi utenti Google scelgono anche un nome visualizzato e una password di riserva.",
    form: "Il modulo di registrazione è in inglese.",
    preserve:
      "Se questa pagina si apre in una nuova scheda, quella originale resta aperta. Questo passaggio non salva né trasferisce i dati inseriti o i risultati.",
    privacy:
      "BPJ fornisce il servizio account. I dati di accesso non vengono inviati alle statistiche. La registrazione non attiva email promozionali né servizi a pagamento.",
    manage: "Gestisci l’account BPJ",
    privacyLink: "Privacy",
    signed: "Accesso effettuato come",
    signedNote: "L’account gratuito consente l’accesso a questo sito.",
    logout: "Esci da questo sito",
    logoutError: "Impossibile uscire. Riprova.",
    storageError: "La memoria del browser non è disponibile.",
    expired: "Il link di accesso è scaduto. Ricomincia.",
    retry: "Riprova l’accesso",
    unavailable: "Il servizio account non è disponibile al momento. Riprova.",
  },
  es: {
    title: "Cuenta gratuita",
    back: "Volver a la página anterior",
    create: "Crear una cuenta gratuita o iniciar sesión",
    start: "Continuar con la cuenta gratuita",
    intro: "El acceso seguro continúa en baipiaoji.com.",
    provider:
      "Usa correo y contraseña, o Google cuando esté disponible. Los nuevos usuarios de Google también eligen un nombre visible y una contraseña de respaldo.",
    form: "El formulario de registro está en inglés.",
    preserve:
      "Si esta página se abre en una pestaña nueva, la original sigue abierta. Este paso no guarda ni transfiere sus datos o resultados.",
    privacy:
      "BPJ presta el servicio de cuentas. Los datos de acceso no se envían a las estadísticas. El registro no activa mensajes comerciales ni acceso de pago.",
    manage: "Gestionar la cuenta BPJ",
    privacyLink: "Privacidad",
    signed: "Sesión iniciada como",
    signedNote: "La cuenta gratuita permite iniciar sesión en este sitio.",
    logout: "Cerrar sesión en este sitio",
    logoutError: "No se pudo cerrar la sesión. Vuelve a intentarlo.",
    storageError: "El almacenamiento del navegador no está disponible.",
    expired: "El enlace de acceso ha caducado. Empieza de nuevo.",
    retry: "Reintentar el acceso",
    unavailable: "El servicio de cuentas no está disponible temporalmente. Vuelve a intentarlo.",
  },
  nl: {
    title: "Gratis account",
    back: "Terug naar de vorige pagina",
    create: "Maak een gratis account of log in",
    start: "Doorgaan naar het gratis account",
    intro: "Veilig inloggen gaat verder op baipiaoji.com.",
    provider:
      "Gebruik e-mail en een wachtwoord, of Google wanneer beschikbaar. Nieuwe Google-gebruikers kiezen ook een weergavenaam en een reservewachtwoord.",
    form: "Het registratieformulier is in het Engels.",
    preserve:
      "Bij openen in een nieuw tabblad blijft het oorspronkelijke tabblad open. Deze accountstap slaat de invoer of resultaten niet op en draagt ze niet over.",
    privacy:
      "BPJ verzorgt de accountdienst. Inloggegevens worden niet naar statistiekdiensten gestuurd. Registratie activeert geen marketingmails of betaalde toegang.",
    manage: "BPJ-account beheren",
    privacyLink: "Privacy",
    signed: "Ingelogd als",
    signedNote: "Het gratis account geeft toegang tot deze website.",
    logout: "Uitloggen op deze website",
    logoutError: "Uitloggen is niet gelukt. Probeer het opnieuw.",
    storageError: "Browseropslag is niet verfügbar.",
    expired: "De inloglink is verlopen. Begin opnieuw.",
    retry: "Opnieuw inloggen",
    unavailable: "De accountdienst is tijdelijk niet beschikbaar. Probeer het opnieuw.",
  },
};

const FLEET_CSS = `.fleet-account-page{box-sizing:border-box;max-width:580px;margin:8vh auto;padding:24px;font:16px/1.65 system-ui,sans-serif;color:#172033;background:#fff}.fleet-account-page h1{font-size:28px}.fleet-account-page button,.fleet-account-page .fleet-button{display:inline-block;margin:4px 4px 4px 0;padding:12px 18px;border:1px solid #172033;border-radius:8px;background:#172033;color:#fff;cursor:pointer;font:inherit;text-decoration:none}.fleet-account-page a{overflow-wrap:anywhere}.fleet-account-page button:disabled{opacity:.55}.fleet-account-page .fleet-muted{font-size:14px;color:#505b6e}.fleet-account-page [hidden]{display:none!important}`;

const FLEET_JS = `const note=document.getElementById('fleet-status');const logout=document.getElementById('fleet-logout');if(logout)logout.onclick=async()=>{logout.disabled=true;try{const r=await fetch('/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});const j=await r.json();if(!r.ok||!j.ok)throw Error();location.replace(logout.dataset.return);}catch{note.textContent=note.dataset.logoutError;logout.disabled=false;}};`;

export const NAV_SCRIPT = `(()=>{
const links=[...document.querySelectorAll('.fleet-account-entry a')];if(!links.length)return;
const ACCOUNT_LOCALES=${JSON.stringify(ACCOUNT_LOCALES)};
const accountLocale=(value)=>{const code=typeof value==='string'?value.toLowerCase().split('-')[0]:'';return ACCOUNT_LOCALES.includes(code)?code:'en';};
const publicReturnPath=(value)=>{if(typeof value!=='string'||value.length>512||!/^\\/[A-Za-z0-9/._~%-]*$/.test(value)||value.includes('//'))return null;try{const decoded=decodeURIComponent(value),u=new URL(value,'https://fleet.invalid');if(u.origin!=='https://fleet.invalid'||u.pathname!==value||u.search||u.hash||/%[0-9a-f]{2}/i.test(decoded)||/%(?:2f|5c)/i.test(value)||/[\\\\?#\\u0000-\\u0020\\u007f]/.test(decoded))return null;if(decoded.split('/').some(part=>/^(?:auth|api|analytics-assets|\\.well-known|member|members|account|accounts|private|share|shared|delivery|download|downloads|packs-thanks|checkout|payment|receipt|order|orders|invoice|invoices|unlock|report|logout|login|register|unsubscribe|admin|go|out|redirect|embed|widget|widgets)(?:[.~-]|$)/i.test(part)||/^__(?:ci|probe|qa)/i.test(part)||part==='.'||part==='..'))return null;return value;}catch{return null;}};
const accountEntryURL=(pathname,lang)=>{const q=new URLSearchParams({next:publicReturnPath(pathname)||'/',lang:accountLocale(lang)});return '/auth/account?'+q;};
const lang=accountLocale(document.documentElement.lang);const copy=${JSON.stringify(ACCOUNT_COPY)}[lang];let pending=false,last=0;
function context(a){a.setAttribute('href',accountEntryURL(location.pathname,lang));a.target='_blank';a.rel='nofollow noopener noreferrer';a.setAttribute('data-fleet-account-entry','');}
for(const a of links){context(a);a.addEventListener('click',()=>context(a));}
function show(user,unknown=false){for(const a of links){context(a);a.textContent=user?'✓ '+user.username:unknown?copy[1]:copy[0];a.title=(user?copy[2]+user.username+' · ':'')+copy[4];a.setAttribute('aria-label',(user?copy[2]+user.username+', '+copy[3]:a.textContent)+', '+copy[4]);}}
async function refresh(force=false){if(pending||(!force&&Date.now()-last<15000))return;pending=true;last=Date.now();try{const r=await fetch('/auth/status',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error();const j=await r.json();if(!j.ok)throw Error();show(j.user);}catch{show(null,true);}finally{pending=false;}}
refresh(true);window.addEventListener('focus',()=>refresh());window.addEventListener('pageshow',e=>{if(e.persisted)refresh(true);});
})();`;

interface FlowContext {
  next: string;
  lang: AccountLocale;
  state?: string;
  verifier?: string;
}

const defaultContext = (): FlowContext => ({ next: "/", lang: "en" });

function requestContext(url: URL): FlowContext {
  return {
    next:
      url.searchParams.getAll("next").length === 1
        ? publicReturnPath(url.searchParams.get("next")) || "/"
        : "/",
    lang:
      url.searchParams.getAll("lang").length === 1
        ? accountLocale(url.searchParams.get("lang"))
        : "en",
  };
}

function readFlow(request: Request): (FlowContext & { state: string; verifier: string }) | null {
  const raw = cookieValue(request, FLOW_COOKIE);
  if (raw.length > 2048) return null;
  const parts = raw.split(".");
  if (![2, 3].includes(parts.length) || !parts.slice(0, 2).every((v) => TOKEN.test(v))) {
    return null;
  }
  if (parts.length === 2) {
    return { state: parts[0], verifier: parts[1], ...defaultContext() };
  }
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(parts[2])) return null;
    const decodedBytes = Uint8Array.from(
      atob(parts[2].replaceAll("-", "+").replaceAll("_", "/")),
      (c) => c.charCodeAt(0)
    );
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decodedBytes));
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      publicReturnPath(value[0]) !== value[0] ||
      accountLocale(value[1]) !== value[1]
    ) {
      return null;
    }
    return { state: parts[0], verifier: parts[1], next: value[0], lang: value[1] };
  } catch {
    return null;
  }
}

const startURL = (context: FlowContext): string =>
  accountEntryURL(context.next, context.lang).replace("/auth/account?", "/auth/google?");

function renderAccountPage(context: FlowContext, body: string, status = 200): Response {
  const t = PAGE_COPY[context.lang];
  const pre = context.lang === "zh" ? "" : "/en";
  return privateResponse(
    `<!doctype html><html lang="${context.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(t.title)} · ${escapeHtml(SITE_NAME)}</title><link rel="stylesheet" href="/auth/fleet.css"><script src="/auth/fleet.js" defer></script></head><body><main class="fleet-account-page"><a data-fleet-return href="${escapeHtml(context.next)}">← ${escapeHtml(t.back)}</a><h1>${escapeHtml(t.title)} · ${escapeHtml(SITE_NAME)}</h1>${body}<p id="fleet-status" role="status" data-storage-error="${escapeHtml(t.storageError)}" data-logout-error="${escapeHtml(t.logoutError)}"></p><p class="fleet-muted">${escapeHtml(t.privacy)}</p><a href="${HUB}${pre}/account">${escapeHtml(t.manage)}</a> · <a href="${HUB}${pre}/privacy">${escapeHtml(t.privacyLink)}</a></main></body></html>`,
    status,
    {
      "Content-Type": "text/html; charset=utf-8",
      "X-Fleet-Account-Version": VERSION,
    }
  );
}

interface HubResponse {
  ok: boolean;
  token?: string;
  user?: { id: string; username: string; email?: string | null };
}

async function callHub(
  action: "exchange" | "session" | "logout",
  values: Record<string, string> = {},
  token?: string,
  fetcher: typeof fetch = fetch
): Promise<HubResponse> {
  const r = await fetcher(`${HUB}/api/account-fleet`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ action, host: HOST, ...values }),
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
  const body = (await r.json()) as HubResponse;
  if (!r.ok || !body.ok) {
    throw Object.assign(new Error("Account service unavailable"), { status: r.status });
  }
  return body;
}

export async function handleFleetAccountRequest(
  request: Request,
  slug: string[],
  fetcher: typeof fetch = fetch
): Promise<Response> {
  const url = new URL(request.url);
  const sub = slug.join("/");
  const p = `/auth/${sub}`;

  // Allow localhost in local dev/e2e while enforcing exact HTTPS origin on production host.
  const isLocalDev =
    (url.hostname === "localhost" || url.hostname === "127.0.0.1") &&
    process.env.NODE_ENV !== "production";
  if (!isLocalDev && url.origin !== `https://${HOST}`) {
    return privateJson({ error: "https_required" }, 403);
  }

  if (p === "/auth/fleet.css" && ["GET", "HEAD"].includes(request.method)) {
    return privateResponse(request.method === "HEAD" ? null : FLEET_CSS, 200, {
      "Content-Type": "text/css; charset=utf-8",
    });
  }
  if (p === "/auth/fleet.js" && ["GET", "HEAD"].includes(request.method)) {
    return privateResponse(request.method === "HEAD" ? null : FLEET_JS, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
    });
  }
  if (p === "/auth/nav.js" && ["GET", "HEAD"].includes(request.method)) {
    return privateResponse(request.method === "HEAD" ? null : NAV_SCRIPT, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
    });
  }

  if (!["/auth/account", "/auth/google", "/auth/callback", "/auth/logout", "/auth/status"].includes(p)) {
    return privateJson({ error: "not_found" }, 404);
  }

  const flow = p === "/auth/callback" ? readFlow(request) : null;
  const context = p === "/auth/callback" ? flow || defaultContext() : requestContext(url);
  const t = PAGE_COPY[context.lang];

  if (request.method === "HEAD" && p === "/auth/account") {
    const out = renderAccountPage(context, "");
    return new Response(null, { status: out.status, headers: out.headers });
  }

  if (request.method !== (p === "/auth/logout" ? "POST" : "GET")) {
    return privateJson({ error: "method_not_allowed" }, 405);
  }

  try {
    if (p === "/auth/google") {
      const state = randomToken();
      const verifier = randomToken();
      const target = new URL(context.lang === "zh" ? "/account" : "/en/account", HUB);
      target.searchParams.set("fleet", HOST);
      target.searchParams.set("state", state);
      target.searchParams.set("challenge", await digestToken(verifier));
      target.searchParams.set("lang", context.lang);
      const encoded = b64(new TextEncoder().encode(JSON.stringify([context.next, context.lang])));
      return privateResponse(null, 303, {
        Location: target.href,
        "Set-Cookie": formatCookie(FLOW_COOKIE, `${state}.${verifier}.${encoded}`, 900),
      });
    }

    if (p === "/auth/callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (
        !flow ||
        !TOKEN.test(code || "") ||
        state !== flow.state ||
        url.searchParams.getAll("state").length !== 1 ||
        url.searchParams.getAll("code").length !== 1
      ) {
        return renderAccountPage(
          context,
          `<p>${escapeHtml(t.expired)}</p><a data-fleet-start href="${escapeHtml(startURL(context))}">${escapeHtml(t.retry)}</a>`,
          400
        );
      }
      const session = await callHub("exchange", { code: code!, verifier: flow.verifier }, undefined, fetcher);
      if (!TOKEN.test(session.token || "")) {
        throw new Error("Invalid account response");
      }
      const out = privateResponse(null, 303, { Location: context.next });
      out.headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, session.token!, SESSION_SECONDS));
      out.headers.append("Set-Cookie", formatCookie(FLOW_COOKIE, "", 0));
      return out;
    }

    const token = cookieValue(request, SESSION_COOKIE);

    if (p === "/auth/logout") {
      if (
        request.headers.get("Origin") !== url.origin ||
        request.headers.get("Sec-Fetch-Site") === "cross-site"
      ) {
        return privateJson({ error: "origin_rejected" }, 403);
      }
      if (TOKEN.test(token)) {
        try {
          await callHub("logout", {}, token, fetcher);
        } catch (err) {
          if ((err as { status?: number })?.status !== 401) throw err;
        }
      }
      const out = privateJson({ ok: true });
      out.headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, "", 0));
      return out;
    }

    let user: { username: string; email?: string | null } | null = null;
    let expired = false;
    if (TOKEN.test(token)) {
      try {
        user = (await callHub("session", {}, token, fetcher)).user || null;
      } catch (err) {
        if ((err as { status?: number })?.status !== 401) throw err;
        expired = true;
      }
    }

    if (p === "/auth/status") {
      const out = privateJson({ ok: true, user: user ? { username: user.username } : null });
      if (expired) out.headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, "", 0));
      return out;
    }

    const bodyHtml = user
      ? `<p>${escapeHtml(t.signed)} <strong>${escapeHtml(user.username)}</strong></p><p>${escapeHtml(user.email || "")}</p><p>${escapeHtml(t.signedNote)}</p><a data-fleet-return class="fleet-button" href="${escapeHtml(context.next)}">${escapeHtml(t.back)}</a> <button id="fleet-logout" data-return="${escapeHtml(accountEntryURL(context.next, context.lang))}" type="button">${escapeHtml(t.logout)}</button>`
      : `<h2>${escapeHtml(t.create)}</h2><p>${escapeHtml(t.intro)}</p><a data-fleet-start class="fleet-button" href="${escapeHtml(startURL(context))}">${escapeHtml(t.start)}</a><p>${escapeHtml(t.provider)}</p><p>${escapeHtml(t.form)}</p><p class="fleet-muted">${escapeHtml(t.preserve)}</p>`;
    const out = renderAccountPage(context, bodyHtml, 200);
    if (expired) out.headers.append("Set-Cookie", formatCookie(SESSION_COOKIE, "", 0));
    return out;
  } catch {
    if (p === "/auth/status") {
      return privateJson({ ok: false, error: "unavailable" }, 503);
    }
    return renderAccountPage(
      context,
      `<p>${escapeHtml(t.unavailable)}</p><a href="${escapeHtml(accountEntryURL(context.next, context.lang))}">${escapeHtml(t.retry)}</a>`,
      503
    );
  }
}
