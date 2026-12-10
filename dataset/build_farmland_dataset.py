"""Build an Al Dhafra farmland-domain Sentinel-2 soil salinity dataset.

Uses ESA WorldCover 10m (2021 v200) classes (40=Cropland, 30=Grassland, 10=Tree/Palm)
inside Environment Agency - Abu Dhabi (EAD) SoilSalinity0_50cm polygons to sample:
  1) Real farmland/oasis pixels across salinity classes
  2) Adjacent inter-row / fallow bare soil pixels inside the same farmland polygons
and extracts Sentinel-2 L2A bands + spectral indices via Microsoft Planetary Computer.
"""

from __future__ import annotations

from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import planetary_computer
import pyproj
import rasterio
import requests
from rasterio.enums import Resampling
from shapely.geometry import Point, shape

from build_al_dhafra_dataset import (
    ECE_CLASS_MIDPOINT,
    add_spectral_indices,
    extract_sentinel2_bands,
    fetch_clearest_tiles,
)

DATASET_DIR = Path(__file__).resolve().parent
EAD_GEOJSON = DATASET_DIR / "abu_dhabi_ead" / "al_dhafra_soil_salinity_0_50cm.geojson"
OUT_CSV = DATASET_DIR / "al_dhafra_farmland_sentinel2.csv"

# Target farmland points per rating (prioritizing Cropland=40 & Grassland=30, then Tree/Palm=10)
TARGET_FARMLAND_PER_RATING = {
    1: 250,
    3: 250,
    4: 120,
    5: 220,
    6: 220,
}


