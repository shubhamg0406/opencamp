function normalizeFacility(facility) {
  const address = facility.FACILITYADDRESS?.find((item) => item.FacilityAddressType === "Physical") || facility.FACILITYADDRESS?.[0];
  const media = facility.MEDIA?.find((item) => item.MediaType === "Image") || facility.MEDIA?.[0];
  return {
    id: facility.FacilityID,
    name: facility.FacilityName,
    description: facility.FacilityDescription,
    latitude: facility.FacilityLatitude,
    longitude: facility.FacilityLongitude,
    reservable: facility.Reservable,
    reservationUrl: facility.FacilityReservationURL || "",
    state: address?.AddressStateCode || "",
    city: address?.City || "",
    facilityType: facility.FacilityTypeDescription || "",
    organization: facility.ORGANIZATION?.[0]?.OrgName || facility.ORGANIZATION?.[0]?.OrgAbbrevName || "",
    imageUrl: media?.URL || media?.EntityMediaAssetName || "",
    lastUpdated: facility.LastUpdatedDate,
  };
}

export default async function handler(request, response) {
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    return response.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.RIDB_API_KEY;
  if (!apiKey) {
    return response.status(200).json({
      mode: "unconfigured",
      source: "RIDB",
      message: "Add RIDB_API_KEY to load official public campground metadata.",
      facilities: [],
    });
  }

  const query = String(request.query?.q || "campground").trim().slice(0, 80);
  const facilityIds = String(request.query?.ids || "")
    .split(",")
    .map((id) => id.replace(/[^0-9]/g, ""))
    .filter(Boolean)
    .slice(0, 12);
  const state = String(request.query?.state || "").toUpperCase().replace(/[^A-Z,]/g, "").slice(0, 30);
  const limit = Math.min(Math.max(Number.parseInt(request.query?.limit, 10) || 30, 1), 50);
  const offset = Math.max(Number.parseInt(request.query?.offset, 10) || 0, 0);
  const latitude = Number.parseFloat(request.query?.latitude);
  const longitude = Number.parseFloat(request.query?.longitude);
  const radius = Math.min(Math.max(Number.parseFloat(request.query?.radius) || 25, 1), 25);
  const url = new URL("https://ridb.recreation.gov/api/v1/facilities");
  url.searchParams.set("query", query);
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("activity", "9");
  url.searchParams.set("full", "true");
  if (state) url.searchParams.set("state", state);
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
    url.searchParams.set("latitude", String(latitude));
    url.searchParams.set("longitude", String(longitude));
    url.searchParams.set("radius", String(radius));
  }

  try {
    if (facilityIds.length > 0) {
      const records = await Promise.all(facilityIds.map(async (facilityId) => {
        const facilityUrl = new URL(`https://ridb.recreation.gov/api/v1/facilities/${facilityId}`);
        facilityUrl.searchParams.set("full", "true");
        const facilityResponse = await fetch(facilityUrl, {
          headers: { apikey: apiKey, accept: "application/json" },
        });
        if (!facilityResponse.ok) return null;
        return facilityResponse.json();
      }));
      const facilities = records
        .flatMap((record) => (Array.isArray(record) ? record : [record]))
        .filter(Boolean)
        .map(normalizeFacility);
      response.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
      return response.status(200).json({
        mode: "official-metadata",
        source: "RIDB",
        facilities,
        notice: "RIDB metadata does not by itself prove current campsite availability.",
      });
    }

    const ridbResponse = await fetch(url, {
      headers: { apikey: apiKey, accept: "application/json" },
    });
    if (!ridbResponse.ok) throw new Error(`RIDB returned ${ridbResponse.status}`);
    const data = await ridbResponse.json();
    const facilities = (data.RECDATA || []).map(normalizeFacility);
    const resultsMetadata = data.METADATA?.RESULTS || {};
    const total = Number(resultsMetadata.TOTAL_COUNT ?? resultsMetadata.total_count ?? facilities.length) || facilities.length;

    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400");
    return response.status(200).json({
      mode: "official-metadata",
      source: "RIDB",
      facilities,
      metadata: data.METADATA || null,
      pagination: { total, limit, offset },
      notice: "RIDB metadata does not by itself prove current campsite availability.",
    });
  } catch (error) {
    return response.status(502).json({ error: "Campground metadata is temporarily unavailable.", detail: error.message });
  }
}
