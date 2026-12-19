(function () {
  let modelData = null;
  let farmsData = null;
  let polygonsData = null;
  let spatialCache = null;
  let polyPredCache = null;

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

  function deriveDrivers(tier, x) {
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
      drivers,
      snapshot: {
        si2: Number.isFinite(si2) ? Number(si2.toFixed(3)) : null,
        bi: Number.isFinite(bi) ? Number(bi.toFixed(3)) : null,
        elevM: Number.isFinite(elev) ? Math.round(elev) : null,
        lstWinC: Number.isFinite(lst) ? Number(lst.toFixed(1)) : null,
        gwMinTds: Number.isFinite(gwMin) ? Math.round(gwMin) : null
      }
    };
  }

  function inferFeatures(features,tierOnly=false) {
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

    const x = features.map(v => (v === null || v === undefined ? NaN : Number(v)));

    const nClasses = modelData.classifier.nClasses;
    const logits = new Array(nClasses).fill(modelData.classifier.baseMargin);
    const clfTrees = modelData.classifier.trees;
    for (let i = 0; i < clfTrees.length; i++) {
      logits[i % nClasses] += evalTree(clfTrees[i], x);
    }
    if(tierOnly) return {tier:logits.indexOf(Math.max(...logits))};
    const maxLogit = Math.max(...logits);
    const exps = logits.map(l => Math.exp(l - maxLogit));
    const sumExp = exps.reduce((a, b) => a + b, 0);
    const probs = exps.map(e => e / sumExp);

    let tier = 0;
    if (probs[1] > probs[tier]) tier = 1;
    if (probs[2] > probs[tier]) tier = 2;

    let regSum = modelData.regressor.baseMargin;
    const regTrees = modelData.regressor.trees;
    for (let i = 0; i < regTrees.length; i++) {
      regSum += evalTree(regTrees[i], x);
    }
    const eceDsm = Math.max(0.2, Math.min(60.0, Math.expm1(regSum)));

    const { drivers, snapshot } = deriveDrivers(tier, x);

    return {
      tier,
      tierKey: modelData.classes[tier],
      probs: probs.map(p => Number(p.toFixed(3))),
      confidence: Number(probs[tier].toFixed(3)),
      eceDsm: Number(eceDsm.toFixed(1)),
      drivers,
      cvMetrics: modelData.cvMetrics,
      snapshot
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

  function getSpatialGrid() {
    ensureLoaded();
    if (spatialCache) return spatialCache;
    if (!farmsData || !farmsData.spatialGrid) return [];
    const dates = farmsData.sceneDates || [];
    spatialCache = farmsData.spatialGrid.map(pt => {
      const features = pt.x || pt.features;
      return {
        lon: pt.lon,
        lat: pt.lat,
        pid: pt.pid,
        isFarmland: pt.fm === 1,
        ndvi: pt.ndvi,
        ndwi: pt.ndwi,
        sceneDate: pt.d !== undefined ? (dates[pt.d] || '') : (pt.sceneDate || ''),
        features,
        prediction: inferFeatures(features)
      };
    });
    return spatialCache;
  }

  function buildPolygonPredictionMap() {
    if (polyPredCache) return polyPredCache;
    const grid = getSpatialGrid();
    const byPid = {};
    for (let i = 0; i < grid.length; i++) {
      const pt = grid[i];
      if (!byPid[pt.pid]) byPid[pt.pid] = [];
      byPid[pt.pid].push(pt);
    }
    const out = {};
    const pids = Object.keys(byPid);
    for (let i = 0; i < pids.length; i++) {
      const pid = pids[i];
      const allPts = byPid[pid];
      const fmPts = allPts.filter(p => p.isFarmland);
      const pts = fmPts.length ? fmPts : allPts;

      const avgProbs = [0, 0, 0];
      let sumEce = 0;
      const driverCounts = {};
      for (let j = 0; j < pts.length; j++) {
        const pr = pts[j].prediction;
        avgProbs[0] += pr.probs[0];
        avgProbs[1] += pr.probs[1];
        avgProbs[2] += pr.probs[2];
        sumEce += pr.eceDsm;
        for (let k = 0; k < pr.drivers.length; k++) {
          const d = pr.drivers[k];
          driverCounts[d] = (driverCounts[d] || 0) + 1;
        }
      }
      const n = pts.length;
      avgProbs[0] /= n;
      avgProbs[1] /= n;
      avgProbs[2] /= n;
      let tier = 0;
      if (avgProbs[1] > avgProbs[tier]) tier = 1;
      if (avgProbs[2] > avgProbs[tier]) tier = 2;
      const sortedDrivers = Object.entries(driverCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 2)
        .map(e => e[0]);

      out[pid] = {
        tier,
        tierKey: modelData.classes[tier],
        probs: avgProbs.map(p => Number(p.toFixed(3))),
        confidence: Number(avgProbs[tier].toFixed(3)),
        eceDsm: Number((sumEce / n).toFixed(1)),
        drivers: sortedDrivers.length ? sortedDrivers : ['healthyCover'],
        sampleCount: n,
        farmlandSamples: fmPts.length,
        centroidLat: Number((pts.reduce((s, p) => s + p.lat, 0) / n).toFixed(5)),
        centroidLon: Number((pts.reduce((s, p) => s + p.lon, 0) / n).toFixed(5)),
        sceneDate: pts[0].sceneDate
      };
    }
    polyPredCache = out;
    return out;
  }

  function getPolygonsGeoJson() {
    if (!polygonsData) polygonsData = loadJsonAsset('al_dhafra_polygons.json');
    ensureLoaded();
    if (!polygonsData || !polygonsData.features) return null;
    const predMap = buildPolygonPredictionMap();
    return {
      type: 'FeatureCollection',
      features: polygonsData.features.map(f => ({
        ...f,
        properties: {
          ...f.properties,
          prediction: predMap[String(f.properties.id)] || null
        }
      }))
    };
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

  function nearbySamples({lat,lon,radius}) {
    const grid=getSpatialGrid();
    const distances=grid.map(p=>haversineMeters(lat,lon,p.lat,p.lon));
    const fifth=distances.slice().sort((a,b)=>a-b)[4] ?? Infinity;
    return grid.filter((_,i)=>distances[i]<=fifth+2*radius+10);
  }

  function predictAtCoordinate(lat, lon, grid=getSpatialGrid(), baselineOnly=false) {
    if (!grid.length) return null;

    const kNearest = [];
    for (let i = 0; i < grid.length; i++) {
      const pt = grid[i];
      const d = haversineMeters(lat, lon, pt.lat, pt.lon);
      if (kNearest.length < 5) {
        kNearest.push({ pt, d });
        kNearest.sort((a, b) => a.d - b.d);
      } else if (d < kNearest[4].d) {
        kNearest[4] = { pt, d };
        kNearest.sort((a, b) => a.d - b.d);
      }
    }

    const best = kNearest[0];
    const outsideRegion = best.d > 30000;

    if (best.d <= 120 || outsideRegion) {
      return {
        queryLat: Number(lat.toFixed(5)),
        queryLon: Number(lon.toFixed(5)),
        nearestSampleDistKm: Number((best.d / 1000).toFixed(2)),
        sampleLat: best.pt.lat,
        sampleLon: best.pt.lon,
        isFarmland: best.pt.isFarmland,
        ndvi: best.pt.ndvi,
        ndwi: best.pt.ndwi,
        sceneDate: best.pt.sceneDate,
        outsideRegion,
        method: best.d <= 120 ? 'direct' : 'nearest',
        sampleCountUsed: 1,
        features: best.pt.features,
        prediction: best.pt.prediction
      };
    }

    const neighbors = kNearest.filter(n => n.d <= 25000);
    const useSet = neighbors.length ? neighbors : [best];
    const nFeatures = useSet[0].pt.features.length;
    const interpFeatures = new Array(nFeatures);
    for (let fIdx = 0; fIdx < nFeatures; fIdx++) {
      let wSum = 0;
      let vSum = 0;
      for (let j = 0; j < useSet.length; j++) {
        const val = useSet[j].pt.features[fIdx];
        if (val !== null && val !== undefined && Number.isFinite(Number(val))) {
          const distKm = Math.max(0.05, useSet[j].d / 1000);
          const w = 1 / (distKm * distKm);
          wSum += w;
          vSum += w * Number(val);
        }
      }
      interpFeatures[fIdx] = wSum > 0 ? vSum / wSum : null;
    }

    let wNdvi = 0, sNdvi = 0;
    for (let j = 0; j < useSet.length; j++) {
      const distKm = Math.max(0.05, useSet[j].d / 1000);
      const w = 1 / (distKm * distKm);
      wNdvi += w;
      sNdvi += w * useSet[j].pt.ndvi;
    }

    return {
      queryLat: Number(lat.toFixed(5)),
      queryLon: Number(lon.toFixed(5)),
      nearestSampleDistKm: Number((best.d / 1000).toFixed(2)),
      sampleLat: best.pt.lat,
      sampleLon: best.pt.lon,
      isFarmland: useSet.some(n => n.pt.isFarmland),
      ndvi: Number((sNdvi / wNdvi).toFixed(3)),
      ndwi: best.pt.ndwi,
      sceneDate: best.pt.sceneDate,
      outsideRegion: false,
      method: 'idw',
      sampleCountUsed: useSet.length,
      features: interpFeatures,
      prediction: baselineOnly?null:inferFeatures(interpFeatures)
    };
  }

  function predictObservation(plot, sample,tierOnly=false) {
    if (!ensureLoaded() || plot.outsideRegion || !sample || ![4,5].includes(sample.scl)) return null;
    const {B03, B04, B08, B11, B12} = sample.bands || {};
    if (![B03,B04,B08,B11,B12].every(v => Number.isFinite(v) && v > 0 && v <= 1.2)) return null;
    if (!Number.isFinite(sample.captured) || sample.captured > Date.now() ||
        sample.captured < Date.parse(plot.sceneDate + 'T00:00:00Z')) return null;
    const eps = 1e-6;
    const optical = {
      B03, B08,
      SI2: Math.sqrt(B03 * B04),
      SI3: Math.sqrt(B03 ** 2 + B04 ** 2 + B08 ** 2),
      BI: Math.sqrt((B04 ** 2 + B03 ** 2) / 2),
      SI_SWIR: B11 * B12 / (B11 + B12 + eps)
    };
    const features = plot.features.slice();
    if (features.length !== modelData.features.length) return null;
    for (const [name, value] of Object.entries(optical)) {
      const index = modelData.features.indexOf(name);
      if (index < 0) return null;
      features[index] = Number(value.toFixed(6));
    }
    const prediction = inferFeatures(features,tierOnly);
    if(tierOnly) return {prediction};
    prediction.drivers = prediction.drivers.filter(k => k !== 'warmDry');
    if (!prediction.drivers.length) prediction.drivers.push(prediction.tier ? 'moistureStress' : 'healthyCover');
    return {
      features, prediction,
      sceneDate: new Date(sample.captured).toISOString().slice(0,10),
      scene: sample.scene,
      ndvi: (B08 - B04) / (B08 + B04 + eps),
      ndwi: (B03 - B08) / (B03 + B08 + eps),
      landType: sample.scl === 4 ? 'vegetation' : 'bare_soil'
    };
  }

  window.WahaModel = {
    predictObservation,
    getFarms,
    getSpatialGrid,
    getPolygonsGeoJson,
    inferFeatures,
    nearbySamples,
    predictAtCoordinate,
    scanCoordinate: predictAtCoordinate,
    haversineMeters,
    bearingDeg
  };
})();
