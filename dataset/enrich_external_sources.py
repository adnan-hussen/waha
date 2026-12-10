"""Enrich Al Dhafra dataset with Copernicus DEM 30m, Landsat 8/9 LST, and ISRIC SoilGrids 2.0."""

from __future__ import annotations

import concurrent.futures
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
IN_CSV = DATASET_DIR / "al_dhafra_multisensor_salinity.csv"
OUT_CSV = DATASET_DIR / "al_dhafra_multisensor_plus_external.csv"

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
ENV_OPTS = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff,.vrt",
    "GDAL_HTTP_MULTIPLEX": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
}


def add_copernicus_dem(df: pd.DataFrame) -> pd.DataFrame:
    """Extract 30m elevation, 300m topographic position index (TPI), and local relief."""
    resp = requests.post(
        STAC_URL,
        json={"collections": ["cop-dem-glo-30"], "bbox": [51.5, 22.6, 54.6, 24.5], "limit": 30},
        timeout=30,
    )
    resp.raise_for_status()
    items = resp.json().get("features", [])

    elev = np.full(len(df), np.nan, dtype=np.float64)
    tpi300 = np.full(len(df), np.nan, dtype=np.float64)
    relief300 = np.full(len(df), np.nan, dtype=np.float64)

    pts_wgs = gpd.GeoSeries(gpd.points_from_xy(df["lon"], df["lat"]), crs="EPSG:4326")
    # ~300m offset in degrees at 23.5N (~0.0028 deg)
    d = 0.0028

    for it in items:
        missing = np.where(np.isnan(elev))[0]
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
        coords_c = list(zip(lons, lats))
        coords_n = list(zip(lons, lats + d))
        coords_s = list(zip(lons, lats - d))
        coords_e = list(zip(lons + d, lats))
        coords_w = list(zip(lons - d, lats))

        with rasterio.Env(**ENV_OPTS):
            with rasterio.open(signed["assets"]["data"]["href"]) as src:
                vc = np.array([v[0] for v in src.sample(coords_c)], dtype=np.float64)
                vn = np.array([v[0] for v in src.sample(coords_n)], dtype=np.float64)
                vs = np.array([v[0] for v in src.sample(coords_s)], dtype=np.float64)
                ve = np.array([v[0] for v in src.sample(coords_e)], dtype=np.float64)
                vw = np.array([v[0] for v in src.sample(coords_w)], dtype=np.float64)

        stack = np.vstack([vc, vn, vs, ve, vw])
        good = np.all(np.isfinite(stack) & (stack > -50) & (stack < 1000), axis=0)
        if good.sum() > 0:
            elev[cand[good]] = vc[good]
            neigh_mean = (vn[good] + vs[good] + ve[good] + vw[good]) / 4.0
            tpi300[cand[good]] = vc[good] - neigh_mean
            relief300[cand[good]] = np.ptp(stack[:, good], axis=0)
            print(f"DEM {it['id']}: filled {good.sum()} pts", flush=True)

    out = df.copy()
    out["dem_elev_m"] = np.round(elev, 2)
    out["dem_tpi_300m"] = np.round(tpi300, 3)
    out["dem_relief_300m"] = np.round(relief300, 3)
    return out


