import { Router } from 'express';

const router = Router();

const TENCENT_KEY = 'PSXBZ-HRIKW-PMZRF-3XQJH-SXBF6-2RFSU';

function buildUrl(endpoint: string, params: Record<string, string>): string {
  const qs = new URLSearchParams(params);
  return `https://apis.map.qq.com${endpoint}?${qs.toString()}`;
}

// GET /api/tencent/poi?keyword=西湖&region=杭州
router.get('/poi', async (req, res) => {
  const { keyword, region, lat, lng } = req.query as Record<string, string>;
  const params: Record<string, string> = {
    key: TENCENT_KEY,
    keyword: keyword || '',
    output: 'json',
    page_size: '20',
  };
  if (region) params.region = region;
  if (lat && lng) {
    params.location = `${lat},${lng}`;
    params.page_size = '20';
  }
  try {
    const url = buildUrl('/ws/place/v1/search', params);
    const resp = await fetch(url);
    const data = await resp.json() as any;
    if (data.status !== 0) {
      return res.json({ success: true, data: [], error: data.message || 'API error' });
    }
    const results = (data.data || []).map((item: any) => ({
      id: item.id,
      title: item.title,
      address: item.address,
      category: item.category,
      lat: item.location.lat,
      lng: item.location.lng,
      distance: (item as any)._distance,
    }));
    res.json({ success: true, data: results });
  } catch (err: any) {
    res.json({ success: true, data: [], error: err.message });
  }
});

// GET /api/tencent/geocode?address=杭州市西湖区
router.get('/geocode', async (req, res) => {
  const { address } = req.query as Record<string, string>;
  if (!address) return res.status(400).json({ success: false, error: 'address required' });
  try {
    const params = { address, key: TENCENT_KEY, output: 'json' };
    const url = buildUrl('/ws/geocoder/v1/', params);
    const resp = await fetch(url);
    const data = await resp.json() as any;
    if (data.status !== 0) {
      return res.json({ success: true, data: null, error: data.message || 'API error' });
    }
    res.json({ success: true, data: { lat: data.result.location.lat, lng: data.result.location.lng } });
  } catch (err: any) {
    res.json({ success: true, data: null, error: err.message });
  }
});

// POST /api/tencent/route
router.post('/route', async (req, res) => {
  const { from, to, mode = 'driving' } = req.body as { from?: {lat: number, lng: number}, to?: {lat: number, lng: number}, mode?: string };
  if (!from || !to) return res.status(400).json({ success: false, error: 'from and to required' });

  const routeMode = mode === 'walking' ? 'walking' : mode === 'transit' ? 'transit' : 'driving';
  const policy = mode === 'transit' ? 'LEAST_TIME' : 'LEAST_DISTANCE';
  const coordStr = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const params = new URLSearchParams({
    key: TENCENT_KEY,
    output: 'json',
    policy,
  });
  const url = `https://apis.map.qq.com/route/v1/${routeMode}/${coordStr}?${params.toString()}`;

  try {
    const resp = await fetch(url);
    const data = await resp.json() as any;
    if (data.status !== 0) {
      return res.json({ success: true, data: null, error: data.message || 'API error' });
    }
    const route = data.result?.routes?.[0];
    if (!route) return res.json({ success: true, data: null });
    res.json({
      success: true,
      data: {
        distance_km: Math.round(route.distance / 100) / 10,
        duration_min: Math.round(route.duration / 60),
        steps: (route.steps || []).map((s: any) => s.instruction),
        polyline: route.polyline,
      },
    });
  } catch (err: any) {
    res.json({ success: true, data: null, error: err.message });
  }
});

// POST /api/tencent/batch_route
router.post('/batch_route', async (req, res) => {
  const { points = [], mode = 'driving' } = req.body as { points?: {lat: number, lng: number}[], mode?: string };
  if (points.length < 2) return res.json({ success: true, data: { legs: [], total_km: 0, total_min: 0 } });
  const routeMode = mode === 'walking' ? 'walking' : 'driving';
  const legs: any[] = [];
  let totalDist = 0, totalDur = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i], to = points[i + 1];
    const coordStr = `${from.lng},${from.lat};${to.lng},${to.lat}`;
    const params = new URLSearchParams({ key: TENCENT_KEY, output: 'json', policy: 'LEAST_DISTANCE' });
    const url = `https://apis.map.qq.com/route/v1/${routeMode}/${coordStr}?${params.toString()}`;
    try {
      const resp = await fetch(url);
      const data = await resp.json() as any;
      const dist = data.result?.routes?.[0]?.distance || 0;
      const dur = data.result?.routes?.[0]?.duration || 0;
      legs.push({ from: i, to: i + 1, distance_km: Math.round(dist / 100) / 10, duration_min: Math.round(dur / 60) });
      totalDist += dist;
      totalDur += dur;
    } catch {
      legs.push({ from: i, to: i + 1, distance_km: 0, duration_min: 0 });
    }
  }
  res.json({ success: true, data: { legs, total_km: Math.round(totalDist / 100) / 10, total_min: Math.round(totalDur / 60) } });
});

export default router;
