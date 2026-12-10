"""Enrich Al Dhafra salinity dataset with Summer Sentinel-2, Sentinel-1 SAR, and ADSDI GIS layers."""

from __future__ import annotations

import concurrent.futures
import json
import subprocess
import sys
import urllib.parse
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import planetary_computer
import rasterio
import requests
from shapely.geometry import shape

DATASET_DIR = Path(__file__).resolve().parent
IN_CSV = DATASET_DIR / "al_dhafra_combined_sentinel2.csv"
OUT_CSV = DATASET_DIR / "al_dhafra_multisensor_salinity.csv"

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
SUMMER_BANDS = ["B04", "B08", "B11", "B12", "SCL"]

ENV_OPTS = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff",
    "GDAL_HTTP_MULTIPLEX": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
}


def _sample_s2_band(band: str, href: str, coords: list[tuple[float, float]], boa_offset: float) -> tuple[str, np.ndarray]:
    with rasterio.Env(**ENV_OPTS):
        with rasterio.open(href) as src:
            sampled = np.array([v[0] for v in src.sample(coords)], dtype=np.float64)
    if band == "SCL":
        return band, sampled.astype(np.int32)
    valid = sampled > 0
    refl = np.full_like(sampled, np.nan, dtype=np.float64)
    refl[valid] = (sampled[valid] + boa_offset) / 10000.0
    return band, refl


def add_summer_sentinel2(df: pd.DataFrame) -> pd.DataFrame:
    """Sample clear July-August 2025 Sentinel-2 L2A bands & compute seasonal deltas."""
    resp = requests.post(
        STAC_URL,
        json={
            "collections": ["sentinel-2-l2a"],
            "bbox": [51.5, 22.6, 54.6, 24.5],
            "datetime": "2025-07-01T00:00:00Z/2025-08-31T00:00:00Z",
            "query": {"eo:cloud_cover": {"lt": 3}},
            "limit": 100,
        },
        timeout=30,
    )
    resp.raise_for_status()
    tiles: dict[str, dict] = {}
    for item in resp.json().get("features", []):
        tile = item["properties"].get("s2:mgrs_tile")
        cc = item["properties"].get("eo:cloud_cover", 99.0)
        if tile and (tile not in tiles or cc < tiles[tile]["properties"].get("eo:cloud_cover", 99.0)):
            tiles[tile] = item

    out = df.copy()
    for b in ["B04_sum", "B08_sum", "B11_sum", "B12_sum"]:
        out[b] = np.nan
    out["SCL_sum"] = -1

    for tile_name, group in out.groupby("mgrs_tile"):
        if tile_name not in tiles:
            print(f"WARN: no summer tile for {tile_name}", flush=True)
            continue
        item = planetary_computer.sign(tiles[tile_name])
        baseline = float(item["properties"].get("s2:processing_baseline", "04.00"))
        boa_offset = -1000.0 if baseline >= 4.0 else 0.0

        gdf_pts = gpd.GeoDataFrame(
            group[["lon", "lat"]],
            geometry=gpd.points_from_xy(group["lon"], group["lat"]),
            crs="EPSG:4326",
        )
        with rasterio.Env(**ENV_OPTS):
            with rasterio.open(item["assets"]["B04"]["href"]) as ref_src:
                tile_crs = ref_src.crs
        pts_utm = gdf_pts.to_crs(tile_crs)
        coords = [(g.x, g.y) for g in pts_utm.geometry]

        band_arrays: dict[str, np.ndarray] = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            futs = [
                pool.submit(_sample_s2_band, b, item["assets"][b]["href"], coords, boa_offset)
                for b in SUMMER_BANDS
            ]
            for fut in concurrent.futures.as_completed(futs):
                b, arr = fut.result()
                band_arrays[b] = arr

        idx = group.index
        for b in ["B04", "B08", "B11", "B12"]:
            out.loc[idx, f"{b}_sum"] = band_arrays[b]
        out.loc[idx, "SCL_sum"] = band_arrays["SCL"]
        print(f"Summer S2 extracted {len(idx)} pts for tile {tile_name}", flush=True)

    # Mask bad/cloudy summer pixels to NaN so XGBoost handles them cleanly
    bad_sum = ~out["SCL_sum"].isin([4, 5])
    for b in ["B04_sum", "B08_sum", "B11_sum", "B12_sum"]:
        out.loc[bad_sum | (out[b] <= 0), b] = np.nan

    eps = 1e-6
    out["NDVI_sum"] = (out["B08_sum"] - out["B04_sum"]) / (out["B08_sum"] + out["B04_sum"] + eps)
    out["NDSI_SWIR_sum"] = (out["B11_sum"] - out["B12_sum"]) / (out["B11_sum"] + out["B12_sum"] + eps)
    out["BI_sum"] = np.sqrt((out["B04_sum"] ** 2 + out["B08_sum"] ** 2) / 2.0)

    # Seasonal deltas (Winter/March minus Summer/July-Aug)
    out["dNDVI"] = out["NDVI"] - out["NDVI_sum"]
    out["dB04"] = out["B04"] - out["B04_sum"]
    out["dB08"] = out["B08"] - out["B08_sum"]
    out["dB11"] = out["B11"] - out["B11_sum"]
    out["dB12"] = out["B12"] - out["B12_sum"]
    out["dNDSI_SWIR"] = out["NDSI_SWIR"] - out["NDSI_SWIR_sum"]
    return out


