import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate';
import { CHENNAI_VIEWBOX, nominatim } from '../../utils/nominatim';

/**
 * Geocoding = turning an address into coordinates (and back), using
 * OpenStreetMap's free Nominatim service.
 *
 * Requests go through this server (not the browser), so they can be spaced
 * out and cached as Nominatim's usage policy asks (see utils/nominatim.ts).
 */
export const geocodeRouter = Router();

/** GET /api/geocode/search?q=Velachery Main Road  -> up to 5 matching places */
geocodeRouter.get('/search', async (req, res) => {
  const { q } = validate(z.object({ q: z.string().trim().min(3, 'Type at least 3 characters') }), req.query);
  const params = new URLSearchParams({ q, format: 'json', limit: '5', countrycodes: 'in', viewbox: CHENNAI_VIEWBOX });
  const results: any[] = await nominatim(`/search?${params}`);
  res.json({
    results: results.map((r) => ({ label: r.display_name, lat: Number(r.lat), lng: Number(r.lon) })),
  });
});

/** GET /api/geocode/reverse?lat=..&lng=..  -> readable address of a map point */
geocodeRouter.get('/reverse', async (req, res) => {
  const { lat, lng } = validate(
    z.object({ lat: z.coerce.number().min(-90).max(90), lng: z.coerce.number().min(-180).max(180) }),
    req.query,
  );
  const params = new URLSearchParams({ lat: lat.toFixed(5), lon: lng.toFixed(5), format: 'json', zoom: '17' });
  const result = await nominatim(`/reverse?${params}`);
  res.json({ label: result?.display_name ?? null });
});
