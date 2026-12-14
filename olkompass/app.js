// Ølkompass: GPS + compass that points to the nearest/cheapest beer.
// The UI text is Norwegian on purpose: the app is for people looking for beer in Oslo.
(() => {
  const { rank, smooth, angleDiff, formatDistance, parseRadius, nextRadius, radiusLabel } = window.Ranking;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  // Fallback position if GPS is off or denied: Oslo Central Station.
  const OSLO_S = { lat: 59.9111, lng: 10.7528 };
  const KEYS = {
    mode: "olkompass-mode",
    rank: "olkompass-rank",
    nokPerMin: "olkompass-nok-per-min",
    favorites: "olkompass-favorites",
    favoritesOnly: "olkompass-favorites-only",
    myPrices: "olkompass-guinness-prices",
    ownPubs: "olkompass-own-pubs",
    radius: "olkompass-radius",
  };

  migrateStorage();

  const state = {
    mode: oneOf(localStorage.getItem(KEYS.mode), ["lager", "guinness"]),
    rank: oneOf(localStorage.getItem(KEYS.rank), ["value", "cheapest", "nearest"]),
    nokPerMin: Number(localStorage.getItem(KEYS.nokPerMin) ?? 3),
    favorites: new Set(readJson(KEYS.favorites, [])),
    favoritesOnly: localStorage.getItem(KEYS.favoritesOnly) === "1",
    radius: parseRadius(localStorage.getItem(KEYS.radius)), // metres, 0 = no limit
    myPrices: readJson(KEYS.myPrices, {}),
    pos: null,
    posSource: null,
    heading: null, // the phone's heading (degrees from north), null = unknown
    selected: 0,
    data: { lager: [], guinness: [] },
    meta: {},
    list: [],
    shownNeedle: 0,
    shownDial: 0,
    arrived: false,
  };

  function oneOf(value, allowed) {
    return allowed.includes(value) ? value : allowed[0];
  }

  function readJson(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  /**
   * One-time move of settings saved by older versions, which used Norwegian
   * storage keys and values, so nobody loses their favourites or saved pubs.
   */
  function migrateStorage() {
    const old = (k) => localStorage.getItem(k);
    const move = (from, to, convert = (v) => v) => {
      const v = old(from);
      if (v === null) return;
      if (localStorage.getItem(to) === null) localStorage.setItem(to, convert(v));
      localStorage.removeItem(from);
    };
    const json = (fn) => (v) => { try { return JSON.stringify(fn(JSON.parse(v))); } catch { return v; } };
    move("olkompass-modus", KEYS.mode, (v) => (v === "pils" ? "lager" : v));
    move("olkompass-rang", KEYS.rank, (v) => ({ verdi: "value", billigst: "cheapest", naermest: "nearest" })[v] || v);
    move("olkompass-krmin", KEYS.nokPerMin);
    move("olkompass-favoritter", KEYS.favorites);
    move("olkompass-barefav", KEYS.favoritesOnly);
    move("olkompass-guinness-priser", KEYS.myPrices, json((prices) =>
      Object.fromEntries(Object.entries(prices || {}).map(([id, p]) => [id, { price: p.pris ?? p.price, date: p.dato ?? p.date }]))));
    move("olkompass-guinness", KEYS.ownPubs, json((pubs) =>
      (pubs || []).map((u) => ({
        id: u.id, name: u.navn ?? u.name, price_half_litre: u.pris_halvliter ?? u.price_half_litre,
        lat: u.lat, lng: u.lng, own: true, checked: u.sjekket ?? u.checked,
      }))));
  }

  // ---------- Data ----------
  async function loadData() {
    const [bars, guinness] = await Promise.all([
      fetch("data/bars.json").then((r) => r.json()),
      fetch("data/guinness.json").then((r) => r.json()).catch(() => ({ venues: [] })),
    ]);
    state.meta = bars;
    state.data.lager = bars.venues;
    // Guinness: hand-made list + places in Pilsguiden where the cheapest beer is Guinness + your own entries.
    const fromPilsguiden = bars.venues.filter((u) => /guinness/i.test(u.beer || ""));
    state.data.guinness = [...guinness.venues, ...fromPilsguiden, ...ownPubs()];
    const fetched = bars.fetched ? new Date(bars.fetched).toLocaleDateString("no-NO", { day: "numeric", month: "long", year: "numeric" }) : null;
    $("source").textContent = bars.sample_data
      ? "Viser eksempeldata (fiktive barer). Ekte priser kommer når dataene er hentet."
      : `${bars.venues.length} utesteder i Oslo, priser hentet ${fetched}.`;
  }

  function ownPubs() {
    try {
      return JSON.parse(localStorage.getItem(KEYS.ownPubs) || "[]");
    } catch {
      return [];
    }
  }

  // ---------- Position ----------
  function startGps() {
    const demo = params.get("pos");
    if (demo) {
      const [lat, lng] = demo.split(",").map(Number);
      setPos({ lat, lng }, "demo");
      return;
    }
    if (!("geolocation" in navigator)) return setPos(OSLO_S, "fallback");
    navigator.geolocation.watchPosition(
      (p) => setPos({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }, "gps"),
      () => { if (!state.pos) setPos(OSLO_S, "fallback"); },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  }

  function setPos(pos, source) {
    const firstTime = !state.pos;
    state.pos = pos;
    state.posSource = source;
    updateList(firstTime);
  }

  // ---------- Compass ----------
  let hasAbsolute = false;
  const sensor = { abs: 0, rel: 0, ios: 0, empty: 0, last: null };
  const DEBUG = params.has("debug");

  let listening = false;
  function listen() {
    if (listening) return;
    listening = true;
    $("start").hidden = true;
    window.addEventListener("deviceorientationabsolute", (e) => { hasAbsolute = true; onOrientation(e); }, true);
    window.addEventListener("deviceorientation", onOrientation, true);
    setTimeout(diagnose, 3000);
  }

  // The compass is on by default. Where a permission prompt is required (iOS),
  // first try silently (works if access was granted before), otherwise the
  // first tap anywhere on the page turns it on.
  function autoStartCompass() {
    const DOE = window.DeviceOrientationEvent;
    if (!DOE || typeof DOE.requestPermission !== "function" || !window.isSecureContext) {
      startCompass();
      return;
    }
    const armFirstTap = () => {
      const onTap = () => {
        document.removeEventListener("touchend", onTap, true);
        document.removeEventListener("click", onTap, true);
        if (!listening) startCompass();
      };
      document.addEventListener("touchend", onTap, true);
      document.addEventListener("click", onTap, true);
    };
    DOE.requestPermission()
      .then((answer) => { if (answer === "granted") listen(); else armFirstTap(); })
      .catch(armFirstTap);
  }

  function startCompass() {
    const DOE = window.DeviceOrientationEvent;
    $("start").hidden = true;
    if (navigator.vibrate) navigator.vibrate(15);
    if (!window.isSecureContext) {
      state.compassInfo = "Kompasset krever https. Åpne siden med https:// foran adressen.";
      return;
    }
    if (!DOE) {
      state.compassInfo = "Nettleseren støtter ikke kompass. Pila viser retning med nord rett opp.";
      return;
    }
    if (typeof DOE.requestPermission === "function") {
      // iOS (and newer Chrome) wants a user tap before we're allowed in.
      DOE.requestPermission().then((answer) => {
        if (answer === "granted") listen();
        else state.compassInfo = "Fikk ikke tilgang til bevegelse. Gi tilgang i nettleserens innstillinger og last siden på nytt.";
      }).catch(() => listen()); // some browsers throw even though they send data anyway
    } else {
      listen();
    }
  }

  function diagnose() {
    if (state.heading != null) return;
    if (sensor.rel && !sensor.abs && !sensor.ios) {
      state.compassInfo = "Telefonen sender bare relativ retning, ikke kompassretning. Prøv Chrome eller Safari.";
    } else if (!sensor.rel && !sensor.abs && !sensor.ios) {
      // no usable values (only empty events, or none at all)
      state.compassInfo = "Telefonen sender ingen bevegelsesdata. Sjekk at bevegelsessensorer er tillatt for siden (Android: nettstedsinnstillinger, iPhone: last siden på nytt og trykk Tillat).";
    } else {
      state.compassInfo = "Kompasset gir ingen verdier ennå. Prøv å bevege telefonen i en åttetall-bevegelse.";
    }
  }

  function onOrientation(e) {
    sensor.last = { type: e.type, alpha: e.alpha, absolute: e.absolute, ios: e.webkitCompassHeading };
    if (typeof e.alpha !== "number" && typeof e.webkitCompassHeading !== "number") {
      sensor.empty++; // event without values: the sensor is blocked or missing
      return;
    }
    let h = null;
    if (typeof e.webkitCompassHeading === "number" && !Number.isNaN(e.webkitCompassHeading)) {
      sensor.ios++;
      h = e.webkitCompassHeading; // iOS: already degrees from magnetic north
    } else if (e.absolute || e.type === "deviceorientationabsolute") {
      sensor.abs++;
      if (e.type === "deviceorientation" && hasAbsolute) return; // use the absolute one when it exists
      h = 360 - e.alpha;
    } else {
      sensor.rel++;
      return; // relative orientation says nothing about north
    }
    const screenAngle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    state.heading = smooth(state.heading, (h + screenAngle + 360) % 360, 0.25);
    state.compassInfo = null;
  }

  function showDebug() {
    let el = $("debug");
    if (!el) {
      el = document.createElement("pre");
      el.id = "debug";
      el.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:9;margin:0;padding:8px;font:11px/1.3 monospace;background:#000c;color:#9f9;border-radius:8px;max-width:95vw;white-space:pre-wrap";
      document.body.append(el);
    }
    const DOE = window.DeviceOrientationEvent;
    el.textContent = [
      `https: ${window.isSecureContext}  DOE: ${!!DOE}  requestPermission: ${!!(DOE && DOE.requestPermission)}`,
      `events abs/rel/ios/empty: ${sensor.abs}/${sensor.rel}/${sensor.ios}/${sensor.empty}`,
      `last: ${JSON.stringify(sensor.last)}`,
      `heading: ${state.heading == null ? "unknown" : state.heading.toFixed(1)}  pos: ${state.posSource}`,
    ].join("\n");
  }

  // ---------- Ranking and display ----------
  function updateList(reset) {
    if (!state.pos) return;
    const previousId = state.list[state.selected]?.id;
    let source = state.data[state.mode];
    if (state.mode === "guinness") {
      source = source.map((u) => {
        const mine = state.myPrices[u.id];
        return mine ? { ...u, price_half_litre: mine.price, ownPrice: true, checked: mine.date } : u;
      });
    }
    if (state.favoritesOnly) source = source.filter((u) => state.favorites.has(String(u.id)));
    state.list = rank(source, state.pos, { mode: state.rank, nokPerMin: state.nokPerMin, maxMetres: state.radius });
    const idx = reset ? -1 : state.list.findIndex((r) => r.id === previousId);
    state.selected = idx >= 0 ? idx : 0;
    showTarget();
    showTopList();
  }

  function priceText(r) {
    if (!r.knownPrice) return "Pris ukjent";
    return `${r.price_half_litre} kr`;
  }

  function showTarget() {
    const r = state.list[state.selected];
    $("price-form").hidden = true;
    $("fav").hidden = !r;
    $("edit-price").hidden = !r || state.mode !== "guinness";
    const wider = nextRadius(state.radius);
    $("widen").hidden = !!r || wider == null || (state.favoritesOnly && state.favorites.size === 0);
    if (wider != null) $("widen").textContent = wider ? `Utvid til ${radiusLabel(wider)}` : "Vis alle avstander";
    if (!r) {
      const within = state.radius ? ` innen ${radiusLabel(state.radius)}` : "";
      $("target-name").textContent = state.favoritesOnly && state.favorites.size === 0
        ? "Ingen favoritter ennå. Slå av «Bare favoritter» og trykk ☆ på en bar."
        : state.favoritesOnly ? `Ingen favoritter${within}.`
        : state.mode === "guinness" ? `Ingen Guinness-puber${within}.` : `Ingen barer${within}.`;
      $("target-price").textContent = "";
      $("target-details").textContent = "";
      $("target-rank").textContent = "";
      return;
    }
    $("target-rank").textContent = `#${state.selected + 1} av ${state.list.length}`;
    $("target-name").textContent = r.name;
    const size = r.size && r.size !== 0.5 ? ` (${r.price} kr for ${String(r.size).replace(".", ",")} l)` : "";
    const unit = state.mode === "guinness" ? " per pint" : " per halvliter";
    $("target-price").innerHTML = `<strong>${priceText(r)}</strong>${r.knownPrice ? unit : ""}${size}`;
    const isFav = state.favorites.has(String(r.id));
    $("fav").textContent = isFav ? "★ Favoritt" : "☆ Favoritt";
    $("fav").setAttribute("aria-pressed", String(isFav));
    $("edit-price").textContent = r.knownPrice ? "Endre pris" : "Legg inn pris";
    const parts = [`${formatDistance(r.metres)}`, `ca. ${Math.max(1, Math.round(r.min))} min å gå`];
    if (r.beer) parts.push(r.beer);
    if (r.own) parts.push("lagret av deg");
    if (r.ownPrice) parts.push("din pris");
    else if (r.source && r.knownPrice) parts.push(`pris fra ${r.source}`);
    $("target-details").textContent = parts.join(" · ") + (r.note ? `. ${r.note}` : "");
  }

  function showTopList() {
    const ol = $("top-list");
    ol.replaceChildren(
      ...state.list.slice(0, 8).map((r, i) => {
        const li = document.createElement("li");
        li.className = i === state.selected ? "selected" : "";
        const button = document.createElement("button");
        button.type = "button";
        button.innerHTML = `<span class="name"></span><span class="numbers">${priceText(r)} · ${formatDistance(r.metres)}</span>`;
        button.querySelector(".name").textContent = (state.favorites.has(String(r.id)) ? "★ " : "") + r.name;
        button.addEventListener("click", () => { state.selected = i; showTarget(); showTopList(); });
        li.append(button);
        return li;
      }),
    );
  }

  function status(text) {
    const el = $("compass-status");
    if (el.textContent !== text) el.textContent = text;
  }

  // Animation loop: rotate the dial with the phone's heading and the needle towards the target.
  function draw() {
    const r = state.list[state.selected];
    const phone = state.heading ?? 0;
    const targetDial = -phone;
    const targetNeedle = r ? r.bearing - phone : 0;
    state.shownDial += angleDiff(state.shownDial, targetDial) * 0.3;
    state.shownNeedle += angleDiff(state.shownNeedle, targetNeedle) * 0.15;
    $("scale").setAttribute("transform", `rotate(${state.shownDial})`);
    $("needle").setAttribute("transform", `rotate(${state.shownNeedle})`);

    if (r) {
      const arrived = r.metres < 30;
      if (arrived && !state.arrived && navigator.vibrate) navigator.vibrate([80, 60, 80]);
      state.arrived = arrived;
      if (arrived) status("Du er framme. Skål! 🍻");
      else if (state.heading == null && state.compassInfo) status(state.compassInfo);
      else if (state.heading == null && !$("start").hidden) status("Trykk hvor som helst for å slå på kompasset.");
      else if (state.posSource === "fallback") status("Fant ikke posisjonen din, så jeg regner fra Oslo S.");
      else if (state.posSource === "demo") status("Demo-posisjon fra lenken.");
      else if (state.heading == null) status(state.compassInfo || "Uten kompass peker pila med nord rett opp.");
      else status("");
    }
    if (DEBUG) showDebug();
    requestAnimationFrame(draw);
  }

  function drawScale() {
    const g = $("scale");
    const ns = "http://www.w3.org/2000/svg";
    for (let v = 0; v < 360; v += 5) {
      const l = document.createElementNS(ns, "line");
      const length = v % 90 === 0 ? 16 : v % 30 === 0 ? 11 : 5;
      l.setAttribute("x1", 0); l.setAttribute("x2", 0);
      l.setAttribute("y1", -142); l.setAttribute("y2", -142 + length);
      l.setAttribute("class", v % 30 === 0 ? "tick major" : "tick");
      l.setAttribute("transform", `rotate(${v})`);
      g.append(l);
    }
    // Norwegian compass letters: Ø = øst (east), V = vest (west).
    [["N", 0], ["Ø", 90], ["S", 180], ["V", 270]].forEach(([letter, v]) => {
      const t = document.createElementNS(ns, "text");
      t.textContent = letter;
      t.setAttribute("class", letter === "N" ? "direction north" : "direction");
      t.setAttribute("transform", `rotate(${v}) translate(0,-108)`);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("dominant-baseline", "middle");
      g.append(t);
    });
  }

  // ---------- Controls ----------
  function setMode(mode) {
    state.mode = mode;
    localStorage.setItem(KEYS.mode, mode);
    document.body.dataset.mode = mode;
    document.querySelectorAll(".mode button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    updateList(true);
  }

  function setRank(r) {
    state.rank = r;
    localStorage.setItem(KEYS.rank, r);
    document.querySelectorAll(".ranking button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rank === r)));
    $("time-value").hidden = r !== "value";
    updateList(true);
  }

  function setRadius(m) {
    state.radius = parseRadius(String(m));
    localStorage.setItem(KEYS.radius, String(state.radius));
    document.querySelectorAll(".radius button").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.radius) === state.radius)));
    updateList(true);
  }

  function step(n) {
    if (!state.list.length) return;
    state.selected = (state.selected + n + state.list.length) % state.list.length;
    showTarget();
    showTopList();
  }

  function wireControls() {
    document.querySelectorAll(".mode button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
    document.querySelectorAll(".ranking button").forEach((b) => b.addEventListener("click", () => setRank(b.dataset.rank)));
    document.querySelectorAll(".radius button").forEach((b) => b.addEventListener("click", () => setRadius(b.dataset.radius)));
    $("widen").addEventListener("click", () => { const w = nextRadius(state.radius); if (w != null) setRadius(w); });
    $("prev").addEventListener("click", () => step(-1));
    $("next").addEventListener("click", () => step(1));
    $("start").addEventListener("click", startCompass);

    $("fav").addEventListener("click", () => {
      const r = state.list[state.selected];
      if (!r) return;
      const id = String(r.id);
      if (state.favorites.has(id)) state.favorites.delete(id);
      else state.favorites.add(id);
      localStorage.setItem(KEYS.favorites, JSON.stringify([...state.favorites]));
      if (navigator.vibrate) navigator.vibrate(10);
      updateList(false);
    });

    const favoritesOnly = $("favorites-only");
    favoritesOnly.checked = state.favoritesOnly;
    favoritesOnly.addEventListener("change", () => {
      state.favoritesOnly = favoritesOnly.checked;
      localStorage.setItem(KEYS.favoritesOnly, favoritesOnly.checked ? "1" : "0");
      updateList(true);
    });

    $("edit-price").addEventListener("click", () => {
      const r = state.list[state.selected];
      if (!r) return;
      $("price-input").value = r.knownPrice ? r.price_half_litre : "";
      $("price-form").hidden = false;
      $("price-input").focus();
    });
    $("price-cancel").addEventListener("click", () => { $("price-form").hidden = true; });
    $("price-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const r = state.list[state.selected];
      const price = Number($("price-input").value);
      if (!r || !(price >= 20 && price <= 400)) return;
      state.myPrices[r.id] = { price, date: new Date().toISOString().slice(0, 10) };
      localStorage.setItem(KEYS.myPrices, JSON.stringify(state.myPrices));
      // pubs you saved yourself with «Lagre her» get the price updated too
      const own = ownPubs();
      const hit = own.find((u) => u.id === r.id);
      if (hit) { hit.price_half_litre = price; localStorage.setItem(KEYS.ownPubs, JSON.stringify(own)); }
      updateList(false);
    });

    const slider = $("nok-per-min");
    slider.value = state.nokPerMin;
    $("nok-per-min-value").textContent = String(state.nokPerMin).replace(".", ",");
    slider.addEventListener("input", () => {
      state.nokPerMin = Number(slider.value);
      $("nok-per-min-value").textContent = slider.value.replace(".", ",");
      localStorage.setItem(KEYS.nokPerMin, slider.value);
      updateList(false);
    });

    // Swipe on the compass to move between bars.
    let startX = null;
    const c = $("compass");
    c.addEventListener("touchstart", (e) => { startX = e.touches[0].clientX; }, { passive: true });
    c.addEventListener("touchend", (e) => {
      if (startX == null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1);
      startX = null;
    });

    $("register-form").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!state.pos || state.posSource !== "gps") {
        showReceipt("Trenger GPS-posisjonen din for å lagre puben.");
        return;
      }
      const f = new FormData(e.target);
      const pub = {
        id: `own-${Date.now()}`,
        name: String(f.get("name")).trim(),
        price_half_litre: Number(f.get("price")),
        lat: state.pos.lat,
        lng: state.pos.lng,
        own: true,
        checked: new Date().toISOString(),
      };
      const list = [...ownPubs(), pub];
      localStorage.setItem(KEYS.ownPubs, JSON.stringify(list));
      state.data.guinness.push(pub);
      e.target.reset();
      updateList(false);
      showReceipt(`Lagret ${pub.name}.`);
    });
  }

  function showReceipt(text) {
    const p = document.createElement("p");
    p.className = "receipt";
    p.textContent = text;
    $("register").append(p);
    setTimeout(() => p.remove(), 4000);
  }

  // ---------- Startup ----------
  async function start() {
    drawScale();
    wireControls();
    setMode(state.mode);
    setRank(state.rank);
    setRadius(state.radius);
    autoStartCompass();
    try {
      await loadData();
    } catch (e) {
      $("target-name").textContent = "Klarte ikke å laste prisdataene.";
      console.error(e);
      return;
    }
    startGps();
    updateList(true);
    requestAnimationFrame(draw);
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      // When a new service worker takes over an already-controlled page, reload once so old cached files are dropped.
      const hadController = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController && !reloaded) { reloaded = true; location.reload(); }
      });
      navigator.serviceWorker.register("sw.js").then((reg) => reg.update()).catch(() => {});
    }
  }

  start();
})();
