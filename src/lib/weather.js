const DAILY_FIELDS = [
  "weather_code",
  "temperature_2m_max",
  "temperature_2m_min",
  "precipitation_probability_max",
  "wind_speed_10m_max",
];

export function weatherKind(code) {
  const value = Number(code);
  if (value <= 1) return "clear";
  if (value <= 3) return "partly-cloudy";
  if (value === 45 || value === 48) return "fog";
  if ((value >= 51 && value <= 67) || (value >= 80 && value <= 82)) return "rain";
  if ((value >= 71 && value <= 77) || value === 85 || value === 86) return "snow";
  if (value >= 95) return "storm";
  return "cloudy";
}

export function weatherLabel(code) {
  return {
    clear: "Clear",
    "partly-cloudy": "Partly cloudy",
    fog: "Foggy",
    rain: "Rain possible",
    snow: "Snow possible",
    storm: "Thunderstorms",
    cloudy: "Cloudy",
  }[weatherKind(code)];
}

export function openMeteoForecastUrl(latitude, longitude) {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("daily", DAILY_FIELDS.join(","));
  url.searchParams.set("temperature_unit", "fahrenheit");
  url.searchParams.set("wind_speed_unit", "mph");
  url.searchParams.set("precipitation_unit", "inch");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "4");
  return url;
}

export function normalizeForecast(payload) {
  const daily = payload?.daily;
  if (!daily || !Array.isArray(daily.time)) return [];
  return daily.time.slice(0, 4).map((date, index) => {
    const code = Number(daily.weather_code?.[index]);
    return {
      date,
      code: Number.isFinite(code) ? code : 3,
      label: weatherLabel(code),
      high: Math.round(Number(daily.temperature_2m_max?.[index])),
      low: Math.round(Number(daily.temperature_2m_min?.[index])),
      precipitation: Math.round(Number(daily.precipitation_probability_max?.[index]) || 0),
      wind: Math.round(Number(daily.wind_speed_10m_max?.[index]) || 0),
    };
  }).filter((day) => day.date && Number.isFinite(day.high) && Number.isFinite(day.low));
}
