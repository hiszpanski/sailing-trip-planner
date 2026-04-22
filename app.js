(() => {
  const SOCAL_CENTER = [33.5, -118.6];
  const SOCAL_ZOOM = 9;
  const EARTH_RADIUS_NM = 3440.065;

  const BOATS = {
    "cruising-sailboat": {
      name: "Cruising sailboat",
      motorSpeed: 5.0,
      maxSpeed: 6.5,
      sailEff: 0.55,
      category: "sail",
    },
    "racing-sailboat": {
      name: "Racing sailboat",
      motorSpeed: 6.0,
      maxSpeed: 9.0,
      sailEff: 0.70,
      category: "sail",
    },
    "cruising-catamaran": {
      name: "Cruising catamaran",
      motorSpeed: 7.0,
      maxSpeed: 10.0,
      sailEff: 0.65,
      category: "sail",
    },
    "performance-catamaran": {
      name: "Performance catamaran",
      motorSpeed: 8.0,
      maxSpeed: 15.0,
      sailEff: 0.80,
      category: "sail",
    },
    trawler: {
      name: "Trawler",
      motorSpeed: 8.0,
      maxSpeed: 8.0,
      sailEff: 0,
      category: "motor",
    },
    "motor-yacht": {
      name: "Motor yacht",
      motorSpeed: 20.0,
      maxSpeed: 20.0,
      sailEff: 0,
      category: "motor",
    },
  };

  const map = L.map("map", {
    center: SOCAL_CENTER,
    zoom: SOCAL_ZOOM,
    worldCopyJump: true,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(map);

  const accentColor = () =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--accent")
      .trim() || "#4aa3ff";

  const routeLine = L.polyline([], {
    color: accentColor(),
    weight: 3,
    opacity: 0.9,
    dashArray: "6 6",
  }).addTo(map);

  if (window.matchMedia) {
    window
      .matchMedia("(prefers-color-scheme: light)")
      .addEventListener("change", () => routeLine.setStyle({ color: accentColor() }));
  }

  const waypoints = [];
  const windCache = new Map();

  const listEl = document.getElementById("waypoint-list");
  const totalDistEl = document.getElementById("total-distance");
  const totalDurEl = document.getElementById("total-duration");
  const etaEl = document.getElementById("eta");
  const breakdownEl = document.getElementById("breakdown");
  const barSailEl = document.getElementById("bar-sail");
  const barMotorEl = document.getElementById("bar-motor");
  const sailTimeEl = document.getElementById("sail-time");
  const motorTimeEl = document.getElementById("motor-time");
  const boatTypeSelect = document.getElementById("boat-type");
  const motorSpeedInput = document.getElementById("motor-speed");
  const maxSpeedInput = document.getElementById("max-speed");
  const departureInput = document.getElementById("departure");
  const useWindInput = document.getElementById("use-wind");
  const windStatusEl = document.getElementById("wind-status");
  const undoBtn = document.getElementById("undo-btn");
  const clearBtn = document.getElementById("clear-btn");
  const reverseBtn = document.getElementById("reverse-btn");

  function toLocalDateTime(d) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(
      d.getDate()
    )}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function initDefaults() {
    const d = new Date();
    d.setHours(6, 0, 0, 0);
    if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    departureInput.value = toLocalDateTime(d);
    applyBoatPreset();
  }

  function applyBoatPreset() {
    const b = BOATS[boatTypeSelect.value];
    if (!b) return;
    motorSpeedInput.value = b.motorSpeed;
    maxSpeedInput.value = b.maxSpeed;
  }

  function currentBoat() {
    const base = BOATS[boatTypeSelect.value] || BOATS["cruising-sailboat"];
    const motor = parseFloat(motorSpeedInput.value);
    const max = parseFloat(maxSpeedInput.value);
    return {
      ...base,
      motorSpeed: isFinite(motor) && motor > 0 ? motor : base.motorSpeed,
      maxSpeed: isFinite(max) && max > 0 ? max : base.maxSpeed,
    };
  }

  function toRad(d) {
    return (d * Math.PI) / 180;
  }
  function toDeg(r) {
    return (r * 180) / Math.PI;
  }

  function haversineNm(a, b) {
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function initialBearing(a, b) {
    const φ1 = toRad(a.lat);
    const φ2 = toRad(b.lat);
    const Δλ = toRad(b.lng - a.lng);
    const y = Math.sin(Δλ) * Math.cos(φ2);
    const x =
      Math.cos(φ1) * Math.sin(φ2) -
      Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  // TWA in [0, 180]. windFromDir is meteorological (dir wind is coming FROM).
  function trueWindAngle(courseBearing, windFromDir) {
    return Math.abs(((windFromDir - courseBearing + 540) % 360) - 180);
  }

  // Simple polar: returns expected sail speed (kt) for a TWA (deg) and TWS (kt).
  function polarSailSpeed(twa, tws, boat) {
    if (boat.category !== "sail") return 0;
    if (tws < 3) return 0;
    const minTwa = 35;
    if (twa < minTwa) return 0;
    let eff;
    if (twa < 100) {
      eff = boat.sailEff * (0.7 + ((twa - minTwa) / (100 - minTwa)) * 0.3);
    } else {
      eff = boat.sailEff * (1 - ((twa - 100) / 80) * 0.4);
    }
    return Math.min(tws * eff, boat.maxSpeed);
  }

  // Decide actual speed and whether motoring. Motor if sail speed is weak vs motor.
  function segmentPerformance(courseBearing, wind, boat) {
    if (boat.category === "motor" || !wind) {
      return { speed: boat.motorSpeed, motoring: true, twa: null };
    }
    const twa = trueWindAngle(courseBearing, wind.direction);
    const sail = polarSailSpeed(twa, wind.speed, boat);
    const threshold = boat.motorSpeed * 0.6;
    if (sail < threshold) {
      return { speed: boat.motorSpeed, motoring: true, twa };
    }
    return { speed: sail, motoring: false, twa };
  }

  // --- wind fetching ---------------------------------------------------------

  async function fetchWind(latlng) {
    const key = `${latlng.lat.toFixed(2)},${latlng.lng.toFixed(2)}`;
    if (windCache.has(key)) return windCache.get(key);
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", latlng.lat.toFixed(4));
    url.searchParams.set("longitude", latlng.lng.toFixed(4));
    url.searchParams.set("hourly", "wind_speed_10m,wind_direction_10m");
    url.searchParams.set("wind_speed_unit", "kn");
    url.searchParams.set("forecast_days", "16");
    url.searchParams.set("timezone", "UTC");
    const res = await fetch(url.toString());
    if (!res.ok) throw new Error(`Wind fetch failed: ${res.status}`);
    const data = await res.json();
    const series = data.hourly.time.map((t, i) => ({
      t: new Date(t + "Z").getTime(),
      speed: data.hourly.wind_speed_10m[i],
      direction: data.hourly.wind_direction_10m[i],
    }));
    windCache.set(key, series);
    return series;
  }

  function sampleWind(series, timeMs) {
    if (!series || !series.length) return null;
    if (timeMs <= series[0].t) return series[0];
    if (timeMs >= series[series.length - 1].t)
      return series[series.length - 1];
    // binary search
    let lo = 0,
      hi = series.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (series[mid].t <= timeMs) lo = mid;
      else hi = mid;
    }
    const a = series[lo];
    const b = series[hi];
    const f = (timeMs - a.t) / (b.t - a.t);
    // interpolate direction as vector to avoid 359↔1 jump
    const ar = toRad(a.direction);
    const br = toRad(b.direction);
    const x = Math.cos(ar) * (1 - f) + Math.cos(br) * f;
    const y = Math.sin(ar) * (1 - f) + Math.sin(br) * f;
    const dir = (toDeg(Math.atan2(y, x)) + 360) % 360;
    return {
      t: timeMs,
      speed: a.speed * (1 - f) + b.speed * f,
      direction: dir,
    };
  }

  function interpWindPoint(seriesA, seriesB, timeMs, fracAlongLeg) {
    const wa = sampleWind(seriesA, timeMs);
    const wb = sampleWind(seriesB, timeMs);
    if (!wa || !wb) return wa || wb;
    const ar = toRad(wa.direction);
    const br = toRad(wb.direction);
    const x = Math.cos(ar) * (1 - fracAlongLeg) + Math.cos(br) * fracAlongLeg;
    const y = Math.sin(ar) * (1 - fracAlongLeg) + Math.sin(br) * fracAlongLeg;
    const dir = (toDeg(Math.atan2(y, x)) + 360) % 360;
    return {
      speed: wa.speed * (1 - fracAlongLeg) + wb.speed * fracAlongLeg,
      direction: dir,
    };
  }

  // --- passage simulation ----------------------------------------------------

  function simulate({ boat, departureMs, winds }) {
    const result = {
      totalHours: 0,
      sailingHours: 0,
      motoringHours: 0,
      arrivalMs: departureMs,
      truncated: false,
    };
    if (waypoints.length < 2) return result;

    let t = departureMs;
    const stepHours = 0.25;

    for (let i = 1; i < waypoints.length; i++) {
      const from = waypoints[i - 1].latlng;
      const to = waypoints[i].latlng;
      const legNm = haversineNm(from, to);
      if (legNm < 0.001) continue;
      const bearing = initialBearing(from, to);
      let remaining = legNm;

      while (remaining > 1e-4) {
        const fracAlong = 1 - remaining / legNm;
        let wind = null;
        if (winds) {
          wind = interpWindPoint(winds[i - 1], winds[i], t, fracAlong);
        }
        const perf = segmentPerformance(bearing, wind, boat);
        const nmThisStep = perf.speed * stepHours;
        const actualNm = Math.min(nmThisStep, remaining);
        const actualHours = actualNm / perf.speed;
        if (perf.motoring) result.motoringHours += actualHours;
        else result.sailingHours += actualHours;
        result.totalHours += actualHours;
        t += actualHours * 3600 * 1000;
        remaining -= actualNm;
        if (winds && winds[i - 1] && t > winds[i - 1][winds[i - 1].length - 1].t) {
          result.truncated = true;
        }
      }
    }
    result.arrivalMs = t;
    return result;
  }

  // --- UI / rendering --------------------------------------------------------

  function legDistance(idx) {
    if (idx === 0) return 0;
    return haversineNm(waypoints[idx - 1].latlng, waypoints[idx].latlng);
  }

  function totalDistance() {
    let total = 0;
    for (let i = 1; i < waypoints.length; i++) {
      total += haversineNm(waypoints[i - 1].latlng, waypoints[i].latlng);
    }
    return total;
  }

  function formatDuration(hours) {
    if (!isFinite(hours) || hours <= 0) return "—";
    const totalMinutes = Math.round(hours * 60);
    const d = Math.floor(totalMinutes / (60 * 24));
    const h = Math.floor((totalMinutes % (60 * 24)) / 60);
    const m = totalMinutes % 60;
    const parts = [];
    if (d) parts.push(`${d}d`);
    if (h || d) parts.push(`${h}h`);
    parts.push(`${m}m`);
    return parts.join(" ");
  }

  function formatDateTime(ms) {
    const d = new Date(ms);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(
      d.getDate()
    )} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function formatLatLng(latlng) {
    const latDir = latlng.lat >= 0 ? "N" : "S";
    const lngDir = latlng.lng >= 0 ? "E" : "W";
    return `${Math.abs(latlng.lat).toFixed(4)}°${latDir}, ${Math.abs(
      latlng.lng
    ).toFixed(4)}°${lngDir}`;
  }

  function markerRole(idx) {
    if (idx === 0 && waypoints.length > 1) return "start";
    if (idx === waypoints.length - 1 && waypoints.length > 1) return "end";
    return "mid";
  }

  function markerLabel(idx) {
    if (waypoints.length <= 1) return "1";
    if (idx === 0) return "A";
    if (idx === waypoints.length - 1) return "B";
    return String(idx);
  }

  function makeIcon(role, label) {
    return L.divIcon({
      className: "",
      html: `<div class="wp-marker ${role}">${label}</div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
  }

  function addWaypoint(latlng) {
    const marker = L.marker(latlng, {
      draggable: true,
      icon: makeIcon("mid", "?"),
    }).addTo(map);

    const wp = { latlng, marker };
    waypoints.push(wp);

    marker.on("drag", (e) => {
      wp.latlng = e.target.getLatLng();
      renderImmediate();
    });
    marker.on("dragend", () => scheduleRender());
    marker.on("click", () => {
      const idx = waypoints.indexOf(wp);
      if (idx !== -1) removeWaypoint(idx);
    });

    scheduleRender();
  }

  function removeWaypoint(idx) {
    const [wp] = waypoints.splice(idx, 1);
    if (wp) map.removeLayer(wp.marker);
    scheduleRender();
  }

  function reverseWaypoints() {
    if (waypoints.length < 2) return;
    waypoints.reverse();
    scheduleRender();
  }

  function clearWaypoints() {
    while (waypoints.length) {
      const wp = waypoints.pop();
      map.removeLayer(wp.marker);
    }
    scheduleRender();
  }

  function renderList(estimate) {
    listEl.innerHTML = "";
    if (waypoints.length === 0) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "No waypoints yet.";
      listEl.appendChild(li);
      return;
    }
    waypoints.forEach((wp, idx) => {
      const li = document.createElement("li");
      const role = markerRole(idx);
      const label = markerLabel(idx);

      const badge = document.createElement("span");
      badge.className = `wp-badge ${role}`;
      badge.textContent = label;

      const info = document.createElement("div");
      info.className = "wp-coords";
      info.textContent = formatLatLng(wp.latlng);

      if (idx > 0) {
        const leg = document.createElement("span");
        leg.className = "wp-leg";
        leg.textContent = `Leg: ${legDistance(idx).toFixed(2)} nm`;
        info.prepend(leg);
      }

      const remove = document.createElement("button");
      remove.className = "wp-remove";
      remove.type = "button";
      remove.title = "Remove waypoint";
      remove.textContent = "×";
      remove.addEventListener("click", () => removeWaypoint(idx));

      li.appendChild(badge);
      li.appendChild(info);
      li.appendChild(remove);
      listEl.appendChild(li);
    });
  }

  function renderSummary(estimate) {
    const dist = totalDistance();
    totalDistEl.textContent = dist.toFixed(2);

    if (!estimate || estimate.totalHours <= 0) {
      totalDurEl.textContent = "—";
      etaEl.textContent = "—";
      breakdownEl.hidden = true;
      return;
    }

    totalDurEl.textContent = formatDuration(estimate.totalHours);
    etaEl.textContent = formatDateTime(estimate.arrivalMs);

    if (estimate.sailingHours > 0 || estimate.motoringHours > 0) {
      const total = estimate.sailingHours + estimate.motoringHours;
      const sailPct = (estimate.sailingHours / total) * 100;
      const motorPct = 100 - sailPct;
      barSailEl.style.width = `${sailPct}%`;
      barMotorEl.style.width = `${motorPct}%`;
      sailTimeEl.textContent = formatDuration(estimate.sailingHours);
      motorTimeEl.textContent = formatDuration(estimate.motoringHours);
      breakdownEl.hidden = false;
    } else {
      breakdownEl.hidden = true;
    }
  }

  function renderImmediate() {
    // Light update: route line + marker icons only (used during drag).
    routeLine.setLatLngs(waypoints.map((w) => w.latlng));
    waypoints.forEach((wp, idx) => {
      wp.marker.setIcon(makeIcon(markerRole(idx), markerLabel(idx)));
    });
  }

  let renderToken = 0;
  let renderTimer = null;

  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(doRender, 250);
  }

  async function doRender() {
    renderImmediate();
    const myToken = ++renderToken;
    const boat = currentBoat();
    const departureMs = Date.parse(departureInput.value) || Date.now();
    const useWind = useWindInput.checked && waypoints.length >= 2;

    undoBtn.disabled = waypoints.length === 0;
    clearBtn.disabled = waypoints.length === 0;
    reverseBtn.disabled = waypoints.length < 2;

    if (waypoints.length < 2) {
      windStatusEl.textContent = "Add at least two waypoints for an estimate.";
      windStatusEl.className = "hint";
      renderList();
      renderSummary(null);
      return;
    }

    if (!useWind || boat.category === "motor") {
      renderList();
      const est = simulate({ boat, departureMs, winds: null });
      renderSummary(est);
      windStatusEl.textContent =
        boat.category === "motor"
          ? "Motor vessel — wind ignored."
          : "Wind forecast disabled; using flat motor speed.";
      windStatusEl.className = "hint";
      return;
    }

    windStatusEl.textContent = "Fetching wind forecast…";
    windStatusEl.className = "hint";

    let winds;
    try {
      winds = await Promise.all(waypoints.map((w) => fetchWind(w.latlng)));
    } catch (err) {
      if (myToken !== renderToken) return;
      windStatusEl.textContent = `Wind fetch failed (${err.message}). Using flat motor speed.`;
      windStatusEl.className = "error";
      renderList();
      renderSummary(simulate({ boat, departureMs, winds: null }));
      return;
    }

    if (myToken !== renderToken) return;

    const horizonEnd = Math.min(
      ...winds.map((s) => s[s.length - 1].t)
    );
    const horizonStart = Math.max(...winds.map((s) => s[0].t));
    if (departureMs < horizonStart - 3600 * 1000) {
      windStatusEl.textContent =
        "Departure predates forecast window. Using flat motor speed.";
      windStatusEl.className = "error";
      renderList();
      renderSummary(simulate({ boat, departureMs, winds: null }));
      return;
    }
    if (departureMs > horizonEnd) {
      windStatusEl.textContent =
        "Departure is past the 16-day forecast horizon. Using flat motor speed.";
      windStatusEl.className = "error";
      renderList();
      renderSummary(simulate({ boat, departureMs, winds: null }));
      return;
    }

    const est = simulate({ boat, departureMs, winds });
    renderList(est);
    renderSummary(est);

    const startWind = sampleWind(winds[0], departureMs);
    const parts = [];
    if (startWind) {
      const dir = Math.round(startWind.direction);
      parts.push(
        `Wind at departure: ${startWind.speed.toFixed(1)} kt from ${dir}°`
      );
    }
    if (est.truncated) parts.push("route extends past forecast — extrapolated");
    windStatusEl.textContent = parts.join(" · ");
    windStatusEl.className = "ok";
  }

  // --- events ----------------------------------------------------------------

  map.on("click", (e) => addWaypoint(e.latlng));

  undoBtn.addEventListener("click", () => {
    if (waypoints.length) removeWaypoint(waypoints.length - 1);
  });
  clearBtn.addEventListener("click", clearWaypoints);
  reverseBtn.addEventListener("click", reverseWaypoints);

  boatTypeSelect.addEventListener("change", () => {
    applyBoatPreset();
    scheduleRender();
  });

  [motorSpeedInput, maxSpeedInput, departureInput].forEach((el) =>
    el.addEventListener("input", scheduleRender)
  );
  useWindInput.addEventListener("change", scheduleRender);

  initDefaults();
  doRender();
})();