def _sample_landsat_lst(df: pd.DataFrame, date_range: str, col_name: str) -> np.ndarray:
    resp = requests.post(
        STAC_URL,
        json={
            "collections": ["landsat-c2-l2"],
            "bbox": [51.5, 22.6, 54.6, 24.5],
            "datetime": date_range,
            "query": {"eo:cloud_cover": {"lt": 5}},
            "limit": 100,
        },
        timeout=30,
    )
    resp.raise_for_status()
    items = sorted(
        resp.json().get("features", []),
        key=lambda x: x["properties"].get("eo:cloud_cover", 99.0),
    )

    lst_c = np.full(len(df), np.nan, dtype=np.float64)
    pts_wgs = gpd.GeoSeries(gpd.points_from_xy(df["lon"], df["lat"]), crs="EPSG:4326")

    for it in items:
        missing = np.where(np.isnan(lst_c))[0]
        if len(missing) == 0:
            break
        poly = shape(it["geometry"])
        sub = pts_wgs.iloc[missing]
        in_poly = sub.apply(lambda p: poly.contains(p)).to_numpy()
        cand = missing[in_poly]
        if len(cand) == 0:
            continue

        signed = planetary_computer.sign(it)
        try:
            with rasterio.Env(**ENV_OPTS):
                with rasterio.open(signed["assets"]["lwir11"]["href"]) as src:
                    pts_proj = sub.iloc[in_poly].to_crs(src.crs)
                    coords = [(g.x, g.y) for g in pts_proj]
                    dn = np.array([v[0] for v in src.sample(coords)], dtype=np.float64)
        except Exception as exc:
            print(f"WARN Landsat {it['id']}: {exc}", flush=True)
            continue

        temp_c = dn * 0.00341802 + 149.0 - 273.15
        good = (dn > 0) & np.isfinite(temp_c) & (temp_c > 5.0) & (temp_c < 75.0)
        if good.sum() > 0:
            lst_c[cand[good]] = temp_c[good]
            print(f"{col_name} {it['id'][:25]}: filled {good.sum()} pts (rem {np.isnan(lst_c).sum()})", flush=True)

    return np.round(lst_c, 2)


def _sample_soilgrids_prop(prop: str, rel_vrt: str, lons: np.ndarray, lats: np.ndarray) -> tuple[str, np.ndarray]:
    url = f"/vsicurl/https://files.isric.org/soilgrids/latest/data/{rel_vrt}"
    with rasterio.Env(**ENV_OPTS):
        with rasterio.open(url) as src:
            xs, ys = rio_transform("EPSG:4326", src.crs, lons.tolist(), lats.tolist())
            vals = np.array([v[0] for v in src.sample(list(zip(xs, ys)))], dtype=np.float64)
            nodata = src.nodata if src.nodata is not None else -32768.0
    out = np.where((vals == nodata) | (~np.isfinite(vals)) | (vals < 0), np.nan, vals)
    print(f"SoilGrids {prop}: valid {np.isfinite(out).sum()}/{len(out)}", flush=True)
    return prop, out


def add_soilgrids(df: pd.DataFrame) -> pd.DataFrame:
    """Sample ISRIC SoilGrids 2.0 (250m) global topsoil texture & chemistry."""
    props = {
        "sg_sand_0_5": "sand/sand_0-5cm_mean.vrt",
        "sg_clay_0_5": "clay/clay_0-5cm_mean.vrt",
        "sg_silt_0_5": "silt/silt_0-5cm_mean.vrt",
        "sg_ph_0_5": "phh2o/phh2o_0-5cm_mean.vrt",
        "sg_cec_0_5": "cec/cec_0-5cm_mean.vrt",
        "sg_soc_0_5": "soc/soc_0-5cm_mean.vrt",
    }
    lons = df["lon"].to_numpy()
    lats = df["lat"].to_numpy()
    out = df.copy()
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [pool.submit(_sample_soilgrids_prop, k, v, lons, lats) for k, v in props.items()]
        for fut in concurrent.futures.as_completed(futs):
            k, arr = fut.result()
            out[k] = arr
    return out


def main() -> None:
    df = pd.read_csv(IN_CSV)
    print(f"Loaded {len(df)} rows from {IN_CSV}", flush=True)

    df = add_copernicus_dem(df)
    df["lst_win_c"] = _sample_landsat_lst(df, "2025-02-01T00:00:00Z/2025-03-31T00:00:00Z", "lst_win_c")
    df["lst_sum_c"] = _sample_landsat_lst(df, "2025-07-01T00:00:00Z/2025-08-31T00:00:00Z", "lst_sum_c")
    df["lst_delta_c"] = np.round(df["lst_sum_c"] - df["lst_win_c"], 2)
    df = add_soilgrids(df)

    df.to_csv(OUT_CSV, index=False)
    print(f"\nSaved {df.shape} to {OUT_CSV}", flush=True)
    check_cols = ["dem_elev_m", "dem_tpi_300m", "lst_win_c", "lst_sum_c", "sg_sand_0_5", "sg_clay_0_5", "sg_cec_0_5"]
    print("Non-null counts:\n", df[check_cols].notna().sum())


if __name__ == "__main__":
    main()