def add_sentinel1_sar(df: pd.DataFrame) -> pd.DataFrame:
    """Sample Sentinel-1 RTC VV & VH backscatter (March 2025, ascending priority)."""
    resp = requests.post(
        STAC_URL,
        json={
            "collections": ["sentinel-1-rtc"],
            "bbox": [51.5, 22.6, 54.6, 24.5],
            "datetime": "2025-02-15T00:00:00Z/2025-03-31T00:00:00Z",
            "limit": 150,
        },
        timeout=30,
    )
    resp.raise_for_status()
    items = resp.json().get("features", [])
    # Prioritize ascending (consistent viewing geometry) then descending, newest first
    items.sort(
        key=lambda it: (
            0 if it["properties"].get("sat:orbit_state") == "ascending" else 1,
            it["properties"].get("datetime", ""),
        ),
    )
    # Sort descending by date within orbit preference
    asc = sorted(
        [i for i in items if i["properties"].get("sat:orbit_state") == "ascending"],
        key=lambda x: x["properties"].get("datetime", ""),
        reverse=True,
    )
    desc = sorted(
        [i for i in items if i["properties"].get("sat:orbit_state") != "ascending"],
        key=lambda x: x["properties"].get("datetime", ""),
        reverse=True,
    )
    ordered_items = asc + desc

    out = df.copy()
    vv_arr = np.full(len(out), np.nan, dtype=np.float64)
    vh_arr = np.full(len(out), np.nan, dtype=np.float64)
    pts_wgs = gpd.GeoSeries(gpd.points_from_xy(out["lon"], out["lat"]), crs="EPSG:4326")

    for it in ordered_items:
        missing_idx = np.where(np.isnan(vv_arr) | np.isnan(vh_arr))[0]
        if len(missing_idx) == 0:
            break
        poly = shape(it["geometry"])
        sub_pts = pts_wgs.iloc[missing_idx]
        in_poly = sub_pts.apply(lambda p: poly.contains(p)).to_numpy()
        cand_idx = missing_idx[in_poly]
        if len(cand_idx) == 0:
            continue

        signed = planetary_computer.sign(it)
        try:
            with rasterio.Env(**ENV_OPTS):
                with rasterio.open(signed["assets"]["vv"]["href"]) as src_vv:
                    pts_proj = sub_pts.iloc[in_poly].to_crs(src_vv.crs)
                    coords = [(g.x, g.y) for g in pts_proj]
                    v_vv = np.array([v[0] for v in src_vv.sample(coords)], dtype=np.float64)
                with rasterio.open(signed["assets"]["vh"]["href"]) as src_vh:
                    v_vh = np.array([v[0] for v in src_vh.sample(coords)], dtype=np.float64)
        except Exception as exc:
            print(f"WARN S1 {it['id']}: {exc}", flush=True)
            continue

        good = np.isfinite(v_vv) & np.isfinite(v_vh) & (v_vv > 1e-6) & (v_vh > 1e-6)
        if good.sum() > 0:
            vv_arr[cand_idx[good]] = v_vv[good]
            vh_arr[cand_idx[good]] = v_vh[good]
            print(
                f"S1 {it['id'][:32]} ({it['properties'].get('sat:orbit_state')}): "
                f"filled {good.sum()} pts (remaining {np.isnan(vv_arr).sum()})",
                flush=True,
            )

    out["s1_vv_db"] = np.where(vv_arr > 0, 10.0 * np.log10(np.maximum(vv_arr, 1e-7)), np.nan)
    out["s1_vh_db"] = np.where(vh_arr > 0, 10.0 * np.log10(np.maximum(vh_arr, 1e-7)), np.nan)
    out["s1_vh_vv_db"] = out["s1_vh_db"] - out["s1_vv_db"]
    out["s1_rvi"] = (4.0 * vh_arr) / (vv_arr + vh_arr + 1e-7)
    return out


