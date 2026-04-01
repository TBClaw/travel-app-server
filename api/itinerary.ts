import { Router } from 'express';
import { getDb } from '../db.js';

const router = Router();

// GET /api/itinerary/list
router.get('/list', (req, res) => {
  const db = getDb();
  const { status } = req.query as Record<string, string>;
  let sql = 'SELECT * FROM itineraries';
  const params: any[] = [];
  if (status) {
    sql += ' WHERE status = ?';
    params.push(status);
  }
  sql += ' ORDER BY updated_at DESC';
  const rows = db.prepare(sql).all(...params);
  res.json({ success: true, data: rows });
});

// GET /api/itinerary/:id
router.get('/:id', (req, res) => {
  const db = getDb();
  const itinerary = db.prepare('SELECT * FROM itineraries WHERE id = ?').get(req.params.id) as any;
  if (!itinerary) {
    return res.status(404).json({ success: false, error: 'Itinerary not found' });
  }
  const days = db.prepare('SELECT * FROM itinerary_days WHERE itinerary_id = ? ORDER BY day_number').all(itinerary.id);
  const daysWithSpots = days.map((d: any) => {
    const spots = db.prepare(
      'SELECT * FROM itinerary_spots WHERE itinerary_day_id = ? ORDER BY order_index'
    ).all(d.id);
    return { ...d, spots };
  });
  res.json({ success: true, data: { ...itinerary, days: daysWithSpots } });
});

// POST /api/itinerary/save
router.post('/save', (req, res) => {
  const db = getDb();
  const { title, description, start_date, end_date, total_budget, days } = req.body;

  if (!title) {
    return res.status(400).json({ success: false, error: 'title is required' });
  }

  const result = db.prepare(`
    INSERT INTO itineraries (title, description, start_date, end_date, total_budget)
    VALUES (@title, @description, @start_date, @end_date, @total_budget)
  `).run({ title, description, start_date, end_date, total_budget });

  const itinerary_id = result.lastInsertRowid;

  if (days && Array.isArray(days)) {
    const insertDay = db.prepare(`
      INSERT INTO itinerary_days (itinerary_id, day_number, date, theme, summary)
      VALUES (@itinerary_id, @day_number, @date, @theme, @summary)
    `);
    const insertSpot = db.prepare(`
      INSERT INTO itinerary_spots (itinerary_day_id, attraction_id, name, lat, lng, category, arrival_time, departure_time, transport_to_next, notes, order_index)
      VALUES (@itinerary_day_id, @attraction_id, @name, @lat, @lng, @category, @arrival_time, @departure_time, @transport_to_next, @notes, @order_index)
    `);

    const insertAll = db.transaction(() => {
      for (const day of days) {
        const dayRes = insertDay.run({ itinerary_id, ...day });
        const day_id = dayRes.lastInsertRowid;
        if (day.spots && Array.isArray(day.spots)) {
          for (let i = 0; i < day.spots.length; i++) {
            insertSpot.run({ itinerary_day_id: day_id, ...day.spots[i], order_index: i });
          }
        }
      }
    });
    insertAll();
  }

  res.json({ success: true, data: { id: itinerary_id } });
});

// PUT /api/itinerary/update
router.put('/update', (req, res) => {
  const db = getDb();
  const { id, title, description, start_date, end_date, total_budget, days } = req.body;

  db.prepare(`
    UPDATE itineraries SET title=@title, description=@description, start_date=@start_date,
    end_date=@end_date, total_budget=@total_budget, updated_at=CURRENT_TIMESTAMP
    WHERE id=@id
  `).run({ id, title, description, start_date, end_date, total_budget });

  // Delete old days/spots and re-insert
  db.prepare('DELETE FROM itinerary_days WHERE itinerary_id = ?').run(id);

  if (days && Array.isArray(days)) {
    const insertDay = db.prepare(`
      INSERT INTO itinerary_days (itinerary_id, day_number, date, theme, summary)
      VALUES (@itinerary_id, @day_number, @date, @theme, @summary)
    `);
    const insertSpot = db.prepare(`
      INSERT INTO itinerary_spots (itinerary_day_id, attraction_id, name, lat, lng, category, arrival_time, departure_time, transport_to_next, notes, order_index)
      VALUES (@itinerary_day_id, @attraction_id, @name, @lat, @lng, @category, @arrival_time, @departure_time, @transport_to_next, @notes, @order_index)
    `);

    const insertAll = db.transaction(() => {
      for (const day of days) {
        const dayRes = insertDay.run({ itinerary_id: id, ...day });
        const day_id = dayRes.lastInsertRowid;
        if (day.spots) {
          for (let i = 0; i < day.spots.length; i++) {
            insertSpot.run({ itinerary_day_id: day_id, ...day.spots[i], order_index: i });
          }
        }
      }
    });
    insertAll();
  }

  res.json({ success: true });
});

