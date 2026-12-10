"""Build an Al Dhafra Sentinel-2 soil salinity training dataset.

Samples stratified points across Environment Agency - Abu Dhabi (EAD)
SoilSalinity0_50cm polygons and extracts cloud-free Sentinel-2 L2A bands
plus standard salinity and vegetation indices via Microsoft Planetary Computer.
"""

from __future__ import annotations

import concurrent.futures
import math
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import planetary_computer
import pyproj
import rasterio
import requests
from shapely.geometry import Point, shape

DATASET_DIR = Path(__file__).resolve().parent
EAD_GEOJSON = DATASET_DIR / "abu_dhabi_ead" / "al_dhafra_soil_salinity_0_50cm.geojson"
OUT_CSV = DATASET_DIR / "al_dhafra_sentinel2_salinity.csv"

STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
BANDS = ["B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B11", "B12", "SCL"]

# Target sample budget per EAD salinity rating (1..6).
# Rating 2 has only 1 polygon (~456 ha), so its budget is capped accordingly.
TARGET_PER_RATING = {
    1: 350,
    2: 80,
    3: 350,
    4: 350,
    5: 350,
    6: 350,
}

ECE_CLASS_MIDPOINT = {
    1: 1.0,   # Non saline 0-<2 dS/m
    2: 3.0,   # Very slightly saline 2-<4 dS/m
    3: 6.0,   # Slightly saline 4-<8 dS/m
    4: 12.0,  # Moderately saline 8-<16 dS/m
    5: 28.0,  # Strongly saline 16-<40 dS/m
    6: 45.0,  # Very strongly saline >=40 dS/m
}


