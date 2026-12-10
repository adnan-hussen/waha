// On-device XGBoost inference engine + Al Dhafra farm catalog + GPS math
(function () {
  let modelData = null;
  let farmsData = null;

  function loadJsonAsset(filename) {
    if (window.WahaNative && typeof window.WahaNative.readAsset === 'function') {
      const raw = window.WahaNative.readAsset(filename);
      if (raw) return JSON.parse(raw);
    }
    return null;
  }

  function ensureLoaded() {
    if (!modelData) modelData = loadJsonAsset('xgb_model.json');
    if (!farmsData) farmsData = loadJsonAsset('al_dhafra_farms.json');
    return Boolean(modelData && farmsData);
  }

  function evalTree(tree, x) {
    let node = tree;
    while (node.l === undefined) {
      const v = x[node.f];
      if (v === null || v === undefined || Number.isNaN(v)) {
        node = node.m === 1 ? node.y : node.n;
      } else if (v < node.t) {
        node = node.y;
      } else {
        node = node.n;
      }
    }
    return node.l;
  }

  function inferFeatures(features) {
    if (!ensureLoaded()) {
      return {
        tier: 0,
        tierKey: 'low',
        probs: [0.8, 0.15, 0.05],
        confidence: 0.8,
        eceDsm: 2.1,
        drivers: ['healthyCover']
      };
    }

    const x = features.map((v, idx) => (v === null || v === undefined ? NaN : Number(v)));

    // 1. XGBoost 3-class classifier
    const nClasses = modelData.classifier.nClasses;
    const logits = new Array(nClasses).fill(modelData.classifier.baseMargin);
    const clfTrees = modelData.classifier.trees;
    for (let i = 0; i < clfTrees.length; i++) {
      logits[i % nClasses] += evalTree(clfTrees[i], x);
    }
    const maxLogit = Math.max(...logits);
    const exps = logits.map(l => Math.exp(l - maxLogit));
    const sumExp = exps.reduce((a, b) => a + b, 0);
    const probs = exps.map(e => e / sumExp);

    let tier = 0;
    if (probs[1] > probs[tier]) tier = 1;
    if (probs[2] > probs[tier]) tier = 2;

    // 2. XGBoost continuous ECe (dS/m) regressor
    let regSum = modelData.regressor.baseMargin;
    const regTrees = modelData.regressor.trees;
    for (let i = 0; i < regTrees.length; i++) {
      regSum += evalTree(regTrees[i], x);
    }
    const eceDsm = Math.max(0.2, Math.min(60.0, Math.expm1(regSum)));

    // 3. Derive interpretable physical drivers from the plot's 25-feature vector
    // Feature indices in xgb_model.json:
    // 0:SI3, 1:dem_tpi_1500m, 4:SI2, 7:BI, 9:dem_elev_m, 10:lst_win_c, 13:gw_salinity_min, 15:lst_delta_c
    const drivers = [];
    const si2 = x[4], bi = x[7], tpi = x[1], elev = x[9], lst = x[10], gwMin = x[13];
    if (tier > 0 && ((Number.isFinite(si2) && si2 > 0.27) || (Number.isFinite(bi) && bi > 0.25))) {
      drivers.push('saltCrust');
    }
    if ((Number.isFinite(tpi) && tpi < -1.5) || (Number.isFinite(elev) && elev < 30) || (Number.isFinite(gwMin) && gwMin >= 16000)) {
      drivers.push('lowBasin');
    }
    if (tier > 0 && Number.isFinite(lst) && lst > 34.0) {
      drivers.push('warmDry');
    }
    if (drivers.length === 0) {
      drivers.push(tier === 0 ? 'healthyCover' : 'moistureStress');
    }

    return {
      tier,
      tierKey: modelData.classes[tier],
      probs: probs.map(p => Number(p.toFixed(3))),
      confidence: Number(probs[tier].toFixed(3)),
      eceDsm: Number(eceDsm.toFixed(1)),
      drivers,
      cvMetrics: modelData.cvMetrics,
      snapshot: {
        si2: Number.isFinite(si2) ? Number(si2.toFixed(3)) : null,
        bi: Number.isFinite(bi) ? Number(bi.toFixed(3)) : null,
        elevM: Number.isFinite(elev) ? Math.round(elev) : null,
        lstWinC: Number.isFinite(lst) ? Number(lst.toFixed(1)) : null,
        gwMinTds: Number.isFinite(gwMin) ? Math.round(gwMin) : null
      }
    };
  }

  function getFarms() {
    ensureLoaded();
    if (!farmsData) return [];
    return farmsData.farms.map(farm => ({
      ...farm,
      plots: farm.plots.map(p => ({
        ...p,
        prediction: inferFeatures(p.features)
      }))
    }));
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const toRad = d => (d * Math.PI) / 180;
    const toDeg = r => (r * 180) / Math.PI;
    const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
    const x =
      Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
      Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  function scanCoordinate(lat, lon) {
    ensureLoaded();
    const grid = farmsData ? farmsData.spatialGrid : [];
    if (!grid.length) return null;
    let best = grid[0];
    let bestDist = haversineMeters(lat, lon, best.lat, best.lon);
    for (let i = 1; i < grid.length; i++) {
      const d = haversineMeters(lat, lon, grid[i].lat, grid[i].lon);
      if (d < bestDist) {
        bestDist = d;
        best = grid[i];
      }
    }
    return {
      queryLat: Number(lat.toFixed(5)),
      queryLon: Number(lon.toFixed(5)),
      nearestSampleDistKm: Number((bestDist / 1000).toFixed(2)),
      sampleLat: best.lat,
      sampleLon: best.lon,
      ndvi: best.ndvi,
      sceneDate: best.sceneDate,
      prediction: inferFeatures(best.features)
    };
  }

  window.WahaModel = {
    getFarms,
    inferFeatures,
    scanCoordinate,
    haversineMeters,
    bearingDeg
  };
})();