def _fetch_adsdi_bbox(layer_id: int, out_fields: str, offset_deg: float = 0.0005) -> gpd.GeoDataFrame:
    base = f"https://arcgis.sdi.abudhabi.ae/agspublish/rest/services/OpenData/ADSDI_OpenData/MapServer/{layer_id}/query"
    id_url = (
        f"{base}?where=1%3D1&geometry=51.5,22.6,54.6,24.5"
        "&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects"
        "&returnIdsOnly=true&f=json"
    )
    oids = sorted(requests.get(id_url, timeout=30).json().get("objectIds", []))
    feats = []
    batch = 50
    for i in range(0, len(oids), batch):
        chunk = oids[i : i + batch]
        where = "OBJECTID IN (" + ",".join(map(str, chunk)) + ")"
        url = (
            f"{base}?where={urllib.parse.quote(where)}&outFields={out_fields}"
            f"&maxAllowableOffset={offset_deg}&f=geojson"
        )
        try:
            res = subprocess.check_output(["curl", "-sL", "--max-time", "30", url])
            feats.extend(json.loads(res).get("features", []))
        except Exception:
            for oid in chunk:
                w1 = f"OBJECTID={oid}"
                u1 = (
                    f"{base}?where={urllib.parse.quote(w1)}&outFields={out_fields}"
                    f"&maxAllowableOffset=0.002&f=geojson"
                )
                try:
                    res1 = subprocess.check_output(["curl", "-sL", "--max-time", "45", u1])
                    feats.extend(json.loads(res1).get("features", []))
                except Exception:
                    continue
    if not feats:
        return gpd.GeoDataFrame()
    return gpd.GeoDataFrame.from_features(feats, crs="EPSG:4326")


def add_adsdi_gis_covariates(df: pd.DataFrame) -> pd.DataFrame:
    """Spatial-join ADSDI GroundwaterSalinity2016, AgricultureSuitability, and Soil500K."""
    pts = gpd.GeoDataFrame(
        {"row_idx": df.index},
        geometry=gpd.points_from_xy(df["lon"], df["lat"]),
        crs="EPSG:4326",
    )
    out = df.copy()

    # 1. GroundwaterSalinity2016 (layer 165)
    gw = _fetch_adsdi_bbox(165, "OBJECTID,CLASSES,VALUE_MIN,VALUE_MAX", offset_deg=0.0005)
    print(f"ADSDI GroundwaterSalinity2016 polygons: {len(gw)}", flush=True)
    if not gw.empty:
        j_gw = gpd.sjoin(pts, gw[["VALUE_MIN", "VALUE_MAX", "geometry"]], how="left", predicate="within")
        j_gw = j_gw.groupby("row_idx").first()
        out["gw_salinity_min"] = j_gw["VALUE_MIN"].reindex(out.index).astype(float)
        out["gw_salinity_max"] = j_gw["VALUE_MAX"].reindex(out.index).astype(float)

    # 2. AgricultureSuitability (layer 155)
    ag = _fetch_adsdi_bbox(155, "OBJECTID,RATING", offset_deg=0.0005)
    print(f"ADSDI AgricultureSuitability polygons: {len(ag)}", flush=True)
    if not ag.empty:
        j_ag = gpd.sjoin(pts, ag[["RATING", "geometry"]], how="left", predicate="within")
        j_ag = j_ag.groupby("row_idx").first()
        out["agri_suit_rating"] = j_ag["RATING"].reindex(out.index).astype(float)

    # 3. Soil500K (layer 178 - broad soil unit code)
    soil = _fetch_adsdi_bbox(178, "OBJECTID,CODE500K", offset_deg=0.0005)
    print(f"ADSDI Soil500K polygons: {len(soil)}", flush=True)
    if not soil.empty:
        j_s = gpd.sjoin(pts, soil[["CODE500K", "geometry"]], how="left", predicate="within")
        j_s = j_s.groupby("row_idx").first()
        codes = j_s["CODE500K"].reindex(out.index).fillna("UNKNOWN").astype(str)
        out["soil_code500k"] = codes.astype("category").cat.codes
        out["soil_code500k_label"] = codes

    return out


def main() -> None:
    if "--adsdi-only" in sys.argv and OUT_CSV.exists():
        df = pd.read_csv(OUT_CSV)
        print(f"Loaded existing {len(df)} rows from {OUT_CSV} (--adsdi-only)", flush=True)
        df = add_adsdi_gis_covariates(df)
    else:
        df = pd.read_csv(IN_CSV)
        print(f"Loaded {len(df)} rows from {IN_CSV}", flush=True)
        df = add_summer_sentinel2(df)
        df = add_sentinel1_sar(df)
        df = add_adsdi_gis_covariates(df)

    df.to_csv(OUT_CSV, index=False)
    print(f"\nSaved enriched dataset {df.shape} to {OUT_CSV}", flush=True)
    print("Non-null counts for new features:")
    new_cols = [
        "B04_sum", "NDVI_sum", "dNDVI", "s1_vv_db", "s1_vh_db", "s1_rvi",
        "gw_salinity_min", "agri_suit_rating", "soil_code500k",
    ]
    print(df[[c for c in new_cols if c in df.columns]].notna().sum())


if __name__ == "__main__":
    main()