// DELETE /api/itinerary/:id/delete
router.delete('/:id/delete', (req, res) => {
  const db = getDb();
  db.prepare('DELETE FROM itineraries WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

// POST /api/itinerary/generate
router.post('/generate', async (req, res) => {
  const { city_ids, days: totalDays = 3, preferences = {} } = req.body;
  const db = getDb();

  if (!city_ids || !Array.isArray(city_ids) || city_ids.length === 0) {
    return res.status(400).json({ success: false, error: 'city_ids is required' });
  }

  // Fetch cities
  const cities = city_ids.map((id: number) =>
    db.prepare('SELECT * FROM cities WHERE id = ?').get(id)
  ).filter(Boolean);

  // Fetch attractions for each city
  const allAttractions: any[] = [];
  for (const city of cities) {
    const attractions = db.prepare(
      'SELECT * FROM attractions WHERE city_id = ? ORDER BY avg_rating DESC LIMIT 20'
    ).all((city as any).id);
    allAttractions.push(...attractions.map((a: any) => ({ ...a, city: (city as any).name })));
  }

  // Simple rule-based generation
  const daysPerCity = Math.max(1, Math.floor(totalDays / cities.length));
  const generatedDays: any[] = [];
  let attrIndex = 0;

  for (let d = 0; d < totalDays; d++) {
    const cityIdx = Math.min(Math.floor(d / daysPerCity), cities.length - 1);
    const city = cities[cityIdx] as any;
    const dayDate = new Date();
    dayDate.setDate(dayDate.getDate() + d);

    const cityAttrs = allAttractions.filter(a => a.city_id === city.id);
    const spots: any[] = [];

    for (let s = 0; s < Math.min(4, cityAttrs.length); s++) {
      const attr = cityAttrs[(attrIndex + s) % cityAttrs.length];
      const baseHour = 9 + s * 2;
      spots.push({
        attraction_id: attr.id,
        name: attr.name,
        lat: attr.lat,
        lng: attr.lng,
        category: attr.category,
        arrival_time: `${String(baseHour).padStart(2, '0')}:00`,
        departure_time: `${String(baseHour + 1).padStart(2, '0')}:30`,
        transport_to_next: s < 3 ? '🚗 打车 / 驾车' : null,
        notes: attr.highlight,
        order_index: s,
      });
    }
    attrIndex += 4;

    generatedDays.push({
      day_number: d + 1,
      date: dayDate.toISOString().split('T')[0],
      theme: `${city.name}深度游 · 第${d + 1}天`,
      summary: `全天游览${city.name}核心景区，涵盖${spots.slice(0, 2).map((sp: any) => sp.name).join('、')}等景点`,
      spots,
    });
  }

  // Call Minimax API if key available
  let aiSuggestion = null;
  const minimaxKey = process.env.MINIMAX_API_KEY;
  if (minimaxKey) {
    try {
      const prompt = `你是一位资深旅行规划师。请为以下行程提供一条优化建议（50字以内）：

行程：${cities.map((c: any) => c.name).join('→')}，共${totalDays}天，
旅行偏好：${JSON.stringify(preferences)}。

请从行程节奏、亲子适配、当地美食等角度给出一条实用建议。`;

      const response = await fetch('https://api.minimax.chat/v1/text/chatcompletion_pro?GroupId=' + process.env.MINIMAX_GROUP_ID, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${minimaxKey}`,
        },
        body: JSON.stringify({
          model: 'minimax-intern-01',
          messages: [{ role: 'user', content: prompt }],
          max_tokens: 100,
        }),
      });
      const data = await response.json();
      if (data.choices && data.choices[0]) {
        aiSuggestion = data.choices[0].message.content;
      }
    } catch (e) {
      console.warn('[AI] Minimax call failed:', e);
    }
  }

  const startDate = new Date().toISOString().split('T')[0];
  const endDateObj = new Date();
  endDateObj.setDate(endDateObj.getDate() + totalDays - 1);
  const endDate = endDateObj.toISOString().split('T')[0];

  res.json({
    success: true,
    data: {
      title: `${cities.map((c: any) => c.name).join('·')} ${totalDays}日深度游`,
      description: `由AI智能生成的${totalDays}日行程方案，覆盖${cities.length}座城市`,
      start_date: startDate,
      end_date: endDate,
      days: generatedDays,
      ai_suggestion: aiSuggestion,
    },
  });
});

export default router;
