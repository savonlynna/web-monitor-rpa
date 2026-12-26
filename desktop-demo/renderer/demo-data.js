// Sample data for demo mode. Fictional brand (Northdesk) and fictional
// competitors on .example domains; timestamps are relative to "now" so the
// demo always looks current. Nothing here was fetched from a real site.
(() => {
  const H = 3600e3, D = 24 * H;
  const at = (daysAgo, hour = 9) => { const d = new Date(Date.now() - daysAgo * D); d.setHours(hour, 12, 0, 0); return d.toISOString(); };

  const watches = [
    { id: "w-dw-pro", title: "Deskwell Pro 60\"", competitor: "Deskwell", kind: "price", via: "changedetection", url: "https://deskwell.example/products/pro-60", price: 399, currency: "USD", in_stock: true, checked: at(0, 8), every: "hourly" },
    { id: "w-sw-s2", title: "Standwise Frame S2", competitor: "Standwise", kind: "price", via: "changedetection", url: "https://standwise.example/frames/s2", price: 549, currency: "USD", in_stock: true, checked: at(0, 8), every: "hourly" },
    { id: "w-ll-air", title: "Liftline Air 48", competitor: "Liftline", kind: "price", via: "changedetection", url: "https://liftline.example/shop/air-48", price: 389, currency: "USD", in_stock: false, checked: at(0, 8), every: "hourly" },
    { id: "w-dw-ship", title: "Deskwell shipping & returns", competitor: "Deskwell", kind: "text", via: "changedetection", url: "https://deskwell.example/help/shipping-returns", checked: at(0, 7), every: "daily" },
    { id: "w-sw-deals", title: "Standwise deals page", competitor: "Standwise", kind: "text", via: "changedetection", url: "https://standwise.example/deals", checked: at(0, 7), every: "every 6 hours" },
    { id: "w-ll-new", title: "Liftline new arrivals", competitor: "Liftline", kind: "text", via: "changedetection", url: "https://liftline.example/new", checked: at(0, 7), every: "daily" },
    { id: "w-amz-search", title: "Amazon: \"standing desk\" top 20", competitor: "Marketplace", kind: "ranking", via: "opencli", url: "https://www.amazon.com/s?k=standing+desk", command: "opencli amazon search \"standing desk\" --limit 20", checked: at(0, 6), every: "every 2 hours" },
    { id: "w-nd-pro", title: "Northdesk Pro 60\" (ours)", competitor: "Northdesk", kind: "price", via: "changedetection", url: "https://northdesk.example/pro-60", price: 459, currency: "USD", in_stock: true, checked: at(0, 8), every: "hourly", ours: true },
  ];

  // Price history (90 days) as step changes: [daysAgo, price].
  const history = {
    "w-nd-pro": [[90, 459]],
    "w-dw-pro": [[90, 449], [41, 429], [27, 449], [1, 399]],
    "w-sw-s2": [[90, 519], [3, 549]],
    "w-ll-air": [[90, 409], [55, 389]],
  };

  const route = (importance) => ({ sheet: true, slack: importance >= 3, email: importance >= 4 });
  const c = (id, watch, source, when, removed, added, ai, extra = {}) => {
    const w = watches.find((x) => x.id === watch);
    const pct = ai.old_price && ai.new_price ? Math.round(((ai.new_price - ai.old_price) / ai.old_price) * 1000) / 10 : null;
    return { id, watch, source, received_at: when, title: w.title, url: w.url, tag: w.competitor, removed, added, ai, pct_change: pct, importance: ai.importance, route: route(ai.importance), classified_by: "claude-sample", diff_url: source === "changedetection" ? `http://localhost:5000/diff/${id}` : null, ...extra };
  };

  const changes = [
    c("ch-101", "w-dw-pro", "changedetection", at(1, 10),
      "Deskwell Pro 60\" Dual Motor\n$449.00\nFree delivery in 5–7 days",
      "Deskwell Pro 60\" Dual Motor\n$399.00\nWas $449.00. Save $50\nFree delivery in 3–5 days",
      { category: "price_drop", old_price: 449, new_price: 399, currency: "USD", importance: 5, headline: "Deskwell cut the Pro 60\" to $399, now $60 under ours", summary: "Deskwell dropped the Pro 60\" from $449 to $399 and shortened delivery to 3–5 days. Our Pro 60\" is $459.", recommended_action: "Decide today whether to match on Pro 60\" or push the 10-year warranty in ads." }),
    c("ch-102", "w-ll-air", "changedetection", at(0, 6),
      "In stock. Ships tomorrow\nAdd to cart",
      "Out of stock. Expected back in 3–4 weeks\nNotify me",
      { category: "out_of_stock", old_price: null, new_price: null, currency: null, importance: 5, headline: "Liftline Air 48 sold out for 3–4 weeks", summary: "Liftline's Air 48, their best seller in our price band, now shows out of stock with a 3–4 week restock estimate.", recommended_action: "Raise ad spend on Northdesk Compact 48 while Air 48 is unavailable." }),
    c("ch-103", "w-sw-deals", "changedetection", at(2, 14),
      "Free shipping on orders over $500",
      "Winter sale: 15% off all frames with code COLD15\nEnds Sunday\nFree shipping on orders over $500",
      { category: "promotion", old_price: null, new_price: null, currency: null, importance: 4, headline: "Standwise runs 15% off all frames until Sunday", summary: "Standwise added a winter sale: 15% off every frame with code COLD15, ending Sunday.", recommended_action: "Check margin on a 10% weekend code before Friday." }),
    c("ch-104", "w-sw-s2", "changedetection", at(3, 9),
      "$519.00",
      "$549.00",
      { category: "price_increase", old_price: 519, new_price: 549, currency: "USD", importance: 4, headline: "Standwise raised Frame S2 to $549", summary: "Standwise increased the Frame S2 from $519 to $549.", recommended_action: "Keep our price; mention the gap in comparison ads." }),
    c("ch-105", "w-dw-ship", "changedetection", at(4, 11),
      "Returns accepted within 30 days of delivery\nWe cover return shipping",
      "Returns accepted within 14 days of delivery\nA $49 return shipping fee applies",
      { category: "policy_change", old_price: null, new_price: null, currency: null, importance: 4, headline: "Deskwell shortened returns to 14 days and added a $49 fee", summary: "Deskwell's return window went from 30 to 14 days, and returns now cost the customer $49.", recommended_action: "Add our free 30-day returns to the Pro 60\" product page and ads." }),
    c("ch-106", "w-amz-search", "opencli", at(0, 6),
      "rank: 4",
      "rank: 2",
      { category: "content_update", old_price: null, new_price: null, currency: null, importance: 3, headline: "Liftline Air 48 climbed to #2 for \"standing desk\" on Amazon", summary: "In the Amazon search results for \"standing desk\", Liftline Air 48 moved from 4th to 2nd place.", recommended_action: "Check whether Liftline started sponsored placements." },
      { item_id: "B0LIFT4848", field: "rank" }),
    c("ch-107", "w-ll-new", "changedetection", at(5, 15),
      "",
      "New: Liftline Air Kids, height range 22–34\"\nFrom $279",
      { category: "new_product", old_price: null, new_price: 279, currency: "USD", importance: 4, headline: "Liftline launched a $279 kids' desk", summary: "Liftline added the Air Kids, a children's standing desk from $279.", recommended_action: "Ask product whether a kids' line is on our roadmap." }),
    c("ch-108", "w-amz-search", "opencli", at(1, 18),
      "price: 429",
      "price: 409",
      { category: "price_drop", old_price: 429, new_price: 409, currency: "USD", importance: 3, headline: "Deskwell Pro 48 on Amazon dropped to $409", summary: "The Amazon listing for Deskwell Pro 48 moved from $429 to $409.", recommended_action: "None today; watch whether the website follows." },
      { item_id: "B0DWPRO48X", field: "price" }),
    c("ch-109", "w-dw-pro", "changedetection", at(2, 3),
      "3,214 reviews",
      "3,229 reviews",
      { category: "noise", old_price: null, new_price: null, currency: null, importance: 1, headline: "Deskwell Pro 60\" review counter ticked up", summary: "Only the review count changed.", recommended_action: "None" }),
    c("ch-110", "w-sw-deals", "changedetection", at(6, 12),
      "Updated 2 hours ago",
      "Updated 1 hour ago",
      { category: "noise", old_price: null, new_price: null, currency: null, importance: 1, headline: "Standwise deals page timestamp changed", summary: "Only the 'updated' timestamp changed.", recommended_action: "None" }),
  ].sort((a, b) => b.received_at.localeCompare(a.received_at));

  window.CW_SAMPLE = { brand: "Northdesk", watches, history, changes };
})();
