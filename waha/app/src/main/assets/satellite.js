window.Satellite = (() => {
  const native = window.WahaNative;
  const pending = new Set();
  const key = p => [p.lon ?? p.queryLon, p.lat ?? p.queryLat].map(n => n.toFixed(5)).join(',');
  const supported = p => !p.outsideRegion && (p.lat ?? p.queryLat) >= 22.6 && (p.lat ?? p.queryLat) <= 24.5 &&
    (p.lon ?? p.queryLon) >= 51.5 && (p.lon ?? p.queryLon) <= 54.6;
  const busy = p => pending.has(key(p));

  function apply(p, data) {
    if (!data?.attempted) return false;
    if ((p.sync?.attempted || 0) <= data.attempted) {
      p.sync = {status:data.status, attempted:data.attempted, checked:data.checked};
    }
    if (!data.current || data.current.captured < (p.captured || 0)) return false;
    const changed = p.scene !== data.current.scene;
    if (changed) {
      const updated = WahaModel.predictObservation(p, data.current);
      if (!updated) return false;
      p.referenceDate ??= p.sceneDate;
      p.previous = p.captured ? {date:p.sceneDate, tier:p.prediction.tierKey, captured:p.captured} : null;
      Object.assign(p, updated, {captured:data.current.captured});
    }
    if (data.previous?.captured > (p.previous?.captured || 0) && data.previous.captured < p.captured) {
      const prior = WahaModel.predictObservation({...p,sceneDate:p.referenceDate}, data.previous);
      if (prior) p.previous = {date:prior.sceneDate, tier:prior.prediction.tierKey, captured:data.previous.captured};
    }
    return changed;
  }

  function hydrate(p) {
    if (!supported(p) || !native?.cachedSatellite) return false;
    return apply(p, JSON.parse(native.cachedSatellite(key(p))));
  }

  function request(p, force=false) {
    if (!native?.refreshSatellite || !supported(p) || busy(p)) return;
    const age = Date.now() - (p.sync?.attempted || 0);
    const interval = p.sync?.status === 'error' ? 300000 : 3600000;
    if (!force && age >= 0 && age < interval) return;
    pending.add(key(p));
    native.refreshSatellite(key(p), force);
  }

  function monitor(plots) {
    if (!native?.monitorFarm) return;
    native.monitorFarm(JSON.stringify(plots.map(key)));
    for (const p of plots) {
      hydrate(p);
      request(p);
    }
  }

  function receive(id, raw, points) {
    pending.delete(id);
    const data = JSON.parse(raw);
    const changes = new Map();
    for (const p of new Set(points)) {
      if (p && key(p) === id) changes.set(p, apply(p,data));
    }
    return changes;
  }
  return {key, monitor, request, hydrate, receive, busy, supported};
})();