def scan_worldcover_farmlands(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Scan ESA WorldCover 2021 v200 at 50m grid inside Al Dhafra EAD polygons."""
    resp = requests.post(
        "https://planetarycomputer.microsoft.com/api/stac/v1/search",
        json={
            "collections": ["esa-worldcover"],
            "bbox": [51.6, 22.7, 54.4, 24.3],
            "limit": 20,
        },
        timeout=30,
    )
    resp.raise_for_status()
    v200 = [it for it in resp.json().get("features", []) if "2021_v200" in it["id"]]

    env_opts = {
        "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",
        "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    }
    pts = []
    with rasterio.Env(**env_opts):
        for it in v200:
            signed = planetary_computer.sign(it)
            with rasterio.open(signed["assets"]["map"]["href"]) as src:
                arr = src.read(1, out_shape=(7200, 7200), resampling=Resampling.nearest)
                rows, cols = np.where(np.isin(arr, [10, 30, 40]))
                vals = arr[rows, cols]
                sx = src.width / 7200.0
                sy = src.height / 7200.0
                xs, ys = rasterio.transform.xy(
                    src.transform, rows * sy + sy / 2.0, cols * sx + sx / 2.0
                )
                xs_arr = np.asarray(xs)
                ys_arr = np.asarray(ys)
                mask = (
                    (xs_arr >= 51.55)
                    & (xs_arr <= 54.50)
                    & (ys_arr >= 22.65)
                    & (ys_arr <= 24.40)
                )
                if mask.sum() == 0:
                    continue
                pts.append(
                    gpd.GeoDataFrame(
                        {
                            "wc_class": vals[mask].astype(int),
                            "lon": xs_arr[mask],
                            "lat": ys_arr[mask],
                        },
                        geometry=gpd.points_from_xy(xs_arr[mask], ys_arr[mask]),
                        crs="EPSG:4326",
                    )
                )

    all_pts = gpd.GeoDataFrame(pd.concat(pts, ignore_index=True), geometry="geometry", crs="EPSG:4326")
    joined = gpd.sjoin(
        all_pts,
        gdf[["OBJECTID", "RATING", "CATEGORY", "HECTARES", "geometry"]],
        how="inner",
        predicate="within",
    )
    return joined.drop(columns=["index_right"]).reset_index(drop=True)


def build_farmland_and_interrow_points(
    wc_joined: gpd.GeoDataFrame,
    gdf: gpd.GeoDataFrame,
    tile_geoms: dict[str, object],
    seed: int = 123,
) -> pd.DataFrame:
    """Select well-spaced WorldCover farmland points + adjacent inter-row bare points."""
    rng = np.random.default_rng(seed)
    wc_utm = wc_joined.to_crs("EPSG:32639").copy()
    gdf_utm = gdf.set_index("OBJECTID").to_crs("EPSG:32639")
    tile_geoms_utm = (
        gpd.GeoSeries(list(tile_geoms.values()), index=list(tile_geoms.keys()), crs="EPSG:4326")
        .to_crs("EPSG:32639")
        .to_dict()
    )
    to_wgs84 = pyproj.Transformer.from_crs("EPSG:32639", "EPSG:4326", always_xy=True)

    # Priority: 40 (Cropland) -> 30 (Grassland/Fodder) -> 10 (Tree/Date Palm)
    priority_map = {40: 0, 30: 1, 10: 2}
    wc_utm["prio"] = wc_utm["wc_class"].map(priority_map)

    selected_rows: list[dict] = []
    for rating, target_n in TARGET_FARMLAND_PER_RATING.items():
        sub = wc_utm[wc_utm["RATING"] == rating].copy()
        if sub.empty:
            continue
        # Shuffle within each priority tier and balance across polygons
        sub["rand"] = rng.random(len(sub))
        sub = sub.sort_values(["prio", "rand"]).reset_index(drop=True)

        chosen_pts: list[Point] = []
        poly_counts: dict[int, int] = {}
        max_per_poly = 80 if rating == 4 else 55

        for _, row in sub.iterrows():
            if len(chosen_pts) >= target_n:
                break
            oid = int(row["OBJECTID"])
            if poly_counts.get(oid, 0) >= max_per_poly:
                continue
            pt = row.geometry
            if any(pt.distance(prev) < 70.0 for prev in chosen_pts):
                continue

            assigned_tile = None
            for tname, tgeom in tile_geoms_utm.items():
                if tgeom.contains(pt):
                    assigned_tile = tname
                    break
            if assigned_tile is None:
                continue

            chosen_pts.append(pt)
            poly_counts[oid] = poly_counts.get(oid, 0) + 1
            lon, lat = to_wgs84.transform(pt.x, pt.y)
            wc_cls = int(row["wc_class"])
            src_label = {40: "wc_cropland", 30: "wc_grassland", 10: "wc_tree_palm"}[wc_cls]
            selected_rows.append(
                {
                    "polygon_id": oid,
                    "rating": int(rating),
                    "category": row["CATEGORY"],
                    "ece_midpoint_dsm": ECE_CLASS_MIDPOINT[int(rating)],
                    "polygon_hectares": round(float(row["HECTARES"]), 2),
                    "mgrs_tile": assigned_tile,
                    "lon": round(lon, 6),
                    "lat": round(lat, 6),
                    "sample_source": src_label,
                    "wc_class": wc_cls,
                }
            )

            # Sample an adjacent inter-row / fallow farm-edge point 70-130m away in the SAME polygon
            poly_geom = gdf_utm.loc[oid, "geometry"]
            for _ in range(8):
                angle = rng.uniform(0, 2 * np.pi)
                dist = rng.uniform(70.0, 130.0)
                adj_pt = Point(pt.x + dist * np.cos(angle), pt.y + dist * np.sin(angle))
                if not poly_geom.contains(adj_pt):
                    continue
                if any(adj_pt.distance(prev) < 60.0 for prev in chosen_pts):
                    continue
                adj_tile = None
                for tname, tgeom in tile_geoms_utm.items():
                    if tgeom.contains(adj_pt):
                        adj_tile = tname
                        break
                if adj_tile is None:
                    continue
                alon, alat = to_wgs84.transform(adj_pt.x, adj_pt.y)
                selected_rows.append(
                    {
                        "polygon_id": oid,
                        "rating": int(rating),
                        "category": row["CATEGORY"],
                        "ece_midpoint_dsm": ECE_CLASS_MIDPOINT[int(rating)],
                        "polygon_hectares": round(float(row["HECTARES"]), 2),
                        "mgrs_tile": adj_tile,
                        "lon": round(alon, 6),
                        "lat": round(alat, 6),
                        "sample_source": "farmland_neighbor",
                        "wc_class": 0,
                    }
                )
                break

        print(
            f"Rating {rating}: {len(chosen_pts)} WorldCover farmland pts across {len(poly_counts)} polygons",
            flush=True,
        )

    return pd.DataFrame(selected_rows)


def main() -> None:
    gdf = gpd.read_file(EAD_GEOJSON)
    gdf = gdf[gdf["RATING"].notna()].copy()

    wc_joined = scan_worldcover_farmlands(gdf)
    print(f"Found {len(wc_joined)} WorldCover farmland pixels inside EAD polygons", flush=True)

    tiles = fetch_clearest_tiles()
    tile_geoms = {k: shape(v["geometry"]) for k, v in tiles.items()}

    pts_df = build_farmland_and_interrow_points(wc_joined, gdf, tile_geoms)
    print(f"Total farmland + neighbor candidate points: {len(pts_df)}", flush=True)

    raw_df = extract_sentinel2_bands(pts_df, tiles)
    final_df = add_spectral_indices(raw_df)
    final_df.to_csv(OUT_CSV, index=False)
    print(f"\nSaved {len(final_df)} clean farmland-domain rows to {OUT_CSV}")
    print("\nBreakdown by rating & sample_source & land_type:")
    print(final_df.groupby(["rating", "sample_source", "land_type"]).size())


if __name__ == "__main__":
    main()
