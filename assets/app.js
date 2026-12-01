// Leser data/*.json (generert av GitHub Actions) og tegner siden.

const KATEGORIER = {
  alle: { navn: "Alle", tags: null },
  ml: { navn: "ML & forskning", tags: ["ml", "forskning", "research", "deep-learning", "llm", "computer-vision", "nlp", "rl", "generative-ai"] },
  app: { navn: "Apper & web", tags: ["app", "web", "ios", "frontend", "on-device"] },
  mlops: { navn: "MLOps", tags: ["mlops", "infra", "deployment", "data", "pipeline"] },
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const trygUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

async function last(fil, reserve) {
  try {
    const r = await fetch(`data/${fil}`, { cache: "no-cache" });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch (e) {
    console.warn(`Kunne ikke laste ${fil}:`, e);
    return reserve;
  }
}

const passer = (tags, kat) => !KATEGORIER[kat].tags || (tags || []).some((t) => KATEGORIER[kat].tags.includes(String(t).toLowerCase()));
const tagListe = (liste) => (liste?.length ? `<ul class="tags">${liste.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "");

function streak(datoer) {
  const sett = new Set(datoer);
  const dag = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  if (!sett.has(iso(dag))) dag.setUTCDate(dag.getUTCDate() - 1); // dagens build kan mangle ennå
  let n = 0;
  while (sett.has(iso(dag))) { n++; dag.setUTCDate(dag.getUTCDate() - 1); }
  return n;
}

function tegnProfil(p) {
  document.getElementById("navn").textContent = p.navn;
  document.getElementById("rolle").textContent = p.rolle;
  document.getElementById("intro").textContent = p.intro;
  document.getElementById("lenker").innerHTML = (p.lenker || [])
    .filter((l) => trygUrl(l.url))
    .map((l) => `<a href="${esc(l.url)}">${esc(l.tekst)}</a>`).join("");
  document.title = `${p.navn} – ${p.rolle}`;
}

function tegnStats(prosjekter, daily) {
  const gjort = daily.filter((d) => d.status !== "planlagt");
  const verktoy = new Set(gjort.flatMap((d) => d.tools || []).map((t) => t.toLowerCase()));
  const tall = [
    ["Daily builds", gjort.length],
    ["Dager på rad", streak(gjort.map((d) => d.date))],
    ["Verktøy testet", verktoy.size],
    ["Prosjekter", prosjekter.length],
  ];
  document.getElementById("stats").innerHTML = tall.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
}

function tegnProsjekter(liste, kat) {
  const vis = liste.filter((p) => passer(p.tags, kat));
  document.getElementById("prosjekter").innerHTML = vis.map((p) => {
    const demo = trygUrl(p.demo), url = trygUrl(p.url);
    const meta = [p.language, p.stars ? `★ ${p.stars}` : ""].filter(Boolean).map(esc).join(" · ");
    return `<article class="kort">
      <h3>${esc(p.title)}</h3>
      <p>${esc(p.description)}</p>
      ${tagListe([...(p.tools || []), ...(p.tags || [])])}
      ${meta ? `<div class="meta mono">${meta}</div>` : ""}
      <div class="knapper">
        ${url ? `<a href="${esc(url)}">Kode →</a>` : ""}
        ${demo ? `<a href="${esc(demo)}">Demo →</a>` : ""}
      </div>
    </article>`;
  }).join("");
  document.getElementById("prosjekter-tom").hidden = vis.length > 0;
}

function tegnDaily(liste, kat) {
  const vis = liste.filter((d) => passer(d.tags, kat));
  document.getElementById("daily").innerHTML = vis.map((d) => {
    const demo = trygUrl(d.demo), url = trygUrl(d.url);
    return `<li data-status="${esc(d.status)}">
      <time datetime="${esc(d.date)}">${esc(d.date)}</time><span class="status ${esc(d.status)}">${esc(d.status)}</span>
      <h3>${url ? `<a href="${esc(url)}">${esc(d.title)}</a>` : esc(d.title)}</h3>
      <p>${esc(d.summary)}</p>
      ${tagListe(d.tools)}
      ${demo ? `<div class="knapper" style="margin-top:8px"><a href="${esc(demo)}">Åpne demo →</a></div>` : ""}
    </li>`;
  }).join("");
  document.getElementById("daily-tom").hidden = vis.length > 0;
}

function tegnFiltre(onVelg) {
  const el = document.getElementById("filtre");
  el.innerHTML = Object.entries(KATEGORIER)
    .map(([k, v]) => `<button type="button" data-kat="${k}" aria-pressed="${k === "alle"}">${v.navn}</button>`).join("");
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    el.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    onVelg(b.dataset.kat);
  });
}

const [profil, utvalgte, repos, daily] = await Promise.all([
  last("profil.json", {}),
  last("utvalgte.json", []),
  last("repos.json", []),
  last("daily.json", []),
]);

// Utvalgte først, deretter auto-hentede repoer som ikke allerede er med.
const sett = new Set(utvalgte.map((u) => u.url));
const prosjekter = [...utvalgte, ...repos.filter((r) => !sett.has(r.url))];
daily.sort((a, b) => String(b.date).localeCompare(String(a.date)));

if (profil.navn) tegnProfil(profil);
tegnStats(prosjekter, daily);
const visKat = (kat) => { tegnProsjekter(prosjekter, kat); tegnDaily(daily, kat); };
tegnFiltre(visKat);
visKat("alle");