def fetch_clearest_tiles() -> dict[str, dict]:
    """Return the lowest-cloud Sentinel-2 L2A STAC item per MGRS tile over Al Dhafra."""
    resp = requests.post(
        STAC_URL,
        json={
            "collections": ["sentinel-2-l2a"],
            "bbox": [51.6, 22.7, 54.4, 24.3],
            "datetime": "2025-02-01T00:00:00Z/2025-03-31T00:00:00Z",
            "query": {"eo:cloud_cover": {"lt": 2}},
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
    return tiles


def sample_points_in_polygon(
    geom,
    n_target: int,
    min_spacing_m: float,
    rng: np.random.Generator,
) -> list[Point]:
    """Generate up to n_target random points inside geom with >= min_spacing_m spacing."""
    eroded = geom.buffer(-30.0)
    target_geom = eroded if (not eroded.is_empty and eroded.area > 5000) else geom
    minx, miny, maxx, maxy = target_geom.bounds
    if maxx <= minx or maxy <= miny:
        return []

    pts: list[Point] = []
    max_attempts = max(n_target * 40, 200)
    for _ in range(max_attempts):
        if len(pts) >= n_target:
            break
        cand = Point(rng.uniform(minx, maxx), rng.uniform(miny, maxy))
        if not target_geom.contains(cand):
            continue
        if all(cand.distance(p) >= min_spacing_m for p in pts):
            pts.append(cand)
    return pts


def build_stratified_points(
    gdf: gpd.GeoDataFrame,
    tile_geoms: dict[str, object],
    seed: int = 42,
) -> pd.DataFrame:
    """Sample stratified points across EAD polygons and assign each to a Sentinel-2 tile."""
    rng = np.random.default_rng(seed)
    gdf_utm = gdf.to_crs("EPSG:32639").copy()
    tile_geoms_utm = (
        gpd.GeoSeries(list(tile_geoms.values()), index=list(tile_geoms.keys()), crs="EPSG:4326")
        .to_crs("EPSG:32639")
        .to_dict()
    )

    # Combine tile coverage to ensure sampled points lie inside clear Sentinel-2 tiles
    covered_union = gpd.GeoSeries(list(tile_geoms_utm.values()), crs="EPSG:32639").union_all()
    to_wgs84 = pyproj.Transformer.from_crs("EPSG:32639", "EPSG:4326", always_xy=True)

    rows: list[dict] = []
    for rating, total_budget in sorted(TARGET_PER_RATING.items()):
        sub = gdf_utm[gdf_utm["RATING"] == rating].copy()
        if sub.empty:
            continue
        # Prioritize polygons intersecting clear tiles and diversify across polygons
        sub = sub[sub.geometry.intersects(covered_union)].copy()
        sub = sub.sample(frac=1.0, random_state=seed + rating).reset_index(drop=True)

        n_polys = len(sub)
        per_poly_cap = max(3, math.ceil(total_budget / max(n_polys, 1)) + 2)
        if n_polys == 1:
            per_poly_cap = total_budget

        collected = 0
        for _, row in sub.iterrows():
            if collected >= total_budget:
                break
            geom_in_tiles = row.geometry.intersection(covered_union)
            if geom_in_tiles.is_empty:
                continue
            need = min(per_poly_cap, total_budget - collected)
            min_spacing = 120.0 if n_polys == 1 else 150.0
            pts = sample_points_in_polygon(geom_in_tiles, need, min_spacing, rng)
            for pt in pts:
                # Find covering tile
                assigned_tile = None
                for tname, tgeom in tile_geoms_utm.items():
                    if tgeom.contains(pt):
                        assigned_tile = tname
                        break
                if assigned_tile is None:
                    continue
                lon, lat = to_wgs84.transform(pt.x, pt.y)
                rows.append(
                    {
                        "polygon_id": int(row["OBJECTID"]),
                        "rating": int(rating),
                        "category": row["CATEGORY"],
                        "ece_midpoint_dsm": ECE_CLASS_MIDPOINT[rating],
                        "polygon_hectares": round(float(row["HECTARES"]), 2),
                        "mgrs_tile": assigned_tile,
                        "lon": round(lon, 6),
                        "lat": round(lat, 6),
                    }
                )
                collected += 1
        print(f"Rating {rating}: sampled {collected} candidate points across {sub['OBJECTID'].nunique()} polygons")

    return pd.DataFrame(rows)


def _sample_single_band(
    band: str,
    href: str,
    coords: list[tuple[float, float]],
    boa_offset: float,
    env_opts: dict[str, str],
) -> tuple[str, np.ndarray]:
    """Sample a single Sentinel-2 COG band at the given projected coordinates."""
    with rasterio.Env(**env_opts):
        with rasterio.open(href) as src:
            sampled = np.array([v[0] for v in src.sample(coords)], dtype=np.float64)
    if band == "SCL":
        return band, sampled.astype(np.int32)
    valid = sampled > 0
    refl = np.full_like(sampled, np.nan, dtype=np.float64)
    refl[valid] = (sampled[valid] + boa_offset) / 10000.0
    return band, refl


def extract_sentinel2_bands(points_df: pd.DataFrame, tiles: dict[str, dict]) -> pd.DataFrame:
    """Sample Sentinel-2 L2A bands from Planetary Computer COGs for each tile."""
    records: list[pd.DataFrame] = []
    env_opts = {
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
        "GDAL_HTTP_MULTIPLEX": "YES",
        "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    }

    for tile_name, group in points_df.groupby("mgrs_tile"):
        item = planetary_computer.sign(tiles[tile_name])
        baseline = float(item["properties"].get("s2:processing_baseline", "04.00"))
        boa_offset = -1000.0 if baseline >= 4.0 else 0.0
        scene_date = item["properties"]["datetime"][:10]
        scene_id = item["id"]

        gdf_pts = gpd.GeoDataFrame(
            group.copy(),
            geometry=gpd.points_from_xy(group["lon"], group["lat"]),
            crs="EPSG:4326",
        )

        # Reproject points once to the tile's native UTM CRS
        with rasterio.Env(**env_opts):
            with rasterio.open(item["assets"]["B04"]["href"]) as ref_src:
                tile_crs = ref_src.crs
        pts_utm = gdf_pts.to_crs(tile_crs)
        coords = [(geom.x, geom.y) for geom in pts_utm.geometry]

        band_arrays: dict[str, np.ndarray] = {}
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            futs = [
                pool.submit(
                    _sample_single_band,
                    band,
                    item["assets"][band]["href"],
                    coords,
                    boa_offset,
                    env_opts,
                )
                for band in BANDS
            ]
            for fut in concurrent.futures.as_completed(futs):
                b, arr = fut.result()
                band_arrays[b] = arr

        chunk = group.copy().reset_index(drop=True)
        chunk["scene_id"] = scene_id
        chunk["scene_date"] = scene_date
        for band in BANDS:
            chunk[band] = band_arrays[band]
        records.append(chunk)
        print(f"Extracted {len(chunk)} points from tile {tile_name} ({scene_date})", flush=True)

    return pd.concat(records, ignore_index=True)


def add_spectral_indices(df: pd.DataFrame) -> pd.DataFrame:
    """Filter valid bare/vegetated pixels and compute soil salinity & vegetation indices."""
    # Keep SCL 4 (vegetation) and 5 (bare soil / non-vegetated) with positive reflectance
    refl_bands = [b for b in BANDS if b != "SCL"]
    valid_mask = df["SCL"].isin([4, 5])
    for b in refl_bands:
        valid_mask &= df[b].notna() & (df[b] > 0.0) & (df[b] <= 1.2)

    clean = df[valid_mask].copy().reset_index(drop=True)
    eps = 1e-6

    b2, b3, b4 = clean["B02"], clean["B03"], clean["B04"]
    b8, b11, b12 = clean["B08"], clean["B11"], clean["B12"]

    clean["land_type"] = np.where(clean["SCL"] == 4, "vegetation", "bare_soil")
    clean["NDVI"] = (b8 - b4) / (b8 + b4 + eps)
    clean["SAVI"] = 1.5 * (b8 - b4) / (b8 + b4 + 0.5 + eps)
    clean["NDWI"] = (b3 - b8) / (b3 + b8 + eps)
    clean["NDSI"] = (b4 - b8) / (b4 + b8 + eps)
    clean["NDSI_SWIR"] = (b11 - b12) / (b11 + b12 + eps)
    clean["SI1"] = np.sqrt(b2 * b4)
    clean["SI2"] = np.sqrt(b3 * b4)
    clean["SI3"] = np.sqrt(b3**2 + b4**2 + b8**2)
    clean["SI4"] = (b4 * b8) / (b3 + eps)
    clean["SI_SWIR"] = (b11 * b12) / (b11 + b12 + eps)
    clean["SWIR_ratio"] = b11 / (b12 + eps)
    clean["BI"] = np.sqrt((b4**2 + b3**2) / 2.0)
    crsi_inner = np.maximum((b8 * b4 - b3 * b2) / (b8 * b4 + b3 * b2 + eps), 0.0)
    clean["CRSI"] = np.sqrt(crsi_inner)

    float_cols = refl_bands + [
        "NDVI", "SAVI", "NDWI", "NDSI", "NDSI_SWIR",
        "SI1", "SI2", "SI3", "SI4", "SI_SWIR", "SWIR_ratio", "BI", "CRSI",
    ]
    clean[float_cols] = clean[float_cols].round(6)
    return clean


def main() -> None:
    gdf = gpd.read_file(EAD_GEOJSON)
    gdf = gdf[gdf["RATING"].notna()].copy()
    print(f"Loaded {len(gdf)} mapped EAD polygons")

    tiles = fetch_clearest_tiles()
    # Keep tiles with at least 4 distinct salinity ratings or containing rating 2
    tile_geoms = {k: shape(v["geometry"]) for k, v in tiles.items()}
    print(f"Found {len(tiles)} clear Sentinel-2 tiles")

    pts_df = build_stratified_points(gdf, tile_geoms)
    print(f"Total sampled candidate points: {len(pts_df)}")

    raw_df = extract_sentinel2_bands(pts_df, tiles)
    final_df = add_spectral_indices(raw_df)
    final_df.to_csv(OUT_CSV, index=False)
    print(f"\nSaved {len(final_df)} clean rows to {OUT_CSV}")
    print("\nFinal class distribution:")
    print(final_df.groupby(["rating", "category", "land_type"]).size())


if __name__ == "__main__":
    main()
