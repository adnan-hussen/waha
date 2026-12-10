"""Add ALOS PALSAR-2 L-band SAR, MODIS Day/Night LST, and multi-scale DEM TPI."""

from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import planetary_computer
import rasterio
import requests
from rasterio.warp import transform as rio_transform
from shapely.geometry import shape

DATASET_DIR = Path(__file__).resolve().parent
IN_CSV = DATASET_DIR / "al_dhafra_multisensor_plus_external.csv"
OUT_CSV = DATASET_DIR / "al_dhafra_full_features.csv"

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
ENV_OPTS = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff,.vrt,.hdf",
    "GDAL_HTTP_MULTIPLEX": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
}


def add_alos_palsar(df: pd.DataFrame) -> pd.DataFrame:
    """Extract 25m ALOS PALSAR-2 L-band HH/HV backscatter (2021 mosaic)."""
    resp = requests.post(
        STAC_URL,
        json={"collections": ["alos-palsar-mosaic"], "bbox": [51.5, 22.6, 54.6, 24.5], "limit": 60},
        timeout=30,
    )
    resp.raise_for_status()
    items = [f for f in resp.json().get("features", []) if f["properties"].get("datetime", "").startswith("2021")]

    hh = np.full(len(df), np.nan, dtype=np.float64)
    hv = np.full(len(df), np.nan, dtype=np.float64)
    pts_wgs = gpd.GeoSeries(gpd.points_from_xy(df["lon"], df["lat"]), crs="EPSG:4326")

    for it in items:
        missing = np.where(np.isnan(hh))[0]
        if len(missing) == 0:
            break
        poly = shape(it["geometry"])
        sub = pts_wgs.iloc[missing]
        in_poly = sub.apply(lambda p: poly.contains(p)).to_numpy()
        cand = missing[in_poly]
        if len(cand) == 0:
            continue

        signed = planetary_computer.sign(it)
        coords = list(zip(df["lon"].to_numpy()[cand], df["lat"].to_numpy()[cand]))
        try:
            with rasterio.Env(**ENV_OPTS):
                with rasterio.open(signed["assets"]["HH"]["href"]) as src_hh:
                    v_hh = np.array([v[0] for v in src_hh.sample(coords)], dtype=np.float64)
                with rasterio.open(signed["assets"]["HV"]["href"]) as src_hv:
                    v_hv = np.array([v[0] for v in src_hv.sample(coords)], dtype=np.float64)
        except Exception as exc:
            print(f"WARN PALSAR {it['id']}: {exc}", flush=True)
            continue

        good = (v_hh > 0) & (v_hv > 0)
        if good.sum() > 0:
            hh[cand[good]] = v_hh[good]
            hv[cand[good]] = v_hv[good]
            print(f"PALSAR {it['id']}: filled {good.sum()} pts", flush=True)

    out = df.copy()
    # Standard JAXA PALSAR DN -> gamma0 dB: 10*log10(DN^2) - 83.0
    out["palsar_hh_db"] = np.where(hh > 0, 20.0 * np.log10(np.maximum(hh, 1.0)) - 83.0, np.nan)
    out["palsar_hv_db"] = np.where(hv > 0, 20.0 * np.log10(np.maximum(hv, 1.0)) - 83.0, np.nan)
    out["palsar_hv_hh_db"] = out["palsar_hv_db"] - out["palsar_hh_db"]
    return out


def add_modis_diurnal_lst(df: pd.DataFrame) -> pd.DataFrame:
    """Extract MODIS Aqua/Terra 1km Day & Night LST COGs for thermal inertia."""
    resp = requests.post(
        STAC_URL,
        json={
            "collections": ["modis-11A2-061"],
            "bbox": [51.5, 22.6, 54.6, 24.5],
            "datetime": "2025-03-01T00:00:00Z/2025-03-31T00:00:00Z",
            "limit": 20,
        },
        timeout=30,
    )
    resp.raise_for_status()
    items = [f for f in resp.json().get("features", []) if f["id"].startswith("MYD11A2")]
    if not items:
        items = resp.json().get("features", [])

    lst_day = np.full(len(df), np.nan, dtype=np.float64)
    lst_night = np.full(len(df), np.nan, dtype=np.float64)
    lons = df["lon"].to_numpy()
    lats = df["lat"].to_numpy()

    for it in items:
        missing = np.where(np.isnan(lst_day) | np.isnan(lst_night))[0]
        if len(missing) == 0:
            break
        signed = planetary_computer.sign(it)
        try:
            with rasterio.Env(**ENV_OPTS):
                with rasterio.open(signed["assets"]["LST_Day_1km"]["href"]) as src_d:
                    xs, ys = rio_transform("EPSG:4326", src_d.crs, lons[missing].tolist(), lats[missing].tolist())
                    coords = list(zip(xs, ys))
                    vd = np.array([v[0] for v in src_d.sample(coords)], dtype=np.float64)
                with rasterio.open(signed["assets"]["LST_Night_1km"]["href"]) as src_n:
                    vn = np.array([v[0] for v in src_n.sample(coords)], dtype=np.float64)
        except Exception as exc:
            print(f"WARN MODIS {it['id']}: {exc}", flush=True)
            continue

        # MODIS LST scale = 0.02 K
        td = vd * 0.02 - 273.15
        tn = vn * 0.02 - 273.15
        good_d = (vd > 0) & (td > 0) & (td < 75) & np.isnan(lst_day[missing])
        good_n = (vn > 0) & (tn > -10) & (tn < 60) & np.isnan(lst_night[missing])
        if good_d.sum() > 0:
            lst_day[missing[good_d]] = td[good_d]
        if good_n.sum() > 0:
            lst_night[missing[good_n]] = tn[good_n]
        print(f"MODIS {it['id'][:25]}: day={good_d.sum()}, night={good_n.sum()}", flush=True)

    out = df.copy()
    out["modis_lst_day_c"] = np.round(lst_day, 2)
    out["modis_lst_night_c"] = np.round(lst_night, 2)
    out["modis_diurnal_c"] = np.round(lst_day - lst_night, 2)
    return out


