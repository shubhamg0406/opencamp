import { normalizeForecast, openMeteoForecastUrl } from "../src/lib/weather.js";

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const latitude = Number.parseFloat(request.query?.latitude);
  const longitude = Number.parseFloat(request.query?.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return response.status(400).json({ error: "Valid latitude and longitude are required." });
  }

  try {
    const forecastResponse = await fetch(openMeteoForecastUrl(latitude, longitude), {
      headers: { accept: "application/json", "user-agent": "OpenCamp hobby weather/1.0" },
    });
    if (!forecastResponse.ok) throw new Error(`Open-Meteo returned ${forecastResponse.status}`);
    const payload = await forecastResponse.json();
    const forecast = normalizeForecast(payload);
    if (!forecast.length) throw new Error("Open-Meteo returned no usable forecast days");

    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=1800, stale-while-revalidate=3600");
    return response.status(200).json({
      mode: "live-forecast",
      source: "Open-Meteo",
      attributionUrl: "https://open-meteo.com/",
      timezone: payload.timezone || "",
      forecast,
    });
  } catch (error) {
    return response.status(502).json({ error: "The campground forecast is temporarily unavailable.", detail: error.message });
  }
}
