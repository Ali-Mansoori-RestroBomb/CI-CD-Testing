export const SALES_TYPES = ['summary', 'trend', 'hourly', 'items', 'category', 'payments', 'channels'];
const round2 = (n) => Math.round((n || 0) * 100) / 100;

export function mergeSalesByType(type, datas) {
  const list = datas.filter(Boolean);
  switch (type) {
    case 'summary': {
      const c = { orders: 0, itemSales: 0, discounts: 0, netSales: 0, cancelled: 0, cancelledAmount: 0 };
      for (const d of list) { c.orders += d.orders || 0; c.itemSales += d.itemSales || 0; c.discounts += d.discounts || 0; c.netSales += d.netSales || 0; c.cancelled += d.cancelled || 0; c.cancelledAmount += d.cancelledAmount || 0; }
      return { ...c, itemSales: round2(c.itemSales), discounts: round2(c.discounts), netSales: round2(c.netSales), cancelledAmount: round2(c.cancelledAmount), aov: c.orders ? round2(c.netSales / c.orders) : 0 };
    }
    case 'trend': {
      const map = new Map();
      for (const d of list) for (const p of d.series || []) { const cur = map.get(p.bucket) || { bucket: p.bucket, orders: 0, netSales: 0 }; cur.orders += p.orders || 0; cur.netSales += p.netSales || 0; map.set(p.bucket, cur); }
      const series = [...map.values()].map((p) => ({ ...p, netSales: round2(p.netSales) })).sort((a, b) => a.bucket < b.bucket ? -1 : 1);
      return { series };
    }
    case 'hourly': {
      const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, netSales: 0 }));
      for (const d of list) for (const p of d.hourly || []) { const h = p.hour; if (h >= 0 && h < 24) { hourly[h].orders += p.orders || 0; hourly[h].netSales += p.netSales || 0; } }
      hourly.forEach((p) => { p.netSales = round2(p.netSales); });
      return { hourly };
    }
    case 'items': {
      const map = new Map();
      for (const d of list) for (const it of d.items || []) { const cur = map.get(it.name) || { name: it.name, qty: 0, revenue: 0 }; cur.qty += it.qty || 0; cur.revenue += it.revenue || 0; map.set(it.name, cur); }
      const items = [...map.values()].map((it) => ({ ...it, revenue: round2(it.revenue) })).sort((a, b) => b.revenue - a.revenue).slice(0, 50);
      return { items };
    }
    case 'category': {
      const map = new Map();
      for (const d of list) for (const cat of d.categories || []) { const cur = map.get(cat.category) || { category: cat.category, qty: 0, revenue: 0 }; cur.qty += cat.qty || 0; cur.revenue += cat.revenue || 0; map.set(cat.category, cur); }
      const categories = [...map.values()].map((c) => ({ ...c, revenue: round2(c.revenue) })).sort((a, b) => b.revenue - a.revenue);
      return { categories };
    }
    case 'payments': {
      const map = new Map();
      for (const d of list) for (const p of d.payments || []) { const cur = map.get(p.method) || { method: p.method, orders: 0, revenue: 0 }; cur.orders += p.orders || 0; cur.revenue += p.revenue || 0; map.set(p.method, cur); }
      const payments = [...map.values()].map((p) => ({ ...p, revenue: round2(p.revenue) })).sort((a, b) => b.revenue - a.revenue);
      return { payments };
    }
    case 'channels': {
      const ch = new Map(), src = new Map();
      for (const d of list) { for (const c of d.byChannel || []) { const cur = ch.get(c.channel) || { channel: c.channel, orders: 0, revenue: 0 }; cur.orders += c.orders || 0; cur.revenue += c.revenue || 0; ch.set(c.channel, cur); } for (const s of d.bySource || []) { const cur = src.get(s.source) || { source: s.source, orders: 0, revenue: 0 }; cur.orders += s.orders || 0; cur.revenue += s.revenue || 0; src.set(s.source, cur); } }
      return { byChannel: [...ch.values()].map((c) => ({ ...c, revenue: round2(c.revenue) })), bySource: [...src.values()].map((s) => ({ ...s, revenue: round2(s.revenue) })) };
    }
    default: return null;
  }
}