def add_multiscale_dem(df: pd.DataFrame) -> pd.DataFrame:
    """Add 1.5km & 4km neighborhood DEM TPI and minimum basin elevation."""
    resp = requests.post(
        STAC_URL,
        json={"collections": ["cop-dem-glo-30"], "bbox": [51.5, 22.6, 54.6, 24.5], "limit": 30},
        timeout=30,
    )
    resp.raise_for_status()
    items = resp.json().get("features", [])

    tpi_1500 = np.full(len(df), np.nan, dtype=np.float64)
    min_1500 = np.full(len(df), np.nan, dtype=np.float64)
    tpi_4000 = np.full(len(df), np.nan, dtype=np.float64)
    pts_wgs = gpd.GeoSeries(gpd.points_from_xy(df["lon"], df["lat"]), crs="EPSG:4326")

    d1 = 0.014  # ~1.5 km
    d2 = 0.036  # ~4.0 km
    offsets_1 = [(0, d1), (0, -d1), (d1, 0), (-d1, 0), (d1*0.7, d1*0.7), (-d1*0.7, -d1*0.7), (d1*0.7, -d1*0.7), (-d1*0.7, d1*0.7)]
    offsets_2 = [(0, d2), (0, -d2), (d2, 0), (-d2, 0)]

    for it in items:
        missing = np.where(np.isnan(tpi_1500))[0]
        if len(missing) == 0:
            break
        poly = shape(it["geometry"])
        sub = pts_wgs.iloc[missing]
        in_poly = sub.apply(lambda p: poly.contains(p)).to_numpy()
        cand = missing[in_poly]
        if len(cand) == 0:
            continue

        signed = planetary_computer.sign(it)
        lons = df["lon"].to_numpy()[cand]
        lats = df["lat"].to_numpy()[cand]
        elev_c = df["dem_elev_m"].to_numpy()[cand]

        with rasterio.Env(**ENV_OPTS):
            with rasterio.open(signed["assets"]["data"]["href"]) as src:
                s1 = np.vstack([
                    np.array([v[0] for v in src.sample(list(zip(lons + dx, lats + dy)))], dtype=np.float64)
                    for dx, dy in offsets_1
                ])
                s2 = np.vstack([
                    np.array([v[0] for v in src.sample(list(zip(lons + dx, lats + dy)))], dtype=np.float64)
                    for dx, dy in offsets_2
                ])

        good1 = np.all(np.isfinite(s1) & (s1 > -50) & (s1 < 1000), axis=0) & np.isfinite(elev_c)
        if good1.sum() > 0:
            tpi_1500[cand[good1]] = elev_c[good1] - s1[:, good1].mean(axis=0)
            min_1500[cand[good1]] = elev_c[good1] - s1[:, good1].min(axis=0)
        good2 = np.all(np.isfinite(s2) & (s2 > -50) & (s2 < 1000), axis=0) & np.isfinite(elev_c)
        if good2.sum() > 0:
            tpi_4000[cand[good2]] = elev_c[good2] - s2[:, good2].mean(axis=0)

    out = df.copy()
    out["dem_tpi_1500m"] = np.round(tpi_1500, 3)
    out["dem_above_min_1500m"] = np.round(min_1500, 3)
    out["dem_tpi_4000m"] = np.round(tpi_4000, 3)
    return out


def main() -> None:
    df = pd.read_csv(IN_CSV)
    print(f"Loaded {len(df)} rows from {IN_CSV}", flush=True)

    df = add_alos_palsar(df)
    df = add_modis_diurnal_lst(df)
    df = add_multiscale_dem(df)

    df.to_csv(OUT_CSV, index=False)
    print(f"\nSaved {df.shape} to {OUT_CSV}", flush=True)
    cols = ["palsar_hh_db", "palsar_hv_db", "modis_lst_day_c", "modis_diurnal_c", "dem_tpi_1500m", "dem_tpi_4000m"]
    print("Non-null counts:\n", df[cols].notna().sum())


if __name__ == "__main__":
    main()
