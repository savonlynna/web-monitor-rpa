// svlynna Competitor Watch: UI. Plain DOM, no framework. All page content is
// set with textContent; nothing from data is parsed as HTML.
(() => {
  const S = window.CW_SAMPLE;
  const desktop = window.svlynnaDesktop || null;
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem("cw." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => localStorage.setItem("cw." + k, JSON.stringify(v)),
  };

  const state = {
    view: "overview",
    mode: store.get("mode", "demo"),
    hideSample: store.get("hideSample", false),
    thresholds: store.get("thresholds", { slackMin: 3, emailMin: 4 }),
    userWatches: store.get("userWatches", []),
    userChanges: store.get("userChanges", []),
    selected: null,
    filter: "all",
    checks: {}, // watch id -> { pending } | result | { error }
    status: null,
    flow: null,
    get watches() { return [...(state.hideSample ? [] : S.watches.map((w) => ({ ...w, sample: true }))), ...state.userWatches]; },
    get changes() {
      return [...(state.hideSample ? [] : S.changes.map((c) => ({ ...c, sample: true }))), ...state.userChanges]
        .sort((a, b) => b.received_at.localeCompare(a.received_at));
    },
  };

  // ---------- helpers ----------
  function h(tag, attrs, ...kids) {
    const el = tag === "svg" || attrs?.svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false || k === "svg") continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.setAttribute("class", v);
      else if (k === "style" && typeof v === "object") for (const [prop, val] of Object.entries(v)) prop.startsWith("--") ? el.style.setProperty(prop, val) : (el.style[prop] = val);
      else if (k === "text") el.textContent = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  const s = (tag, attrs, ...kids) => h(tag, { ...attrs, svg: true }, ...kids);
  const money = (n, cur = "USD") => (n == null ? "–" : new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD", maximumFractionDigits: n % 1 ? 2 : 0 }).format(n));
  const symbol = (cur) => (new Intl.NumberFormat("en-US", { style: "currency", currency: cur || "USD" }).formatToParts(0).find((p) => p.type === "currency")?.value || "$");
  const ago = (iso) => {
    const m = Math.round((Date.now() - new Date(iso)) / 60000);
    if (m < 1) return "just now";
    if (m < 60) return `${m} min ago`;
    const hrs = Math.round(m / 60);
    if (hrs < 24) return `${hrs} h ago`;
    const d = Math.round(hrs / 24);
    return d === 1 ? "yesterday" : `${d} days ago`;
  };
  const CAT = {
    price_drop: "Price cut", price_increase: "Price rise", back_in_stock: "Back in stock", out_of_stock: "Out of stock",
    new_product: "New product", promotion: "Promotion", content_update: "Page update", policy_change: "Policy change", noise: "Noise",
  };
  const pips = (n) => h("span", { class: "pips", title: `Importance ${n} of 5`, "aria-label": `Importance ${n} of 5` }, [1, 2, 3, 4, 5].map((i) => h("i", { class: i <= n ? "on" : "" })));
  const byLabel = { "claude-sample": "Claude (sample result)", claude: "Claude, live", rules: "Offline rules (demo mode)" };
  const sourceLabel = (c) => (c.source === "opencli" ? "OpenCLI RPA collector" : c.source === "desktop" ? "Checked from this app" : "changedetection.io watch");
  const tagOf = (c) => (c.sample ? h("span", { class: "sample-pill" }, "Sample") : h("span", { class: "yours-pill" }, "Your check"));
  const view = document.getElementById("view");

  function priceTag(c, { small = false } = {}) {
    const ai = c.ai, up = ai.new_price > ai.old_price;
    const [whole, cents] = String(ai.new_price.toFixed(ai.new_price % 1 ? 2 : 0)).split(".");
    return h("div", { class: `ptag${small ? " small" : ""}${up ? " up" : ""}`, role: "img", "aria-label": `${c.title}: was ${money(ai.old_price, ai.currency)}, now ${money(ai.new_price, ai.currency)}` },
      h("div", { class: "ptag-name" }, c.title),
      h("div", { class: "ptag-old" }, money(ai.old_price, ai.currency)),
      h("div", { class: "ptag-new" }, h("sup", {}, symbol(ai.currency)), Number(whole).toLocaleString("en-US"), cents ? h("sup", {}, "." + cents) : null),
      c.pct_change != null ? h("div", { class: "ptag-pct" }, `${c.pct_change > 0 ? "+" : ""}${c.pct_change}%`) : null);
  }

  // ---------- shell ----------
  const SCREENS = [
    ["overview", "Overview"], ["changes", "Changes"], ["watches", "Watches"], ["automation", "Automation"], ["settings", "Settings"], ["about", "About"],
  ];
  function renderNav() {
    const urgent = state.changes.filter((c) => c.importance >= 4 && Date.now() - new Date(c.received_at) < 7 * 864e5).length;
    document.getElementById("nav").replaceChildren(...SCREENS.map(([id, label]) =>
      h("button", { class: "nav-btn", "aria-current": state.view === id ? "page" : null, onclick: () => go(id) },
        label, id === "changes" && urgent ? h("span", { class: "nav-count", title: `${urgent} need a decision` }, urgent) : null)));
    const live = state.mode === "live";
    document.getElementById("mode-badge").replaceChildren(
      h("div", {}, h("span", { class: `mode-dot${live ? " live" : ""}` }), h("strong", {}, live ? "Live mode" : "Demo mode")),
      h("div", {}, live ? "Your checks are classified by Claude with your key." : "Sample data. Your own checks are classified by offline rules."));
  }
  function go(id) {
    state.view = id;
    renderNav();
    ({ overview, changes: changesView, watches: watchesView, automation, settings, about })[id]();
    view.scrollTop = 0;
    view.focus();
  }

  // ---------- Overview ----------
  function overview() {
    const week = state.changes.filter((c) => Date.now() - new Date(c.received_at) < 7 * 864e5);
    const priced = week.filter((c) => c.ai.old_price && c.ai.new_price && c.watch !== "w-amz-search");
    const lead = priced.sort((a, b) => Math.abs(b.pct_change) - Math.abs(a.pct_change))[0];
    const decide = week.filter((c) => c.importance >= 4 && c !== lead).slice(0, 5);
    const comps = [...new Set(state.watches.filter((w) => !w.ours && w.competitor !== "Marketplace").map((w) => w.competitor))];
    const noise = week.filter((c) => c.ai.category === "noise").length;

    view.replaceChildren(
      h("div", { class: "page-head" },
        h("div", {},
          h("h1", {}, "What your competitors changed"),
          h("p", {}, comps.length ? `Watching ${comps.join(", ")} and the Amazon results for your main keyword. Every change is read and ranked before it reaches anyone.` : "Add a page under Watches to start."))),
      !week.length ? h("div", { class: "panel empty" }, "No changes in the last 7 days.") :
      h("div", { class: "ov-grid" },
        lead ? h("section", { class: "panel lead cat-" + lead.ai.category },
          priceTag(lead),
          h("div", {},
            h("div", {}, h("span", { class: "cat-label" }, "Biggest price move this week"), " ", lead.sample ? h("span", { class: "sample-pill" }, "Sample") : null),
            h("h2", {}, lead.ai.headline),
            h("p", { class: "muted" }, `${lead.tag}, ${ago(lead.received_at)}`),
            h("div", { class: "todo" }, h("b", {}, "What to do"), lead.ai.recommended_action),
            h("div", { style: { marginTop: "14px" } }, h("button", { class: "btn", onclick: () => openChange(lead.id) }, "Open this change")))) : h("section", { class: "panel" }, h("p", { class: "muted" }, "No price moves this week.")),
        h("section", { class: "panel decide" },
          h("h3", {}, "Needs a decision"),
          decide.length ? decide.map((c) => h("button", { class: "decide-row cat-" + c.ai.category, onclick: () => openChange(c.id) },
            h("span", { class: "stripe" }),
            h("span", {}, h("div", { class: "decide-h" }, c.ai.headline), h("div", { class: "decide-meta" }, `${CAT[c.ai.category]}, ${c.tag}, ${ago(c.received_at)}`)),
            pips(c.importance))) : h("p", { class: "muted" }, "Nothing else above importance 4."))),
      week.length ? h("p", { class: "week-line" },
        h("b", {}, `${week.length} changes`), " in the last 7 days. ",
        h("b", {}, `${week.filter((c) => c.route.slack).length}`), " went to Slack, ",
        h("b", {}, `${week.filter((c) => c.route.email).length}`), " were emailed to the manager, and ",
        h("b", {}, `${noise}`), ` ${noise === 1 ? "was" : "were"} filed as noise without bothering anyone.`) : null,
      state.hideSample ? null : chartPanel());
  }

  function chartPanel() {
    const series = [
      ["w-nd-pro", "#17202B", true], ["w-dw-pro", "#C93A26"], ["w-sw-s2", "#2F6DB5"], ["w-ll-air", "#2B8256"],
    ].map(([id, color, ours]) => ({ w: S.watches.find((x) => x.id === id), pts: S.history[id], color, ours }));
    const W = 980, Hh = 270, L = 52, R = 150, T = 14, B = 28, days = 90;
    const lo = 360, hi = 580;
    const x = (d) => L + ((days - d) / days) * (W - L - R);
    const y = (p) => T + ((hi - p) / (hi - lo)) * (Hh - T - B);
    const grid = [];
    for (let p = 375; p <= hi; p += 50) grid.push(s("line", { x1: L, x2: W - R, y1: y(p), y2: y(p), stroke: "#E3E6EA" }), s("text", { x: L - 8, y: y(p) + 4, "text-anchor": "end" }, `$${p}`));
    for (const d of [90, 60, 30, 0]) grid.push(s("text", { x: x(d), y: Hh - 6, "text-anchor": d === 0 ? "end" : d === 90 ? "start" : "middle" }, d === 0 ? "today" : `${d} days ago`));
    const lines = series.map(({ pts, color, ours }) => {
      let d = `M${x(pts[0][0])},${y(pts[0][1])}`;
      for (let i = 1; i < pts.length; i++) d += ` H${x(pts[i][0])} V${y(pts[i][1])}`;
      d += ` H${x(0)}`;
      return s("path", { d, fill: "none", stroke: color, "stroke-width": ours ? 2 : 2.5, "stroke-dasharray": ours ? "6 4" : null });
    });
    // End labels, nudged apart so they never overlap.
    const ends = series.map((sr) => ({ ...sr, py: y(sr.pts.at(-1)[1]), price: sr.pts.at(-1)[1] })).sort((a, b) => a.py - b.py);
    for (let i = 1; i < ends.length; i++) if (ends[i].py - ends[i - 1].py < 17) ends[i].py = ends[i - 1].py + 17;
    const labels = ends.map((e) => s("text", { class: "lbl", x: x(0) + 10, y: e.py + 5 }, `$${e.price} ${e.w.competitor}`));
    const cuts = S.changes.filter((c) => c.ai.category === "price_drop" && S.history[c.watch]).map((c) => {
      const d = (Date.now() - new Date(c.received_at)) / 864e5;
      return s("circle", { cx: x(Math.max(0, d)), cy: y(c.ai.new_price), r: 5, fill: "#F5C518", stroke: "#17202B", "stroke-width": 2 }, s("title", {}, c.ai.headline));
    });
    return h("section", { class: "panel chart-panel" },
      h("div", { class: "chart-head" },
        h("h3", {}, "Pro 60\" class prices, last 90 days ", h("span", { class: "sample-pill" }, "Sample")),
        h("div", { class: "legend" }, series.map((sr) => h("span", { class: sr.ours ? "ours" : "", style: { "--k": sr.color } }, sr.w.title)))),
      s("svg", { class: "chart", viewBox: `0 0 ${W} ${Hh}`, role: "img", "aria-label": "Step chart of competitor prices over 90 days" }, grid, lines, cuts, labels));
  }

  // ---------- Changes ----------
  const FILTERS = [
    ["all", "All", () => true],
    ["act", "Needs a decision", (c) => c.importance >= 4],
    ["price", "Prices", (c) => /price/.test(c.ai.category)],
    ["stock", "Stock", (c) => /stock/.test(c.ai.category)],
    ["promo", "Promotions and launches", (c) => ["promotion", "new_product"].includes(c.ai.category)],
    ["policy", "Policies", (c) => c.ai.category === "policy_change"],
    ["noise", "Noise", (c) => c.ai.category === "noise"],
  ];
  function changesView() {
    const f = FILTERS.find((x) => x[0] === state.filter) || FILTERS[0];
    const list = state.changes.filter(f[2]);
    if (!list.some((c) => c.id === state.selected)) state.selected = list[0]?.id || null;
    const sel = state.changes.find((c) => c.id === state.selected);
    view.replaceChildren(
      h("div", { class: "page-head" }, h("div", {},
        h("h1", {}, "Changes"),
        h("p", {}, "Every change the watches picked up, classified, ranked 1 to 5, and routed: everything is logged to the sheet, 3 and up goes to Slack, 4 and up is emailed."))),
      h("div", { class: "feed" },
        h("div", {},
          h("div", { class: "chips", role: "group", "aria-label": "Filter changes" }, FILTERS.map(([id, label, fn]) =>
            h("button", { class: "chip", "aria-pressed": String(state.filter === id), onclick: () => { state.filter = id; changesView(); } }, `${label} ${state.changes.filter(fn).length}`))),
          h("div", { class: "feed-list" }, list.length ? list.map((c) =>
            h("button", { class: `frow cat-${c.ai.category}${c.ai.category === "noise" ? " noise" : ""}`, "aria-current": String(c.id === state.selected), onclick: () => { state.selected = c.id; changesView(); } },
              h("span", { class: "stripe" }),
              h("span", {},
                h("div", { class: "frow-top" }, h("span", { class: "cat-label" }, CAT[c.ai.category]), pips(c.importance)),
                h("div", { class: "frow-h" }, c.ai.headline),
                h("div", { class: "frow-meta" }, h("span", {}, c.tag || "No group"), h("span", {}, ago(c.received_at)), h("span", {}, c.source === "opencli" ? "via OpenCLI" : c.source === "desktop" ? "your check" : "via changedetection.io"))))) :
            h("div", { class: "panel empty" }, "No changes match this filter."))),
        sel ? detail(sel) : h("div", { class: "panel empty" }, "Add a page under Watches and check it twice to see your own changes here.")));
  }
  function detail(c) {
    const ai = c.ai;
    const hasPrices = ai.old_price != null && ai.new_price != null;
    return h("section", { class: `panel detail cat-${ai.category}` },
      h("div", { class: "detail-grid" },
        h("div", {},
          h("div", {}, h("span", { class: "cat-label" }, CAT[ai.category]), " ", pips(c.importance), " ", tagOf(c)),
          h("h2", {}, ai.headline),
          h("p", { class: "summary" }, ai.summary),
          ai.recommended_action && ai.recommended_action !== "None" ? h("div", { class: "todo", style: { marginTop: "14px" } }, h("b", {}, "What to do"), ai.recommended_action) : null),
        hasPrices ? priceTag(c, { small: true }) : null),
      h("div", { class: "diff" },
        h("div", { class: "rm" }, h("h3", {}, c.source === "opencli" ? "Before" : "Removed from the page"), h("pre", {}, c.removed || "(nothing)")),
        h("div", { class: "add" }, h("h3", {}, c.source === "opencli" ? "After" : "Added to the page"), h("pre", {}, c.added || "(nothing)"))),
      h("div", { class: "route", "aria-label": "Where this change went" },
        h("span", { class: c.route.sheet ? "on" : "" }, "Logged to the Google Sheet"),
        h("span", { class: c.route.slack ? "on" : "" }, c.route.slack ? "Posted to #competitor-watch" : "Not posted to Slack"),
        h("span", { class: c.route.email ? "on" : "" }, c.route.email ? "Emailed the manager" : "Not emailed")),
      h("dl", { class: "facts" },
        h("dt", {}, "Page"), h("dd", {}, c.title),
        h("dt", {}, "Address"), h("dd", {}, c.url),
        c.item_id ? [h("dt", {}, "Listing"), h("dd", {}, `${c.item_id} (${c.field})`)] : null,
        h("dt", {}, "Found by"), h("dd", {}, sourceLabel(c)),
        h("dt", {}, "Classified by"), h("dd", {}, byLabel[c.classified_by] || c.classified_by),
        h("dt", {}, "Received"), h("dd", {}, new Date(c.received_at).toLocaleString()),
        c.n8n && c.n8n.status !== "off" ? [h("dt", {}, "Sent to n8n"), h("dd", {}, c.n8n.status === "sent" ? `Yes, ${c.n8n.events} signed event(s)` : `Failed: ${c.n8n.message}`)] : null),
      h("div", { style: { marginTop: "16px" } }, h("button", { class: "btn quiet", onclick: () => { go("automation"); playFlow(c.id); } }, "Replay through the n8n flow")));
  }
  function openChange(id) {
    state.selected = id;
    state.filter = "all";
    go("changes");
  }

  // ---------- Watches ----------
  function watchesView() {
    const err = h("div", { class: "form-error", role: "alert" });
    const url = h("input", { id: "w-url", type: "url", placeholder: "https://shop.example.com/product/123", required: true });
    const name = h("input", { id: "w-name", placeholder: "Pro desk 60\"" });
    const comp = h("input", { id: "w-comp", placeholder: "Competitor name" });
    const form = h("form", { class: "panel", onsubmit: (e) => {
      e.preventDefault();
      try {
        const w = addWatch({ url: url.value, title: name.value, competitor: comp.value });
        checkWatch(w.id);
      } catch (ex) { err.textContent = ex.message; }
    } },
      h("h3", {}, "Watch a page"),
      h("div", { class: "add-form", style: { marginTop: "10px" } },
        h("div", { class: "field" }, h("label", { for: "w-url" }, "Page address"), url),
        h("div", { class: "field" }, h("label", { for: "w-name" }, "Name (optional)"), name),
        h("div", { class: "field" }, h("label", { for: "w-comp" }, "Competitor"), comp),
        h("button", { class: "btn primary", type: "submit" }, "Add and check")),
      err,
      h("p", { class: "form-note" }, desktop
        ? `The app loads the page from this computer, reads the price, stock and text, and keeps it as a snapshot. Check again later and it shows what changed. ${state.mode === "live" ? "Changes are classified by Claude with your key." : "In demo mode changes are classified by offline rules; switch to live mode in Settings to use Claude."} In production, changedetection.io does the checking on a schedule, with a real browser for JavaScript-heavy shops.`
        : "Page checks need the desktop app."));

    const rows = [];
    for (const w of state.watches) {
      const hist = S.history[w.id];
      rows.push(h("tr", { class: w.ours ? "ours-row" : "" },
        h("td", {}, h("div", { class: "w-name" }, w.title, " ", w.sample ? h("span", { class: "sample-pill" }, "Sample") : h("span", { class: "yours-pill" }, "Yours")), h("div", { class: "w-url", title: w.url }, w.url)),
        h("td", {}, w.competitor || "–"),
        h("td", {}, w.kind === "price" ? "Price, stock" : w.kind === "ranking" ? "Rank, prices" : w.kind === "text" ? "Wording" : "Price, stock, text"),
        h("td", {}, h("span", { class: `via${w.via === "opencli" ? " opencli" : ""}`, title: w.command || "" }, w.via === "opencli" ? "OpenCLI collector" : w.via === "desktop" ? "This app" : "changedetection.io"), h("div", { class: "small muted" }, w.every || "when you check")),
        h("td", {}, w.price != null ? h("div", { class: "w-price" }, money(w.price, w.currency)) : h("span", { class: "muted" }, "–"),
          w.in_stock != null ? h("div", { class: `w-stock${w.in_stock ? "" : " out"}` }, w.in_stock ? "In stock" : "Out of stock") : null),
        h("td", {}, hist ? sparkline(hist) : null),
        h("td", { class: "small muted" }, w.checked ? ago(w.checked) : "never"),
        h("td", {}, w.sample ? null : h("div", { class: "w-actions" },
          h("button", { class: "btn", disabled: state.checks[w.id]?.pending || !desktop, onclick: () => checkWatch(w.id) }, "Check now"),
          h("button", { class: "btn quiet", "aria-label": `Remove ${w.title}`, onclick: () => removeWatch(w.id) }, "Remove")))));
      const r = state.checks[w.id];
      if (r) rows.push(h("tr", { class: "result-row" }, h("td", { colspan: 8 }, resultView(w, r))));
    }
    view.replaceChildren(
      h("div", { class: "page-head" }, h("div", {},
        h("h1", {}, "Watches"),
        h("p", {}, "Product pages are checked for price and stock, policy and deals pages for wording, and marketplaces through the OpenCLI collector, which drives a signed-in browser."))),
      form,
      h("table", { class: "watches" },
        h("colgroup", {}, ["page", "comp", "what", "via", "now", "spark", "last", "act"].map((c) => h("col", { class: "c-" + c }))),
        h("thead", {}, h("tr", {}, ["Page", "Competitor", "Watching for", "Checked by", "Now", "90 days", "Last check", ""].map((t) => h("th", {}, t)))),
        h("tbody", {}, rows)));
  }
  function sparkline(pts) {
    const W = 92, Hh = 26, vals = pts.map((p) => p[1]), lo = Math.min(...vals) - 5, hi = Math.max(...vals) + 5;
    const x = (d) => ((90 - d) / 90) * W, y = (p) => Hh - ((p - lo) / (hi - lo)) * Hh;
    let d = `M${x(pts[0][0])},${y(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) d += ` H${x(pts[i][0])} V${y(pts[i][1])}`;
    d += ` H${W}`;
    return s("svg", { width: W, height: Hh, viewBox: `0 0 ${W} ${Hh}`, "aria-hidden": "true" }, s("path", { d, fill: "none", stroke: "#17202B", "stroke-width": 1.6 }));
  }
  function resultView(w, r) {
    if (r.pending) return h("div", { class: "result" }, h("span", {}, h("span", { class: "spinner" }), `Loading ${w.url} …`));
    if (r.error) return h("div", { class: "result" }, h("span", { class: "badge err" }, "Check failed"), h("span", {}, r.error));
    const p = r.page;
    const found = h("ul", {},
      h("li", {}, "Title: ", p.title || "none found"),
      h("li", {}, "Price: ", p.price != null ? `${money(p.price, p.currency)}${p.price_source === "text" ? " (read from the page text, no product data on the page)" : " (from the page's product data)"}` : "none found"),
      p.in_stock != null ? h("li", {}, "Stock: ", p.in_stock ? "in stock" : "out of stock") : null,
      h("li", {}, `Text kept for comparing: ${p.lines.toLocaleString()} lines, ${p.text_chars.toLocaleString()} characters`));
    if (r.status === "baseline") return h("div", { class: "result" }, h("span", { class: "badge" }, "Baseline saved"), h("div", {}, "First check of this page. This is what the next check will be compared with.", found));
    if (r.status === "unchanged") return h("div", { class: "result" }, h("span", { class: "badge" }, "No change"), h("div", {}, `Same as the check ${ago(r.previous_check)}.`, found));
    return h("div", { class: "result" }, h("span", { class: "badge chg" }, "Changed"),
      h("div", {}, h("strong", {}, r.ai.headline), h("div", { class: "muted" }, `${CAT[r.ai.category]}, importance ${r.route.importance}. Classified by ${byLabel[r.classified_by]}.`),
        r.n8n.status === "sent" ? h("div", { class: "small" }, "Sent to your n8n webhook, signed.") : r.n8n.status === "error" ? h("div", { class: "small", style: { color: "var(--cut)" } }, `Couldn't send to n8n: ${r.n8n.message}`) : null,
        h("button", { class: "btn quiet", style: { marginTop: "8px" }, onclick: () => openChange(r.changeId) }, "Open in Changes")));
  }
  function addWatch({ url, title, competitor }) {
    let u;
    try { u = new URL(String(url).trim()); } catch { throw new Error("That isn't a web address. Paste the full link, starting with https://"); }
    if (!/^https?:$/.test(u.protocol)) throw new Error("Only http and https pages can be watched.");
    if (state.userWatches.some((w) => w.url === u.toString())) throw new Error("You're already watching that page.");
    const w = { id: "u-" + Math.random().toString(36).slice(2, 10), url: u.toString(), title: String(title || "").trim() || u.hostname + u.pathname, competitor: String(competitor || "").trim(), kind: "page", via: "desktop", checked: null };
    state.userWatches.push(w);
    store.set("userWatches", state.userWatches);
    if (state.view === "watches") watchesView();
    return w;
  }
  function removeWatch(id) {
    state.userWatches = state.userWatches.filter((w) => w.id !== id);
    delete state.checks[id];
    store.set("userWatches", state.userWatches);
    watchesView();
  }
  async function checkWatch(id) {
    const w = state.userWatches.find((x) => x.id === id);
    if (!w || !desktop) return;
    state.checks[id] = { pending: true };
    if (state.view === "watches") watchesView();
    try {
      const r = await desktop.checkWatch({ url: w.url, title: w.title, competitor: w.competitor, mode: state.mode, thresholds: state.thresholds });
      w.checked = new Date().toISOString();
      if (r.page.price != null) { w.price = r.page.price; w.currency = r.page.currency; }
      if (r.page.in_stock != null) w.in_stock = r.page.in_stock;
      if (r.status === "changed") {
        const c = { id: "uc-" + Date.now(), watch: w.id, ...r.change, received_at: w.checked, ai: r.ai, pct_change: r.route.pct_change, importance: r.route.importance, route: r.route, classified_by: r.classified_by, n8n: r.n8n };
        state.userChanges.push(c);
        store.set("userChanges", state.userChanges.slice(-200));
        r.changeId = c.id;
      }
      store.set("userWatches", state.userWatches);
      state.checks[id] = r;
    } catch (ex) {
      state.checks[id] = { error: ex.message };
    }
    renderNav();
    if (state.view === "watches") watchesView();
  }

  // ---------- Automation ----------
  const NODES = [
    { id: "hook", t: "Web change webhook", p: "POST /webhook/web-change" },
    { id: "auth", t: "Authenticate & normalize", p: "Token or HMAC signature checked; both senders become one shape" },
    { id: "dedupe", t: "Skip duplicates", p: "Same change within 24 h is dropped" },
    { id: "claude", t: "Claude · classify change", p: "Category, prices, importance 1–5, next step", ai: true },
    { id: "route", t: "Decide routing", p: "% change recomputed in code; thresholds applied" },
  ];
  const OUTS = [
    { id: "sheet", t: "Log to Google Sheet", p: "Every change, Change log tab" },
    { id: "slack", t: "Alert #competitor-watch", p: "Importance ≥ Slack level" },
    { id: "email", t: "Email the manager", p: "Importance ≥ email level" },
  ];
  function automation() {
    const options = state.changes.slice(0, 40);
    const pick = h("select", { id: "flow-pick" }, options.map((c) => h("option", { value: c.id, selected: state.flow?.id === c.id }, `${c.ai.headline} (${c.sample ? "sample" : "your check"})`)));
    view.replaceChildren(
      h("div", { class: "page-head" }, h("div", {},
        h("h1", {}, "Automation"),
        h("p", {}, "How a change gets from a competitor's page to the right person. These are the n8n workflows that ship in the repo; here you can step a change through workflow 01."))),
      h("div", { class: "flow" },
        h("div", { class: "sources" },
          h("div", { class: "src", id: "src-changedetection" }, h("h3", {}, "changedetection.io"), h("p", {}, "Checks pages on a schedule with a real browser, posts a JSON body with a shared token.")),
          h("div", { class: "src", id: "src-opencli" }, h("h3", {}, "OpenCLI collector"), h("p", {}, "Runs marketplace adapters in a signed-in Chrome, posts only what changed, HMAC-signed.")),
          h("div", { class: "src", id: "src-desktop" }, h("h3", {}, "This app"), h("p", {}, "Optional: your checks can be forwarded the same way, set up in Settings."))),
        h("div", { class: "chain" },
          NODES.map((n, i) => h("div", { class: `node${n.ai ? " ai" : ""}`, id: "n-" + n.id }, h("div", { class: "n-step" }, `Step ${i + 1}`), h("h3", {}, n.t), h("p", {}, n.p), h("div", { class: "n-out" }))),
          h("div", { class: "outs" }, OUTS.map((n) => h("div", { class: "node last", id: "n-" + n.id }, h("h3", {}, n.t), h("p", {}, n.p), h("div", { class: "n-out" })))))),
      h("div", { class: "flow-controls" },
        h("div", { class: "field" }, h("label", { for: "flow-pick" }, "Change to send through"), pick),
        h("button", { class: "btn primary", onclick: () => playFlow(pick.value) }, "Run it through the flow")),
      h("section", { class: "panel inspector" }, h("h3", { id: "insp-title" }, "Pick a change and run it to see what each step does."), h("pre", { id: "insp-body", hidden: true })),
      h("div", { class: "other-flows" },
        h("div", { class: "panel" }, h("h3", {}, "02 · Weekly competitor digest"), h("p", {}, "Monday 08:00: pulls the week's changes for the competitors tag from the changedetection.io API, and Claude writes one email: price moves, stock, launches, and what to do this week.")),
        h("div", { class: "panel" }, h("h3", {}, "03 · Sheet to watchlist"), h("p", {}, "Hourly: new rows on the Watchlist tab become changedetection.io watches, already pointed at workflow 01. Anyone who can edit a spreadsheet can add a competitor."))));
    if (state.flow) paintFlow(state.flow.id, NODES.length + OUTS.length);
  }
  function stepData(c, step) {
    const norm = { source: c.source === "opencli" ? "opencli:amazon-search" : c.source, title: c.title, url: c.url, tag: c.tag, removed: c.removed, added: c.added };
    const routeObj = { importance: c.importance, pct_change: c.pct_change, notify_slack: c.route.slack, notify_email: c.route.email };
    return [
      ["Webhook received", c.source === "opencli"
        ? { headers: { "x-svlynna-signature": "t=1766719200,v1=9f2c…e1" }, body: { events: [{ job: "amazon-search", label: c.tag, item_id: c.item_id, field: c.field, old: c.removed.split(": ")[1], new: c.added.split(": ")[1] }] } }
        : { headers: { "x-svlynna-token": "••••••" }, body: { message: JSON.stringify({ source: "changedetection", title: c.title, url: c.url, tag: c.tag }).slice(0, 120) + "…" } }],
      ["Authenticated and normalized", norm],
      ["Not seen in the last 24 h, so it continues", { change_id: c.id, received_at: c.received_at }],
      [`Classification by ${byLabel[c.classified_by] || c.classified_by}`, c.ai],
      ["Routing decided", routeObj],
      ["Row appended to Change log", { received_at: c.received_at, competitor: c.tag, page: c.title, category: c.ai.category, importance: c.importance, headline: c.ai.headline, action: c.ai.recommended_action }],
      c.route.slack ? ["Slack message", { channel: "#competitor-watch", text: `${c.ai.headline}\n${c.ai.summary}\nNext step: ${c.ai.recommended_action}` }] : ["Slack skipped", { reason: `importance ${c.importance} is below the Slack level (${state.thresholds.slackMin})` }],
      c.route.email ? ["Email sent", { to: "manager", subject: `[Competitor watch] ${c.ai.headline}` }] : ["Email skipped", { reason: `importance ${c.importance} is below the email level (${state.thresholds.emailMin})` }],
    ][step];
  }
  function paintFlow(id, upto) {
    const c = state.changes.find((x) => x.id === id);
    if (!c) return;
    const ids = [...NODES, ...OUTS].map((n) => n.id);
    const src = c.source === "opencli" ? "opencli" : c.source === "desktop" ? "desktop" : "changedetection";
    document.querySelectorAll(".src").forEach((el) => el.classList.toggle("hot", el.id === "src-" + src));
    const skip = { slack: !c.route.slack, email: !c.route.email };
    ids.forEach((nid, i) => {
      const el = document.getElementById("n-" + nid);
      if (!el) return;
      el.classList.toggle("active", i === upto - 1);
      el.classList.toggle("done", i < upto - 1);
      el.classList.toggle("skipped", i < upto && !!skip[nid]);
      const out = el.querySelector(".n-out");
      out.textContent = i >= upto ? "" :
        nid === "claude" ? `${CAT[c.ai.category]}, importance ${c.importance}` :
        nid === "route" ? [c.route.sheet && "sheet", c.route.slack && "Slack", c.route.email && "email"].filter(Boolean).join(" + ") :
        skip[nid] ? "skipped" : "done";
    });
    const [title, data] = stepData(c, Math.min(upto, ids.length) - 1);
    document.getElementById("insp-title").textContent = `${title}`;
    const body = document.getElementById("insp-body");
    body.hidden = false;
    body.textContent = JSON.stringify(data, null, 2);
  }
  async function playFlow(id, { fast = false } = {}) {
    const token = (state.flow = { id, token: Math.random() });
    if (state.view !== "automation") go("automation");
    const pick = document.getElementById("flow-pick");
    if (pick) pick.value = id;
    const total = NODES.length + OUTS.length;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (let i = 1; i <= total; i++) {
      if (state.flow !== token || state.view !== "automation") return;
      paintFlow(id, i);
      if (!reduce) await new Promise((r) => setTimeout(r, fast ? 450 : 900));
    }
  }

  // ---------- Settings ----------
  async function settings() {
    const st = desktop ? await desktop.status().catch(() => null) : null;
    state.status = st;
    const keyMsg = h("p", { class: "status-line" + (st?.hasKey ? " ok" : "") }, !desktop ? "Live mode needs the desktop app." : st?.hasKey ? "A key is saved, encrypted with this computer's secure storage. It never leaves the app except to call Claude." : "No key saved.");
    const keyIn = h("input", { id: "k", type: "password", placeholder: "sk-ant-…", autocomplete: "off" });
    const n8nUrl = h("input", { id: "n8n-url", type: "url", placeholder: "http://localhost:5678/webhook/web-change", value: st?.n8nUrl || "" });
    const n8nSecret = h("input", { id: "n8n-secret", type: "password", placeholder: st?.hasN8nSecret ? "saved; type to replace" : "same value as RPA_WEBHOOK_SECRET in n8n", autocomplete: "off" });
    const n8nMsg = h("p", { class: "status-line" + (st?.n8nUrl && st?.hasN8nSecret ? " ok" : "") }, st?.n8nUrl && st?.hasN8nSecret ? "Changes found by your checks are sent to this webhook." : "Off. Changes stay in this app.");
    const setMode = (m) => {
      if (m === "live" && !state.status?.hasKey) { keyMsg.className = "status-line err"; keyMsg.textContent = "Save an Anthropic key first, then switch to live mode."; keyIn.focus(); return; }
      state.mode = m; store.set("mode", m); renderNav(); settings();
    };
    const thr = (key, label) => h("div", { class: "field" }, h("label", { for: "t-" + key }, label),
      h("select", { id: "t-" + key, onchange: (e) => { state.thresholds[key] = Number(e.target.value); store.set("thresholds", state.thresholds); } },
        [1, 2, 3, 4, 5].map((n) => h("option", { value: n, selected: state.thresholds[key] === n }, `Importance ${n} and up`))));
    view.replaceChildren(
      h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "Settings"))),
      h("div", { class: "settings" },
        h("section", { class: "panel" },
          h("h2", {}, "Mode"),
          h("div", { class: "mode-pick" },
            h("button", { class: "mode-card", "aria-pressed": String(state.mode === "demo"), onclick: () => setMode("demo") }, h("h3", {}, "Demo"), h("p", {}, "Sample competitors and changes. Pages you check yourself are classified by offline rules. Works without a key or internet, except for the page checks.")),
            h("button", { class: "mode-card", "aria-pressed": String(state.mode === "live"), onclick: () => setMode("live") }, h("h3", {}, "Live"), h("p", {}, `Pages you check are classified by Claude (${st?.model || "claude-haiku-5-5"}) with the same prompt and schema as the n8n workflow. Uses your own Anthropic key.`)))),
        h("section", { class: "panel" },
          h("h2", {}, "Anthropic API key"),
          h("div", { class: "row" },
            h("div", { class: "field" }, h("label", { for: "k" }, "Key"), keyIn),
            h("button", { class: "btn primary", disabled: !desktop, onclick: async () => {
              try { await desktop.saveKey(keyIn.value); keyIn.value = ""; settings(); } catch (ex) { keyMsg.className = "status-line err"; keyMsg.textContent = ex.message; }
            } }, "Save key"),
            st?.hasKey ? h("button", { class: "btn quiet", onclick: async () => { await desktop.clearKey(); if (state.mode === "live") { state.mode = "demo"; store.set("mode", "demo"); renderNav(); } settings(); } }, "Remove key") : null),
          keyMsg,
          h("p", { class: "status-line" }, "Get a key at console.anthropic.com. Each classification is one short request.")),
        h("section", { class: "panel" },
          h("h2", {}, "Send changes to n8n"),
          h("p", { class: "status-line" }, "Optional. Changes found by your checks are signed and posted to workflow 01, exactly like the OpenCLI collector does, so you can try the full Sheet, Slack and email routing."),
          h("div", { class: "row" },
            h("div", { class: "field" }, h("label", { for: "n8n-url" }, "Webhook address"), n8nUrl),
            h("div", { class: "field" }, h("label", { for: "n8n-secret" }, "Signing secret"), n8nSecret),
            h("button", { class: "btn", disabled: !desktop, onclick: async () => {
              try { await desktop.saveN8n({ url: n8nUrl.value, secret: n8nSecret.value }); settings(); } catch (ex) { n8nMsg.className = "status-line err"; n8nMsg.textContent = ex.message; }
            } }, "Save")),
          n8nMsg),
        h("section", { class: "panel" },
          h("h2", {}, "Routing"),
          h("p", { class: "status-line" }, "Which changes reach people. Every change is logged to the sheet either way. Same settings as SLACK_MIN_IMPORTANCE and EMAIL_MIN_IMPORTANCE in n8n."),
          h("div", { class: "thresholds" }, thr("slackMin", "Post to Slack at"), thr("emailMin", "Email the manager at"))),
        h("section", { class: "panel" },
          h("h2", {}, "Data"),
          h("div", { class: "row" },
            h("button", { class: "btn quiet", onclick: () => { state.hideSample = !state.hideSample; store.set("hideSample", state.hideSample); renderNav(); settings(); } }, state.hideSample ? "Show sample data" : "Hide sample data"),
            h("button", { class: "btn quiet", disabled: !desktop, onclick: async () => { await desktop.clearSnapshots(); state.userChanges = []; store.set("userChanges", []); state.checks = {}; renderNav(); settings(); } }, "Clear my checks and snapshots")))));
  }

  // ---------- About ----------
  function about() {
    const link = (href, text) => h("a", { href, target: "_blank", rel: "noreferrer" }, text);
    view.replaceChildren(
      h("div", { class: "page-head" }, h("div", {}, h("h1", {}, "About this demo"))),
      h("div", { class: "about" },
        h("section", { class: "panel" },
          h("h2", {}, "Competitor monitoring that tells you what to do"),
          h("p", {}, "Watches competitor product pages, policies, deals and marketplace rankings. Each change is classified by Claude, ranked by how much it matters, logged to a Google Sheet, and only the important ones reach Slack or email. A weekly digest sums up the week."),
          h("p", {}, "This app is a preview of that system. The production version runs as a Docker stack: changedetection.io, a Chrome container, n8n with three workflows, and the OpenCLI collector for sites that need a signed-in browser.")),
        h("section", { class: "panel" },
          h("h2", {}, "What's real here"),
          h("ul", {},
            h("li", {}, "Sample competitors (Deskwell, Standwise, Liftline, Northdesk) are made up, and so are their prices and changes."),
            h("li", {}, "Pages you add under Watches are really loaded from this computer. The price, stock and text are really read from them, and the comparison is real."),
            h("li", {}, "In live mode, classification is a real Claude call with the same model, prompt and JSON schema as n8n workflow 01. In demo mode, simple offline rules give the same kind of answer."),
            h("li", {}, "The Automation screen replays a change through workflow 01 step by step. With Send changes to n8n set up, your changes go to a real n8n instance."))),
        h("section", { class: "panel" },
          h("h2", {}, "Built on open source"),
          h("div", { class: "credits" },
            h("div", { class: "panel" }, h("h3", {}, "changedetection.io"), h("p", { class: "small" }, "Web page change detection and restock/price monitoring, by dgtlmoon and contributors. Apache-2.0."), link("https://github.com/dgtlmoon/changedetection.io", "github.com/dgtlmoon/changedetection.io")),
            h("div", { class: "panel" }, h("h3", {}, "OpenCLI"), h("p", { class: "small" }, "Turns websites into command-line tools through a real browser, by jackwener and contributors. Apache-2.0."), link("https://github.com/jackwener/OpenCLI", "github.com/jackwener/OpenCLI")))),
        h("section", { class: "panel" },
          h("h2", {}, "svlynna"),
          h("p", {}, "AI automation, n8n workflows, RPA and software integration. This demo, the n8n workflows, the RPA collector and the deployment are svlynna's work on top of the projects above."),
          h("p", {}, link("https://github.com/savonlynna", "github.com/savonlynna"), state.status?.version ? `, version ${state.status.version}` : ""))));
  }

  function reset() {
    Object.assign(state, { view: "overview", mode: "demo", hideSample: false, thresholds: { slackMin: 3, emailMin: 4 }, userWatches: [], userChanges: [], selected: null, filter: "all", checks: {}, flow: null });
    desktop?.clearSnapshots();
    go("overview");
  }

  function showStep(id, n) {
    state.flow = { id };
    if (state.view !== "automation") go("automation");
    document.getElementById("flow-pick").value = id;
    paintFlow(id, n);
  }

  window.CW = { state, sample: S, go, openChange, addWatch, checkWatch, playFlow, showStep, reset };
  go("overview");
})();
