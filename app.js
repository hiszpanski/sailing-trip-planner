(() => {
  const SOCAL_CENTER = [33.5, -118.6];
  const SOCAL_ZOOM = 9;
  const EARTH_RADIUS_NM = 3440.065;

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

  const routeLine = L.polyline([], {
    color: "#4aa3ff",
    weight: 3,
    opacity: 0.9,
    dashArray: "6 6",
  }).addTo(map);

  const waypoints = [];

  const listEl = document.getElementById("waypoint-list");
  const totalDistEl = document.getElementById("total-distance");
  const totalDurEl = document.getElementById("total-duration");
  const speedInput = document.getElementById("boat-speed");
  const boatTypeSelect = document.getElementById("boat-type");
  const undoBtn = document.getElementById("undo-btn");
  const clearBtn = document.getElementById("clear-btn");

  function haversineNm(a, b) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS_NM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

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
      render();
    });
    marker.on("dragend", () => render());
    marker.on("click", () => {
      const idx = waypoints.indexOf(wp);
      if (idx !== -1) removeWaypoint(idx);
    });

    render();
  }

  function removeWaypoint(idx) {
    const [wp] = waypoints.splice(idx, 1);
    if (wp) map.removeLayer(wp.marker);
    render();
  }

  function clearWaypoints() {
    while (waypoints.length) {
      const wp = waypoints.pop();
      map.removeLayer(wp.marker);
    }
    render();
  }

  function render() {
    routeLine.setLatLngs(waypoints.map((w) => w.latlng));

    waypoints.forEach((wp, idx) => {
      const role = markerRole(idx);
      const label = markerLabel(idx);
      wp.marker.setIcon(makeIcon(role, label));
    });

    listEl.innerHTML = "";
    if (waypoints.length === 0) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = "No waypoints yet.";
      listEl.appendChild(li);
    } else {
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

    const dist = totalDistance();
    totalDistEl.textContent = dist.toFixed(2);

    const speed = parseFloat(speedInput.value);
    if (dist > 0 && speed > 0) {
      totalDurEl.textContent = formatDuration(dist / speed);
    } else {
      totalDurEl.textContent = "—";
    }

    undoBtn.disabled = waypoints.length === 0;
    clearBtn.disabled = waypoints.length === 0;
  }

  map.on("click", (e) => addWaypoint(e.latlng));

  undoBtn.addEventListener("click", () => {
    if (waypoints.length) removeWaypoint(waypoints.length - 1);
  });
  clearBtn.addEventListener("click", clearWaypoints);

  boatTypeSelect.addEventListener("change", () => {
    const opt = boatTypeSelect.selectedOptions[0];
    const preset = opt && opt.dataset.speed;
    if (preset) {
      speedInput.value = preset;
      render();
    }
  });

  speedInput.addEventListener("input", render);

  render();
})();
